/**
 * The chess puzzle page.
 *
 * The page asks Lichess for a puzzle, draws it, and judges every move the
 * visitor makes with the rules of chess. Nothing has to run on the site:
 * the browser talks to Lichess itself, so the site only sends the page.
 */
import {
  applyMove,
  describeMove,
  generateLegalMoves,
  isCheck,
  kingSquare,
  moveToSan,
  moveToUci,
  parseFen,
  squareIndex,
  squareName,
  WHITE,
} from './chess-rules.js';
import { fetchPuzzle, opponentMove } from './lichess.js';
import { THEME_HINTS } from './themes.js';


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
  position: null,
  // The position the puzzle started from. The line of the puzzle is played
  // out from here, so it can be written down in full.
  start: null,
  orientation: 'white',
  selected: -1,
  targets: new Map(),
  lastMove: null,
  botMove: null,
  busy: false,
  finished: false,
  dragged: null,
  // The line of the puzzle, and the place in it. The place is the number of
  // the move that is wanted next.
  solution: [],
  nextSolver: 0,
};

/**
 * The square that sits in a row and a column of the board as it is shown.
 *
 * The board is shown from the side of the visitor. A visitor who plays
 * black sees the board the way black sees it: the h-file on the left and
 * the eighth rank at the top, and not the board turned upside down.
 */
function squareAt(row, column) {
  return state.orientation === 'white'
    ? row * 8 + column
    : row * 8 + (7 - column);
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

  closePromotion();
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
  closePromotion();
  state.selected = -1;
  state.targets = new Map();
  render();
}

/**
 * The name of the piece that makes a move, in words.
 */
function pieceWord(uci) {
  const names = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
  const from = squareIndex(uci.slice(0, 2));
  const piece = state.position.board[from];
  return names[String(piece || '').toUpperCase()] || 'piece';
}

/**
 * What is said about a move that is not the wanted one.
 *
 * The theme of the puzzle and the piece that has to move are given away,
 * because a visitor that is stuck is helped by them. Nothing more is said:
 * the square the piece has to go to is left to the visitor.
 */
function wrongMoveMessage(expected) {
  const themes = (state.puzzle && state.puzzle.themes) || [];
  const theme = themes.find((name) => THEME_HINTS[name]);
  const hint = theme ? THEME_HINTS[theme] : '';
  return `Wrong move. ${hint} The move that is wanted starts with your ${pieceWord(expected)}.`.trim();
}

/**
 * Play a move and say whether it was the wanted one.
 */
async function playMove(from, to, promotion = '') {
  if (state.busy || state.finished) return;

  let move = state.targets.get(to);
  if (!move) return;

  if (move.promotion) {
    if (!promotion) {
      // A pawn that has reached the last rank may become any of four
      // pieces, and the visitor is asked which one it is to be.
      askForPromotion(from, to);
      return;
    }
    // The page keeps one move for every square a piece may be moved to,
    // and for a promotion that is only one of the four. The one that is
    // played is the one the visitor chose.
    const chosen = generateLegalMoves(state.position).find(
      (other) =>
        other.from === from && other.to === to && other.promotion === promotion
    );
    if (!chosen) return;
    move = chosen;
  }

  const uci = moveToUci(move);
  const expected = state.solution[state.nextSolver];

  state.busy = true;
  setStatus('Checking the move…', 'busy');
  setBotLine('');

  if (expected && uci !== expected) {
    // The move is not the one the puzzle wants. The board stays where it
    // was, so the move can be tried again.
    state.busy = false;
    state.selected = -1;
    state.targets = new Map();
    setStatus(wrongMoveMessage(expected), 'bad');
    shake(from);
    render();
    return;
  }

  // The move is the one the puzzle wants. The board shows it at once, and
  // the other side answers a moment later.
  const legal = generateLegalMoves(state.position);
  const san = moveToSan(state.position, move, legal);
  state.position = applyMove(state.position, move);
  state.nextSolver += 1;
  state.selected = -1;
  state.targets = new Map();
  state.lastMove = { from, to };
  render();

  if (!expected || state.nextSolver >= state.solution.length) {
    state.busy = false;
    state.finished = true;
    setStatus('That is the puzzle solved. Try another one.', 'good');
    setBotLine(
      `Themes: ${(state.puzzle.themes || []).join(', ') || 'none named'}. Rating ${state.puzzle.rating}.`
    );
    render();
    updateMeta();
    return;
  }

  setBotLine('The opponent is thinking…', 'busy');
  await wait(320);

  const reply = await opponentMove(state.position, state.solution, state.nextSolver);
  state.nextSolver = reply.nextSolver;

  if (reply.choice) {
    state.position = applyMove(state.position, reply.choice.move);
    state.botMove = reply.choice;
    state.lastMove = {
      from: squareIndex(reply.choice.move.slice(0, 2)),
      to: squareIndex(reply.choice.move.slice(2, 4)),
    };
    setBotLine(
      `The opponent answers ${reply.choice.san || reply.choice.move} — ${reply.choice.sourceLabel}.`
    );
  }

  state.busy = false;
  setStatus(`Correct. ${san}.`, 'good');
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

/** Take the choice of a piece away, if it is on the screen. */
function closePromotion() {
  const existing = document.querySelector('.promotion');
  if (existing) existing.remove();
}

/** Let the visitor choose what a pawn becomes. */
function askForPromotion(from, target) {
  closePromotion();

  const box = document.createElement('div');
  box.className = 'promotion';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Choose the piece');

  // The pieces are shown in the colour of the pawn that is to become one
  // of them.
  const pawn = state.position.board[from] || '';
  const white = pawn === pawn.toUpperCase();

  for (const piece of ['q', 'r', 'b', 'n']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = GLYPHS[white ? piece.toUpperCase() : piece];
    button.setAttribute('aria-label', `a ${PIECE_NAMES[piece.toUpperCase()]}`);
    button.addEventListener('click', () => {
      closePromotion();
      playMove(from, target, piece);
    });
    box.appendChild(button);
  }

  const shell = board.parentElement;
  shell.appendChild(box);

  // The box is put over the square the pawn goes to, in the middle of it,
  // so that it does not hide the pawn that is to become one of them.
  const square = board.querySelector(`.square[data-index="${target}"]`);
  if (square) {
    const shellBox = shell.getBoundingClientRect();
    const squareBox = square.getBoundingClientRect();
    const boxBox = box.getBoundingClientRect();
    box.style.left = `${
      squareBox.left - shellBox.left + (squareBox.width - boxBox.width) / 2
    }px`;
    box.style.top = `${
      squareBox.top - shellBox.top + (squareBox.height - boxBox.height) / 2
    }px`;
  }

  // The first piece is picked up, so that the box can be used from the
  // keyboard as well.
  const first = box.querySelector('button');
  if (first) first.focus();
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

/** Ask Lichess for a new puzzle. */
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

  try {
    const puzzle = await fetchPuzzle({
      difficulty: difficultySelect.value,
      theme: themeSelect.value || '',
    });

    state.puzzle = puzzle;
    state.solution = puzzle.solution.slice();
    state.nextSolver = 0;
    state.position = parseFen(puzzle.fen);
    state.start = state.position;
    state.orientation = puzzle.side === 'black' ? 'black' : 'white';
    state.selected = -1;
    state.targets = new Map();
    state.lastMove = null;
    state.botMove = null;

    hideCover();
    updateMeta();
    render();
    setStatus(
      `You play ${puzzle.side === 'black' ? 'Black' : 'White'}. Find the best move.`,
      ''
    );
  } catch (error) {
    // The puzzle comes from the internet, so the page needs a connection to
    // it. When there is none, the visitor is told so plainly.
    showCover(
      `${error && error.message ? error.message : 'The puzzle could not be fetched.'} The page needs a connection to the internet.`,
      true
    );
    setStatus('', '');
  } finally {
    state.busy = false;
    newPuzzleButton.disabled = false;
    hintButton.disabled = false;
    giveUpButton.disabled = false;
  }
}

/** The hint for a puzzle that is not solved yet. */
function askForHint() {
  if (!state.puzzle || state.busy || state.finished) return;
  state.busy = true;
  setStatus('Looking for a hint…', 'busy');

  const themes = state.puzzle.themes || [];
  const lines = [];
  for (const theme of themes) {
    if (THEME_HINTS[theme]) lines.push(THEME_HINTS[theme]);
  }
  if (lines.length === 0) {
    lines.push('Look for the move that gives check or takes a piece first.');
  }

  const expected = state.solution[state.nextSolver];
  const hint = lines.slice(0, 3).join(' ');
  setStatus(
    expected
      ? `${hint} The piece that has to move is your ${pieceWord(expected)}.`
      : hint,
    ''
  );
  state.busy = false;
}

/** Show the whole line of the puzzle. */
function giveUp() {
  if (!state.puzzle || state.busy || state.finished) return;
  state.busy = true;
  setStatus('Looking for the line…', 'busy');

  state.finished = true;
  setStatus(
    `The line of the puzzle: ${lineOfThePuzzle()}. You play the first of every pair.`,
    'bad'
  );
  state.busy = false;
}

/**
 * The line of the puzzle, written the way a game is written down.
 *
 * The line is played out from the start of the puzzle, so the moves that
 * were already made are written down as well.
 */
function lineOfThePuzzle() {
  let position = state.start || state.position;
  const moves = [];

  for (const uci of state.solution) {
    const move = describeMove(position, uci);
    if (!move) break;
    moves.push(moveToSan(position, move));
    position = applyMove(position, move);
  }

  return moves.join(', ');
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
