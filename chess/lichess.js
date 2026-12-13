/**
 * The talks with Lichess, made from the browser.
 *
 * The page needs three things from Lichess: a puzzle, and the best move of
 * the other side. All three are asked for from the browser, so the site
 * only has to send the page itself. Nothing has to run on the server.
 *
 * The addresses are the public ones of Lichess. They need no key and no
 * account, and they allow a request from a page on another address, so the
 * browser may ask them itself.
 */
import {
  applyMove,
  findMoveBySan,
  formatFen,
  generateLegalMoves,
  moveToUci,
  parseFen,
  pieceCount,
  sanOf,
} from './chess-rules.js';

/** The address of the API of Lichess. */
export const LICHESS = 'https://lichess.org';

/** The address of the tablebase of Lichess. */
export const TABLEBASE = 'https://tablebase.lichess.org';

/**
 * The name the API is asked under.
 *
 * Lichess asks for the name of the program, so it can get in touch when
 * something is wrong. The browser cannot say what it is, because the name
 * of the program is a header the browser does not let a page set, so the
 * name is put in the address instead.
 */
const APP_NAME = 'vidi-x-emulator';

/**
 * Ask a server for something and give back the answer as it came.
 *
 * The answer is given back as it came, also when it is not what was asked
 * for, so the caller can tell the two apart.
 */
export async function fetchJson(url, { timeout = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const text = await response.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    return { ok: response.ok, status: response.status, body };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: null,
      error: String(error && error.message ? error.message : error),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The themes of a puzzle, as plain names.
 *
 * The API writes them as names in the newer answers, and as objects with
 * the name in them in the older ones.
 */
function themeNames(themes) {
  if (!Array.isArray(themes)) return [];
  const names = [];
  for (const theme of themes) {
    if (typeof theme === 'string') {
      names.push(theme);
    } else if (theme && typeof theme === 'object') {
      const name = theme.name && typeof theme.name === 'object' ? theme.name.name : theme.name;
      if (typeof name === 'string') names.push(name);
      else if (typeof theme.id === 'string') names.push(theme.id);
    }
  }
  return names;
}

/**
 * The position of a puzzle out of the game it was taken from.
 *
 * The puzzle of Lichess usually carries the position itself. When it does
 * not, the game is played out up to the move that made the puzzle.
 */
function fenFromPgn(pgn, initialPly) {
  try {
    const moves = String(pgn)
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/;.*$/gm, ' ')
      .replace(/\d+\.(\.\.)?/g, ' ')
      .replace(/\$\d+/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    let state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const limit = Number.isInteger(initialPly) ? initialPly : moves.length;
    for (const token of moves.slice(0, limit)) {
      const move = findMoveBySan(state, token);
      if (!move) return null;
      state = applyMove(state, move);
    }
    return formatFen(state);
  } catch {
    return null;
  }
}

/**
 * Ask Lichess for a puzzle.
 *
 * The puzzle is asked for at random, and the side to play is the side the
 * puzzle is meant for. The line of the puzzle comes with it, because that
 * is how the API gives it away.
 */
export async function fetchPuzzle({ difficulty, theme } = {}) {
  const query = new URLSearchParams({ app_name: APP_NAME });
  if (difficulty) query.set('difficulty', difficulty);
  if (theme) query.set('angle', theme);

  const response = await fetchJson(`${LICHESS}/api/puzzle/next?${query.toString()}`);
  if (!response.ok || !response.body || !response.body.puzzle) {
    const message =
      response.status === 429
        ? 'Lichess is asking for a slower pace. Please try again in a moment.'
        : 'The puzzle database of Lichess could not be reached.';
    throw new Error(message);
  }

  const raw = response.body.puzzle;
  const solution = Array.isArray(raw.solution) ? raw.solution.slice() : [];
  if (solution.length === 0) {
    throw new Error('That puzzle could not be read.');
  }

  let fen = raw.fen;
  if (!fen && response.body.game && response.body.game.pgn) {
    fen = fenFromPgn(response.body.game.pgn, raw.initialPly);
  }
  if (!fen) {
    throw new Error('That puzzle could not be read.');
  }

  const game = response.body.game || {};
  const players = Array.isArray(game.players) ? game.players : [];

  return {
    id: raw.id,
    fen,
    rating: raw.rating ?? null,
    plays: raw.plays ?? null,
    themes: themeNames(raw.themes),
    solution,
    side: parseFen(fen).turn === 'w' ? 'white' : 'black',
    game: {
      id: game.id || '',
      perf: game.perf && game.perf.name ? game.perf.name : '',
      white: players[0] ? players[0].name : '',
      black: players[1] ? players[1].name : '',
    },
    link: `https://lichess.org/training/${raw.id}`,
  };
}

/**
 * Ask the tablebase of Lichess for the best move.
 *
 * The tablebase knows the exact answer for every position of seven pieces
 * or fewer, so its move is the best move there is.
 *
 * A position that the tables do not cover is answered as well, but then the
 * answer holds every move that is allowed and the result is marked as
 * unknown. Such an answer is of no use here, so it is thrown away.
 */
export async function tablebaseMove(state) {
  const fen = formatFen(state);
  const query = fen.replace(/ /g, '_');
  const response = await fetchJson(`${TABLEBASE}/standard?fen=${encodeURIComponent(query)}`);

  if (!response.ok || !response.body || !Array.isArray(response.body.moves)) return null;

  const covered = response.body.dtz !== null && response.body.dtz !== undefined;
  if (!covered || response.body.category === 'unknown') return null;

  const best = response.body.moves[0];
  if (!best || !best.uci) return null;

  return {
    move: best.uci,
    san: best.san || null,
    source: 'tablebase',
    sourceLabel: 'the Lichess tablebase',
    eval: null,
    mate: null,
  };
}

/**
 * Ask the cloud engine of Lichess for the best move.
 *
 * The cloud engine keeps the results of the positions it has already
 * looked at. It knows the openings very well and it does not know every
 * middlegame position, and then it says that it does not know it.
 */
export async function cloudEvalMove(state) {
  const fen = formatFen(state);
  const response = await fetchJson(
    `${LICHESS}/api/cloud-eval?fen=${encodeURIComponent(fen)}&multiPv=1`
  );

  if (!response.ok || !response.body || !Array.isArray(response.body.pvs)) return null;

  const variation = response.body.pvs[0];
  if (!variation || !variation.moves) return null;

  const move = String(variation.moves).split(' ')[0];
  if (!move) return null;

  return {
    move,
    san: null,
    source: 'cloud-engine',
    sourceLabel: 'the Lichess cloud engine',
    eval: typeof variation.cp === 'number' ? variation.cp : null,
    mate: typeof variation.mate === 'number' ? variation.mate : null,
  };
}

/**
 * The move the other side plays.
 *
 * The engines of Lichess are asked first, because the visitor is playing
 * against them. The reply of the puzzle itself is only used when the
 * engines do not know the position, and it is the line that the Lichess
 * engine found when the puzzle was made.
 *
 * The state of the puzzle is the position and the place in the line, and
 * it is given back, because the line has to follow along.
 */
export async function opponentMove(position, solution, nextSolver) {
  const opponentIndex = nextSolver;
  const expected = solution[opponentIndex];

  let choice = null;

  // The tablebase knows the answer for every position of seven pieces or
  // fewer, so it is asked first.
  if (pieceCount(position) <= 7) {
    choice = await tablebaseMove(position);
  }
  if (!choice) {
    choice = await cloudEvalMove(position);
  }

  const legal = generateLegalMoves(position).map(moveToUci);
  if (choice && legal.includes(choice.move)) {
    if (choice.move === expected) {
      nextSolver = opponentIndex + 1;
    } else {
      // The engine played another move. The puzzle can still go on when
      // that move is somewhere further along its line.
      const found = findFrom(solution, choice.move, opponentIndex + 1);
      if (found > 0) {
        nextSolver = found + 1;
      } else {
        choice = null;
      }
    }
  } else {
    choice = null;
  }

  if (!choice) {
    if (!expected) return { choice: null, nextSolver };
    choice = {
      move: expected,
      san: sanOf(position, expected),
      source: 'puzzle-line',
      sourceLabel: 'the line Lichess found for this puzzle',
      eval: null,
      mate: null,
    };
    nextSolver = opponentIndex + 1;
  }

  if (!choice.san) {
    choice.san = sanOf(position, choice.move);
  }

  return { choice, nextSolver };
}

/** The place of a move in a list of moves, counted from a given place on. */
export function findFrom(list, value, start) {
  for (let index = start; index < list.length; index += 1) {
    if (list[index] === value) return index;
  }
  return -1;
}
