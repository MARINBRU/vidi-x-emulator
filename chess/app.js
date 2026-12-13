/**
 * The chess puzzle page.
 *
 * The page asks the service of the site for a puzzle, draws it, and sends
 * every move the visitor makes back to that service. The service is what
 * says whether the move is the wanted one, so the answer does not depend on
 * anything that is in the browser.
 */
import {
  applyMove,
  generateLegalMoves,
  isCheck,
  kingSquare,
  parseFen,
  squareName,
  WHITE,
} from './chess-rules.js';

// The service of the site lives under the same path as this page.
const API = '/chess/api';

/** The pieces, as the symbols that are printed on a board. */
const GLYPHS = {
  K: '♔',
  Q: '♕',
  R: '♖',
  B: '♗',
  N: '♘',
  P: '♙',
  k: '♚',
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
};

/** The names of the pieces, for the label of a square. */
const PIECE_NAMES = {
  K: 'king',
  Q: 'queen',
  R: 'rook',
  B: 'bishop',
  N: 'knight',
  P: 'pawn',
};

const board = document.getElementById('board');
const cover = document.getElementById('board-cover');
const coverText = document.getElementById('cover-text');
const coverButton = document.getElementById('cover-button');
const statusLine = document.getElementById('status');
const botLine = document.getElementById('bot-line');
const newPuzzleButton = document.getElementById('new-puzzle');
const hintButton = document.getElementById('hint');
const giveUpButton = document.getElementById('give-up');
const difficultySelect = document.getElementById('difficulty');
const themeSelect = document.getElementById('theme');
const metaId = document.getElementById('meta-id');
const metaRating = document.getElementById('meta-rating');
const metaThemes = document.getElementById('meta-themes');
const metaPlays = document.getElementById('meta-plays');

const state = {
  puzzle: null,
  session: null,
  position: null,
  orientation: 'white',
  selected: -1,
  targets: new Map(),
  lastMove: null,
  botMove: null,
  busy: false,
  finished: false,
  dragged: null,
};

/** The square that sits in a row and a column of the board as it is shown. */
function squareAt(row, column) {
  return state.orientation === 'white'
    ? row * 8 + column
    : (7 - row) * 8 + (7 - column);
}

/** The colour of a square, for the light and the dark ones. */
function isLight(index) {
  const file = index % 8;
  const rank = 8 - Math.floor(index / 8);
  return (file + rank) % 2 === 0;
}

/** What a square says about itself, for a reader of a screen. */
function squareLabel(index) {
  const piece = state.position.board[index];
  const name = squareName(index);
  if (!piece) return `${name}, empty`;
  const colour = piece === piece.toUpperCase() ? 'white' : 'black';
  return `${name}, ${colour} ${PIECE_NAMES[piece.toUpperCase()]}`;
}

/** Write a line under the board. */
function setStatus(text, kind = '') {
  statusLine.textContent = text;
  statusLine.className = `status ${kind}`.trim();
}

/** Write the line about the move of the opponent. */
function setBotLine(text) {
  botLine.textContent = text;
}

/** Draw the board as it stands now. */
function render() {
  if (!state.position) return;

  board.textContent = '';
  const checkSquare = isCheck(state.position)
    ? kingSquare(state.position, state.position.turn)
    : -1;

  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      const index = squareAt(row, column);
      const square = document.createElement('button');
      square.type = 'button';
      square.className = `square ${isLight(index) ? 'light' : 'dark'}`;
      square.dataset.index = String(index);
      square.setAttribute('aria-label', squareLabel(index));

      if (state.lastMove && (index === state.lastMove.from || index === state.lastMove.to)) {
        square.classList.add('lastmove');
      }
      if (index === state.selected) {
        square.classList.add('selected');
      }
      if (index === checkSquare) {
        square.classList.add('check');
      }

      const piece = state.position.board[index];
      if (piece) {
        const span = document.createElement('span');
        span.className = `piece ${piece === piece.toUpperCase() ? 'white' : 'black'}`;
        span.textContent = GLYPHS[piece];
        square.appendChild(span);
      } else if (state.targets.has(index)) {
        const dot = document.createElement('span');
        dot.className = state.targets.get(index).capture ? 'target capture' : 'target';
        square.appendChild(dot);
      }

      board.appendChild(square);
    }
  }
}

/** Show the board under a cover, with a message on it. */
function showCover(text, withButton = false) {
  coverText.textContent = text;
  coverButton.hidden = !withButton;
  cover.hidden = false;
}

/** Take the cover away from the board. */
function hideCover() {
  cover.hidden = true;
}

/** Remember the move that is being made and show what it does. */
function selectSquare(index) {
  const piece = state.position.board[index];
  if (!piece) return;

  const white = piece === piece.toUpperCase();
  if ((white && state.position.turn !== WHITE) || (!white && state.position.turn === WHITE)) {
    return;
  }

  state.selected = index;
  state.targets = new Map();
  for (const move of generateLegalMoves(state.position)) {
    if (move.from === index) {
      state.targets.set(move.to, move);
    }
  }
  render();
}

/** Forget the piece that was picked up. */
function clearSelection() {
  state.selected = -1;
  state.targets = new Map();
  render();
}

/**
 * Play a move and tell the service about it.
 */
async function playMove(from, to, promotion = '') {
  if (state.busy || state.finished) return;

  const move = state.targets.get(to);
  if (!move) return;

  if (move.promotion && !promotion) {
    askForPromotion(to);
    return;
  }

  const uci = squareName(from) + squareName(to) + (promotion || '');
  state.busy = true;
  setStatus('Checking the move…', 'busy');
  setBotLine('');

  let answer;
  try {
    const response = await fetch(`${API}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: state.session, move: uci }),
    });
    answer = await response.json();
    if (!response.ok) {
      setStatus(answer.message || 'The service did not answer.', 'bad');
      state.busy = false;
      return;
    }
  } catch {
    setStatus('The service could not be reached. Please try again.', 'bad');
    state.busy = false;
    return;
  }

  state.busy = false;
  state.selected = -1;
  state.targets = new Map();

  if (answer.result === 'illegal' || answer.result === 'wrong') {
    setStatus(answer.message, 'bad');
    shake(from);
    render();
    return;
  }

  // The move was the wanted one. The board first shows the move of the
  // visitor, and the answer of the opponent comes a moment later.
  state.position = applyMove(state.position, uci);
  state.lastMove = { from, to };
  render();

  if (answer.bot) {
    setBotLine('The opponent is thinking…', 'busy');
    await wait(320);
    state.position = parseFen(answer.fen);
    state.botMove = answer.bot;
    setBotLine(
      `The opponent answers ${answer.bot.san || answer.bot.move} — ${answer.bot.sourceLabel}.`
    );
  } else {
    state.position = parseFen(answer.fen);
  }

  if (answer.result === 'solved') {
    state.finished = true;
    setStatus(`${answer.message} Try another one.`, 'good');
    setBotLine(
      `Themes: ${(answer.themes || []).join(', ') || 'none named'}. Rating ${answer.rating}.`
    );
  } else {
    setStatus('Correct.', 'good');
  }

  render();
  updateMeta();
}

/** Wait a little, so that a move can be seen before the next one. */
function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Say that a move was wrong, by moving the piece that was wrong. */
function shake(index) {
  const square = board.querySelector(`.square[data-index="${index}"]`);
  if (!square) return;
  square.classList.add('wrong');
  setTimeout(() => square.classList.remove('wrong'), 400);
}

/** Let the visitor choose what a pawn becomes. */
function askForPromotion(target) {
  const existing = document.querySelector('.promotion');
  if (existing) existing.remove();

  const box = document.createElement('div');
  box.className = 'promotion';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Choose the piece');

  for (const piece of ['q', 'r', 'b', 'n']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = GLYPHS[piece];
    button.setAttribute('aria-label', `a ${PIECE_NAMES[piece.toUpperCase()]}`);
    button.addEventListener('click', () => {
      const from = state.selected;
      box.remove();
      playMove(from, target, piece);
    });
    box.appendChild(button);
  }

  const shell = board.parentElement;
  shell.appendChild(box);

  // The box is put over the square the pawn goes to.
  const square = board.querySelector(`.square[data-index="${target}"]`);
  if (square) {
    const shellBox = shell.getBoundingClientRect();
    const squareBox = square.getBoundingClientRect();
    box.style.left = `${squareBox.left - shellBox.left}px`;
    box.style.top = `${squareBox.top - shellBox.top}px`;
  }
}

/** Put what is known about the puzzle under the board. */
function updateMeta() {
  if (!state.puzzle) return;
  const puzzle = state.puzzle;
  metaId.textContent = puzzle.id;
  metaRating.textContent = puzzle.rating ?? '—';
  metaThemes.textContent = (puzzle.themes || []).join(', ') || '—';
  metaPlays.textContent =
    puzzle.plays == null ? '—' : `${puzzle.plays.toLocaleString('en-US')} times`;
}

/** Ask the service for a new puzzle. */
async function loadPuzzle() {
  if (state.busy) return;
  state.busy = true;
  state.finished = false;
  newPuzzleButton.disabled = true;
  hintButton.disabled = true;
  giveUpButton.disabled = true;
  showCover('Looking for a puzzle…');
  setStatus('Looking for a puzzle…', 'busy');
  setBotLine('');

  const query = new URLSearchParams({
    difficulty: difficultySelect.value,
  });
  if (themeSelect.value) query.set('theme', themeSelect.value);

  try {
    const response = await fetch(`${API}/puzzle?${query.toString()}`);

    let body = null;
    try {
      body = await response.json();
    } catch {
      // The web server answered with something that is not the answer of
      // the service. That is what happens when the service is not running:
      // the web server answers with an error page of its own.
      showCover(
        response.status === 502 || response.status === 503 || response.status === 504
          ? 'The puzzle service is not running on the server.'
          : 'The puzzle service answered with something unexpected.',
        true
      );
      setStatus('', '');
      return;
    }

    if (!response.ok || !body.ok) {
      showCover(body.message || 'The puzzle service did not answer.', true);
      setStatus('', '');
      return;
    }

    state.puzzle = body;
    state.session = body.session;
    state.position = parseFen(body.fen);
    state.orientation = body.side === 'black' ? 'black' : 'white';
    state.selected = -1;
    state.targets = new Map();
    state.lastMove = null;
    state.botMove = null;

    hideCover();
    updateMeta();
    render();
    setStatus(
      `You play ${body.side === 'black' ? 'Black' : 'White'}. Find the best move.`,
      ''
    );
  } catch {
    showCover('The puzzle service could not be reached.', true);
    setStatus('', '');
  } finally {
    state.busy = false;
    newPuzzleButton.disabled = false;
    hintButton.disabled = false;
    giveUpButton.disabled = false;
  }
}

/** Ask the service for a hint. */
async function askForHint() {
  if (!state.session || state.busy || state.finished) return;
  state.busy = true;
  setStatus('Looking for a hint…', 'busy');
  try {
    const response = await fetch(`${API}/hint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: state.session }),
    });
    const body = await response.json();
    if (!response.ok || !body.ok) {
      setStatus(body.message || 'No hint could be found.', 'bad');
      return;
    }
    setStatus(body.hint, '');
  } catch {
    setStatus('The service could not be reached.', 'bad');
  } finally {
    state.busy = false;
  }
}

/** Ask the service for the whole line. */
async function giveUp() {
  if (!state.session || state.busy || state.finished) return;
  state.busy = true;
  setStatus('Looking for the line…', 'busy');
  try {
    const response = await fetch(`${API}/reveal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: state.session }),
    });
    const body = await response.json();
    if (!response.ok || !body.ok) {
      setStatus(body.message || 'The line could not be found.', 'bad');
      return;
    }
    state.finished = true;
    const line = body.solution
      .map((uci) => {
        const from = uci.slice(0, 2);
        const to = uci.slice(2, 4);
        return `${from}–${to}`;
      })
      .join(', ');
    setStatus(`The line of the puzzle: ${line}.`, 'bad');
  } catch {
    setStatus('The service could not be reached.', 'bad');
  } finally {
    state.busy = false;
  }
}

/* ---------- The events of the page ---------- */

board.addEventListener('click', (event) => {
  const square = event.target.closest('.square');
  if (!square || !state.position) return;

  const index = Number(square.dataset.index);

  if (state.selected >= 0 && state.targets.has(index)) {
    playMove(state.selected, index);
    return;
  }

  if (state.selected >= 0 && index === state.selected) {
    clearSelection();
    return;
  }

  const piece = state.position.board[index];
  if (piece) {
    selectSquare(index);
  } else {
    clearSelection();
  }
});

board.addEventListener('keydown', (event) => {
  if (!state.position) return;
  const square = event.target.closest('.square');
  if (!square) return;

  const index = Number(square.dataset.index);
  const file = index % 8;
  const rank = 8 - Math.floor(index / 8);
  let target = null;

  if (event.key === 'ArrowLeft') target = file > 0 ? index - 1 : null;
  else if (event.key === 'ArrowRight') target = file < 7 ? index + 1 : null;
  else if (event.key === 'ArrowUp') target = rank < 8 ? index + 8 : null;
  else if (event.key === 'ArrowDown') target = rank > 1 ? index - 8 : null;

  if (target === null) return;
  event.preventDefault();
  const next = board.querySelector(`.square[data-index="${target}"]`);
  if (next) next.focus();
});

// Dragging a piece to another square works on a computer. On a phone the
// squares are tapped, which works everywhere.
board.addEventListener('dragstart', (event) => {
  const square = event.target.closest('.square');
  if (!square) return;
  const index = Number(square.dataset.index);
  const piece = state.position.board[index];
  if (!piece) return;
  state.dragged = index;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', squareName(index));
});

board.addEventListener('dragover', (event) => {
  if (event.target.closest('.square')) event.preventDefault();
});

board.addEventListener('drop', (event) => {
  const square = event.target.closest('.square');
  if (!square || state.dragged == null) return;
  event.preventDefault();
  const from = state.dragged;
  const to = Number(square.dataset.index);
  state.dragged = null;
  if (from === to) return;
  if (!state.targets.has(to)) {
    selectSquare(from);
    return;
  }
  playMove(from, to);
});

newPuzzleButton.addEventListener('click', loadPuzzle);
hintButton.addEventListener('click', askForHint);
giveUpButton.addEventListener('click', giveUp);
coverButton.addEventListener('click', loadPuzzle);
difficultySelect.addEventListener('change', loadPuzzle);
themeSelect.addEventListener('change', loadPuzzle);

loadPuzzle();
