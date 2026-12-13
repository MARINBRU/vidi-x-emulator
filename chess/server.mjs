#!/usr/bin/env node
/**
 * Chess puzzle API for the /chess page.
 *
 * The service does three things:
 *
 *   1. It fetches a puzzle from the public puzzle database of Lichess. That
 *      database holds millions of puzzles and needs no key and no account.
 *   2. It keeps the solution of the puzzle on this side, so the visitor
 *      cannot read the answer out of the page. The server is what decides
 *      that a move is the wanted one, and it says so plainly when it is not.
 *   3. It plays the other side. The reply comes from Lichess as well: from
 *      the tablebase of Lichess when the position has few enough pieces,
 *      from the cloud engine of Lichess when the position is one that the
 *      engine has already looked at, and otherwise from the forced line of
 *      the puzzle, which is the line the Lichess engine found in the first
 *      place.
 *
 * Only the modules that come with Node are used, so the service starts on
 * a Raspberry Pi and on a phone with Termux without installing anything.
 *
 * Environment:
 *   CHESS_HOST  Address to listen on. Defaults to 127.0.0.1.
 *   CHESS_PORT  Port to listen on. Defaults to 3081.
 */
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applyMove,
  describeMove,
  findMoveBySan,
  formatFen,
  generateLegalMoves,
  moveToSan,
  moveToUci,
  parseFen,
  pieceCount,
  sanOf,
  squareIndex,
  squareName,
  WHITE,
} from './chess-rules.js';

const HOST = process.env.CHESS_HOST || '127.0.0.1';
const PORT = Number(process.env.CHESS_PORT || 3081);

// The addresses of the API of Lichess. They can be pointed somewhere else
// for the tests, so that the tests do not need the network.
const LICHESS = process.env.CHESS_LICHESS_URL || 'https://lichess.org';
const TABLEBASE = process.env.CHESS_TABLEBASE_URL || 'https://tablebase.lichess.org';
const APP_NAME = 'vidi-x-emulator';

/** How long a session lives before it is forgotten. */
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

/** How long a session stays quiet before it is forgotten. */
const SESSION_IDLE_MS = 30 * 60 * 1000;

/** The difficulties the Lichess API understands. */
const DIFFICULTIES = ['easiest', 'easier', 'normal', 'harder', 'hardest'];

/** The themes a visitor can pick. They are the themes Lichess trains on. */
const THEMES = [
  'mate',
  'mateIn1',
  'mateIn2',
  'mateIn3',
  'crack',
  'brilliant',
  'oneKnight',
  'trapped',
  'fork',
  'pin',
  'discoveredAttack',
  'defender',
  'long',
  'backRank',
  'rookEndgame',
  'bishopEndgame',
  'knightEndgame',
  'queenEndgame',
  'pawnEndgame',
  'clear',
  'suicide',
];

/** The hints that go with the themes Lichess names. */
const THEME_HINTS = {
  mate: 'There is a mate. Count the escape squares of the king first.',
  mateIn1: 'There is a mate in one. Check where the king can still go.',
  mateIn2: 'There is a mate in two. See how the king is chased into it.',
  mateIn3: 'There is a mate in three. Keep the pieces together.',
  crack: 'A piece of the opponent stands in the way and cannot move.',
  brilliant: 'A sacrifice sets the whole thing off.',
  oneKnight: 'One knight carries the whole combination.',
  trapped: 'A piece of the opponent is caught and cannot get away.',
  fork: 'Look for a move that hits two pieces at the same time.',
  pin: 'Look for a piece that cannot leave the line of the king.',
  skewer: 'A piece stands in front of a more valuable one.',
  discoveredAttack: 'Move a piece and a line opens behind it.',
  defender: 'The opponent defends something. Take it away first.',
  long: 'The combination takes more than one move to finish.',
  backRank: 'The king has nothing in front of it on its own back rank.',
  rookEndgame: 'Only rooks are left. Push the opponent to the edge.',
  bishopEndgame: 'Only bishops are left. Keep the diagonals open.',
  knightEndgame: 'Only knights are left. Look for the fork.',
  queenEndgame: 'Only the queen is left. Keep it safe.',
  pawnEndgame: 'Only pawns are left. Push the right ones.',
  clear: 'The position is clear. Look for the strongest forcing move.',
  suicide: 'A piece is given away on purpose.',
  advantage: 'The position is better for one side, but there is no mate.',
  short: 'The combination is short.',
  middlegame: 'The combination is in the middle of the game.',
  endgame: 'The combination is in the endgame.',
  quiet: 'The best move does not give a check.',
  discovered: 'Move a piece and a line opens behind it.',
  sacrifice: 'A piece is given away on purpose.',
  hangingPiece: 'A piece of the opponent is left without a guard.',
  trappedPiece: 'A piece of the opponent is caught.',
  doubleCheck: 'Two pieces give a check at the same time.',
  deflection: 'Draw a piece away from the square it guards.',
  attraction: 'Pull the opponent to the square you want.',
  threat: 'The opponent has to answer a threat. Answer it better.',
  overload: 'One piece is doing too much work.',
  interference: 'Step in the way of the opponent.',
  moveThreat: 'The opponent has to move, and that is the point.',
  bishop: 'The bishop carries the combination.',
  rook: 'The rook carries the combination.',
  queen: 'The queen carries the combination.',
  knight: 'The knight carries the combination.',
  pawn: 'A pawn carries the combination.',
  king: 'The king is the one that is in trouble.',
  battery: 'Two pieces are lined up on the same line.',
  desperado: 'The pawn is about to promote, so it has to be taken.',
  epaulette: 'The king is boxed in by its own pieces.',
  retreat: 'The piece cannot come forward any more.',
  rank: 'The whole action is on one rank.',
  file: 'The whole action is on one file.',
  diagonal: 'The whole action is on one diagonal.',
  corner: 'The opponent is driven into the corner.',
  edge: 'The opponent is driven to the edge of the board.',
  roundTrip: 'The piece has to go back to where it came from.',
  knightMobility: 'The knight has more squares to go to.',
  bishopMobility: 'The bishop has more squares to go to.',
  rookMobility: 'The rook has more squares to go to.',
  queenMobility: 'The queen has more squares to go to.',
  pawnMobility: 'A pawn has more squares to go to.',
  openFile: 'The file is free of pawns.',
  halfOpenFile: 'Only one pawn is left on the file.',
  outpost: 'A knight that cannot be chased away.',
  behindPawn: 'The pawn stands in front of the piece.',
  loosePieces: 'The pieces of the opponent have no guard.',
  coordinate: 'The pieces have to arrive at the same time.',
  capturing: 'Taking a piece is the point of the move.',
  oneMove: 'One move is enough.',
};

/**
 * The puzzles that are in hand.
 *
 * The API of Lichess is free, but it is also shared with everybody else, so
 * the service keeps a few puzzles ready for every kind of puzzle that is
 * asked for. The visitor then gets one at once, and the puzzles that are
 * left over are used by the visitors that come after.
 */
const puzzlePool = new Map();

/** How many puzzles are kept ready for every kind of puzzle. */
const POOL_SIZE = 3;

/** The moves the engines have already been asked for. */
const engineCache = new Map();

/** The sessions of the puzzles that are being played. */
const sessions = new Map();

/** The times the visitors asked for something, so the service stays polite. */
const requestLog = new Map();

/**
 * How the last call to Lichess went.
 *
 * The health answer of the service says whether the puzzle database can be
 * reached, so a machine that cannot reach it is told so in one command
 * instead of by guesswork.
 */
const lichessState = {
  reachable: null,
  lastChecked: 0,
  status: 0,
  error: '',
};

/**
 * Ask a server for something and give back the answer as it came.
 */
function fetchJson(url, { timeout = 8000, headers = {} } = {}) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(url);
    } catch {
      resolve({ ok: false, status: 0, error: 'The address is not valid.' });
      return;
    }

    const client = target.protocol === 'http:' ? http : https;
    const request = client.request(
      {
        hostname: target.hostname,
        port: target.port || undefined,
        path: target.pathname + target.search,
        method: 'GET',
        headers: {
          'User-Agent': `${APP_NAME} chess page`,
          Accept: 'application/json',
          ...headers,
        },
        timeout,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body = null;
          try {
            body = JSON.parse(text);
          } catch {
            body = null;
          }
          const ok = response.statusCode >= 200 && response.statusCode < 300;
          noteLichess(ok, response.statusCode, ok ? '' : `The answer was ${response.statusCode}.`);
          resolve({
            ok,
            status: response.statusCode,
            body,
            text,
          });
        });
      }
    );

    request.on('timeout', () => {
      request.destroy();
      noteLichess(false, 0, 'The request took too long.');
      resolve({ ok: false, status: 0, error: 'The request took too long.' });
    });
    request.on('error', (error) => {
      noteLichess(false, 0, error.message);
      resolve({ ok: false, status: 0, error: error.message });
    });
    request.end();
  });
}

/**
 * Write down how the last call to Lichess went.
 */
function noteLichess(reachable, status, error) {
  lichessState.reachable = reachable;
  lichessState.status = status;
  lichessState.error = error;
  lichessState.lastChecked = Date.now();
}

/** The address of the visitor, so the service can stay polite to Lichess. */
function clientAddress(request) {
  const forwarded = request.headers['cf-connecting-ip'];
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.trim();
  const real = request.headers['x-real-ip'];
  if (typeof real === 'string' && real.trim()) return real.trim();
  return request.socket?.remoteAddress || 'unknown';
}

/**
 * Say no to a visitor that asks for too much in too short a time.
 */
function rateLimited(address, bucket, limit) {
  const now = Date.now();
  const window = 60 * 1000;
  const times = (requestLog.get(`${address}:${bucket}`) || []).filter(
    (time) => now - time < window
  );
  if (times.length >= limit) {
    requestLog.set(`${address}:${bucket}`, times);
    return true;
  }
  times.push(now);
  requestLog.set(`${address}:${bucket}`, times);
  return false;
}

/** Forget the sessions and the counters that are no longer needed. */
function cleanUp() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.touchedAt > SESSION_IDLE_MS || now - session.createdAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
  for (const [key, times] of requestLog) {
    const fresh = times.filter((time) => now - time < 60 * 1000);
    if (fresh.length === 0) requestLog.delete(key);
    else requestLog.set(key, fresh);
  }
  for (const [key, pool] of puzzlePool) {
    const fresh = pool.filter((puzzle) => now - puzzle.storedAt < 30 * 60 * 1000);
    if (fresh.length === 0) puzzlePool.delete(key);
    else puzzlePool.set(key, fresh);
  }
  if (engineCache.size > 200) {
    const oldest = [...engineCache.entries()].sort((a, b) => a[1].storedAt - b[0].storedAt);
    engineCache.delete(oldest[0][0]);
  }
}

/**
 * A puzzle for the visitor, from the puzzles that are ready or, when there
 * are none, from the database of Lichess.
 */
async function getPuzzle({ difficulty, theme }) {
  const key = `${difficulty}:${theme || ''}`;
  const pool = puzzlePool.get(key);
  if (pool && pool.length > 0) {
    const puzzle = pool.shift();
    puzzlePool.set(key, pool);
    fillPool(key, { difficulty, theme });
    return { ok: true, puzzle };
  }

  const result = await fetchPuzzle({ difficulty, theme });
  if (!result.ok) return result;
  fillPool(key, { difficulty, theme });
  return result;
}

/**
 * Put puzzles in the pool, so that the next visitor does not have to wait
 * for the API of Lichess.
 */
function fillPool(key, options) {
  const pool = puzzlePool.get(key) || [];
  if (pool.length >= POOL_SIZE) return;
  puzzlePool.set(key, pool);

  fetchPuzzle(options)
    .then((result) => {
      if (!result.ok) return;
      const current = puzzlePool.get(key) || [];
      current.push(result.puzzle);
      puzzlePool.set(key, current);
    })
    .catch(() => {
      // A puzzle that could not be fetched is not a reason to stop.
    });
}

/**
 * Find a puzzle in the public database of Lichess.
 */
async function fetchPuzzle({ difficulty, theme }) {
  const query = new URLSearchParams();
  query.set('app_name', APP_NAME);
  if (difficulty) query.set('difficulty', difficulty);
  if (theme) query.set('angle', theme);

  const response = await fetchJson(`${LICHESS}/api/puzzle/next?${query.toString()}`);

  if (response.status === 429) {
    // The API asks for one request at a time and for a wait after this.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const retry = await fetchJson(`${LICHESS}/api/puzzle/next?${query.toString()}`);
    return readPuzzle(retry);
  }

  return readPuzzle(response);
}

/** Read the answer of the puzzle API and make a puzzle out of it. */
function readPuzzle(response) {
  if (!response.ok || !response.body || !response.body.puzzle) {
    const message =
      response.status === 429
        ? 'Lichess is asking for a slower pace. Please try again in a moment.'
        : 'The puzzle service did not answer. Please try again in a moment.';
    return { ok: false, message };
  }

  const raw = response.body.puzzle;
  const solution = Array.isArray(raw.solution) ? raw.solution.slice() : [];
  if (solution.length === 0) {
    return { ok: false, message: 'That puzzle could not be read. Please try again.' };
  }

  let fen = raw.fen;
  if (!fen && response.body.game && response.body.game.pgn) {
    fen = fenFromPgn(response.body.game.pgn, raw.initialPly);
  }
  if (!fen) {
    return { ok: false, message: 'That puzzle could not be read. Please try again.' };
  }

  let state;
  try {
    state = parseFen(fen);
  } catch {
    return { ok: false, message: 'That puzzle could not be read. Please try again.' };
  }

  const game = response.body.game || {};
  const players = Array.isArray(game.players) ? game.players : [];

  return {
    ok: true,
    puzzle: {
      id: raw.id,
      fen,
      rating: raw.rating,
      plays: raw.plays,
      themes: Array.isArray(raw.themes) ? raw.themes : [],
      solution,
      side: state.turn === WHITE ? 'white' : 'black',
      game: {
        id: game.id,
        perf: game.perf ? game.perf.name : null,
        white: players.find((player) => player.color === 'white')?.name || null,
        black: players.find((player) => player.color === 'black')?.name || null,
      },
      storedAt: Date.now(),
    },
  };
}

/**
 * Read the position of a puzzle out of the game it was taken from.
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
    let state = parseFen(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
    );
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
 * Ask the tablebase of Lichess for the best move.
 *
 * The tablebase knows the exact answer for every position of seven pieces
 * or fewer, so its move is the best move there is.
 *
 * A position that the tables do not cover is answered as well, but then the
 * answer holds every move that is allowed and the result is marked as
 * unknown. Such an answer is of no use here, so it is thrown away.
 */
async function tablebaseMove(state) {
  const fen = formatFen(state);
  const cached = engineCache.get(`tb:${fen}`);
  if (cached) return cached;

  const query = fen.replace(/ /g, '_');
  const response = await fetchJson(`${TABLEBASE}/standard?fen=${encodeURIComponent(query)}`);
  if (!response.ok || !response.body || !Array.isArray(response.body.moves)) return null;

  const covered = response.body.dtz !== null && response.body.dtz !== undefined;
  if (!covered || response.body.category === 'unknown') return null;

  const best = response.body.moves[0];
  if (!best || !best.uci) return null;

  const answer = {
    move: best.uci,
    san: best.san || null,
    source: 'tablebase',
    sourceLabel: 'the Lichess tablebase',
    eval: null,
    storedAt: Date.now(),
  };
  engineCache.set(`tb:${fen}`, answer);
  return answer;
}

/**
 * Ask the cloud engine of Lichess for the best move.
 *
 * The cloud engine keeps the results of the positions it has already
 * looked at. It knows the openings very well and it does not know every
 * middlegame position, and then it says that it does not know it.
 */
async function cloudEvalMove(state) {
  const fen = formatFen(state);
  const cached = engineCache.get(`ce:${fen}`);
  if (cached) return cached;

  const response = await fetchJson(
    `${LICHESS}/api/cloud-eval?fen=${encodeURIComponent(fen)}&multiPv=1`
  );
  if (!response.ok || !response.body || !Array.isArray(response.body.pvs)) return null;
  const variation = response.body.pvs[0];
  if (!variation || !variation.moves) return null;
  const move = String(variation.moves).split(' ')[0];
  if (!move) return null;

  const answer = {
    move,
    san: null,
    source: 'cloud-engine',
    sourceLabel: 'the Lichess cloud engine',
    eval: typeof variation.cp === 'number' ? variation.cp : null,
    mate: typeof variation.mate === 'number' ? variation.mate : null,
    storedAt: Date.now(),
  };
  engineCache.set(`ce:${fen}`, answer);
  return answer;
}

/**
 * The move the other side plays.
 *
 * The engines of Lichess are asked first, because the visitor is playing
 * against them. The reply of the puzzle itself is only used when the
 * engines do not know the position, and it is the line that the Lichess
 * engine found when the puzzle was made.
 */
async function botReply(session) {
  const opponentIndex = session.nextSolver;
  const expected = session.solution[opponentIndex];

  let choice = null;

  if (pieceCount(session.state) <= 7) {
    choice = await tablebaseMove(session.state);
  }
  if (!choice) {
    choice = await cloudEvalMove(session.state);
  }

  const legal = generateLegalMoves(session.state).map(moveToUci);
  if (choice && legal.includes(choice.move)) {
    if (choice.move === expected) {
      session.nextSolver = opponentIndex + 1;
    } else {
      // The engine played another move. The puzzle can still go on when
      // that move is somewhere further along its line.
      const found = findFrom(session.solution, choice.move, opponentIndex + 1);
      if (found > 0) {
        session.nextSolver = found + 1;
      } else {
        choice = null;
      }
    }
  } else {
    choice = null;
  }

  if (!choice) {
    if (!expected) return null;
    choice = {
      move: expected,
      san: sanOf(session.state, expected),
      source: 'puzzle-line',
      sourceLabel: 'the line Lichess found for this puzzle',
      eval: null,
    };
    session.nextSolver = opponentIndex + 1;
  }

  if (!choice.san) {
    choice.san = sanOf(session.state, choice.move);
  }

  session.state = applyMove(session.state, choice.move);
  session.botMoves.push(choice.move);
  return choice;
}

/** The place of a move in a list of moves, counted from a given place on. */
function findFrom(list, value, start) {
  for (let index = start; index < list.length; index += 1) {
    if (list[index] === value) return index;
  }
  return -1;
}

/** A new session for a puzzle. */
function openSession(puzzle) {
  const id = crypto.randomUUID();
  const state = parseFen(puzzle.fen);
  const session = {
    id,
    puzzle,
    solution: puzzle.solution.slice(),
    state,
    solverColor: state.turn,
    nextSolver: 0,
    status: 'playing',
    createdAt: Date.now(),
    touchedAt: Date.now(),
    botMoves: [],
  };
  sessions.set(id, session);
  return session;
}

/** What the visitor is told about the puzzle it is playing. */
function describePuzzle(session) {
  const solverMoves = Math.ceil(session.solution.length / 2);
  return {
    id: session.puzzle.id,
    session: session.id,
    fen: session.puzzle.fen,
    side: session.puzzle.side,
    rating: session.puzzle.rating,
    plays: session.puzzle.plays,
    themes: session.puzzle.themes,
    moves: solverMoves,
    totalPlies: session.solution.length,
    game: session.puzzle.game,
    source: 'the puzzle database of Lichess',
    link: `https://lichess.org/training/${session.puzzle.id}`,
  };
}

/**
 * Read the move the visitor made and answer it.
 */
async function handleMove(session, text) {
  const moves = generateLegalMoves(session.state);
  let move = describeMove(session.state, text);
  if (!move) {
    const found = findMoveBySan(session.state, text);
    move = found;
  }

  if (!move || !moves.some((candidate) => moveToUci(candidate) === moveToUci(move))) {
    return {
      result: 'illegal',
      status: session.status,
      message: 'That is not a legal move in this position.',
      fen: formatFen(session.state),
    };
  }

  const uci = moveToUci(move);
  const expected = session.solution[session.nextSolver];

  if (expected && uci !== expected) {
    return {
      result: 'wrong',
      status: session.status,
      message: `Wrong move. ${wrongMoveHint(session, expected)}`,
      fen: formatFen(session.state),
      wrong: true,
    };
  }

  // The move is the one the puzzle wants. It is played, and then the other
  // side answers.
  const san = moveToSan(session.state, move, moves);
  session.state = applyMove(session.state, move);
  session.nextSolver += 1;
  session.touchedAt = Date.now();

  const lastMove = { from: squareName(move.from), to: squareName(move.to), san };

  if (!expected || session.nextSolver >= session.solution.length) {
    session.status = 'solved';
    return {
      result: 'solved',
      status: 'solved',
      message: 'That is the puzzle solved.',
      fen: formatFen(session.state),
      lastMove,
      movesLeft: 0,
      themes: session.puzzle.themes,
      rating: session.puzzle.rating,
      link: `https://lichess.org/training/${session.puzzle.id}`,
    };
  }

  const reply = await botReply(session);
  const movesLeft = Math.max(
    0,
    Math.ceil(session.solution.length / 2) - session.nextSolver / 2
  );

  return {
    result: 'correct',
    status: session.status,
    message: 'Correct.',
    fen: formatFen(session.state),
    lastMove,
    bot: reply
      ? {
          move: reply.move,
          san: reply.san,
          source: reply.source,
          sourceLabel: reply.sourceLabel,
          eval: reply.eval ?? null,
          mate: reply.mate ?? null,
          from: reply.move.slice(0, 2),
          to: reply.move.slice(2, 4),
        }
      : null,
    movesLeft,
    themes: session.puzzle.themes,
    rating: session.puzzle.rating,
    link: `https://lichess.org/training/${session.puzzle.id}`,
  };
}

/** The words that say why the move was not the wanted one. */
function wrongMoveHint(session, expected) {
  const themes = session.puzzle.themes || [];
  const theme = themes.find((name) => THEME_HINTS[name]);
  const hint = theme ? THEME_HINTS[theme] : '';
  return `${hint} The move that is wanted starts with your ${pieceWord(session, expected)}.`.trim();
}

/** The name of the piece that makes a move, in words. */
function pieceWord(session, uci) {
  const names = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
  const from = squareIndex(uci.slice(0, 2));
  const piece = session.state.board[from];
  return names[String(piece || '').toUpperCase()] || 'piece';
}

/** The hint for a puzzle that is not solved yet. */
function buildHint(session) {
  const themes = session.puzzle.themes || [];
  const lines = [];
  for (const theme of themes) {
    if (THEME_HINTS[theme]) lines.push(THEME_HINTS[theme]);
  }
  if (lines.length === 0) {
    lines.push('Look for the move that gives check or takes a piece first.');
  }
  return {
    hint: lines.slice(0, 3).join(' '),
    themes,
  };
}

/** The whole solution of the puzzle, for the visitor that asks for it. */
function revealSolution(session) {
  session.status = 'revealed';
  return {
    result: 'revealed',
    status: 'revealed',
    message: 'Here is the line of the puzzle.',
    solution: session.solution,
    fen: formatFen(session.state),
    themes: session.puzzle.themes,
  };
}

/** Read the body of a request. */
function readBody(request) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        request.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(text ? JSON.parse(text) : {});
      } catch {
        resolve(null);
      }
    });
    request.on('error', () => resolve(null));
  });
}

/** Send an answer as JSON. */
function sendJson(response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  response.end(text);
}

/**
 * The routes of the service.
 */
export async function handle(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  let path = url.pathname;
  if (path.startsWith('/chess/api/')) path = path.slice('/chess'.length);
  else if (path === '/chess/api') path = '/api';

  const address = clientAddress(request);

  if (path === '/api/health' && request.method === 'GET') {
    sendJson(response, 200, {
      ok: true,
      service: 'chess',
      sessions: sessions.size,
      puzzles: [...puzzlePool.values()].reduce((total, pool) => total + pool.length, 0),
      // Whether the puzzle database of Lichess can be reached. A machine
      // that cannot reach it has no puzzles to give.
      lichess: {
        reachable: lichessState.reachable,
        status: lichessState.status,
        error: lichessState.error,
        lastChecked: lichessState.lastChecked,
      },
    });
    return;
  }

  if (path === '/api/puzzle' && request.method === 'GET') {
    if (rateLimited(address, 'puzzle', 30)) {
      sendJson(response, 429, {
        ok: false,
        message: 'Too many puzzles were asked for. Please wait a moment.',
      });
      return;
    }

    const difficulty = DIFFICULTIES.includes(url.searchParams.get('difficulty'))
      ? url.searchParams.get('difficulty')
      : 'normal';
    const theme = THEMES.includes(url.searchParams.get('theme'))
      ? url.searchParams.get('theme')
      : null;

    let result = await getPuzzle({ difficulty, theme });
    if (!result.ok) {
      // A puzzle that cannot be read is not a reason to leave the visitor
      // without a puzzle, so a second try is made.
      result = await fetchPuzzle({ difficulty, theme });
    }
    if (!result.ok) {
      sendJson(response, 502, { ok: false, message: result.message });
      return;
    }

    const session = openSession(result.puzzle);
    sendJson(response, 200, { ok: true, ...describePuzzle(session) });
    return;
  }

  if (path === '/api/move' && request.method === 'POST') {
    if (rateLimited(address, 'move', 240)) {
      sendJson(response, 429, {
        ok: false,
        message: 'Too many moves were sent. Please wait a moment.',
      });
      return;
    }
    const body = await readBody(request);
    if (!body) {
      sendJson(response, 400, { ok: false, message: 'The request could not be read.' });
      return;
    }
    const session = sessions.get(body.session);
    if (!session) {
      sendJson(response, 404, {
        ok: false,
        message: 'That puzzle is no longer open. Please ask for a new one.',
      });
      return;
    }
    if (session.status !== 'playing') {
      sendJson(response, 409, {
        ok: false,
        status: session.status,
        message:
          session.status === 'solved'
            ? 'This puzzle is already solved. Please ask for a new one.'
            : 'This puzzle was already given up. Please ask for a new one.',
      });
      return;
    }
    if (!body.move || typeof body.move !== 'string') {
      sendJson(response, 400, { ok: false, message: 'No move was sent.' });
      return;
    }

    const answer = await handleMove(session, body.move);
    sendJson(response, 200, { ok: true, ...answer });
    return;
  }

  if (path === '/api/hint' && request.method === 'POST') {
    const body = await readBody(request);
    const session = body ? sessions.get(body.session) : null;
    if (!session) {
      sendJson(response, 404, { ok: false, message: 'That puzzle is no longer open.' });
      return;
    }
    sendJson(response, 200, { ok: true, ...buildHint(session) });
    return;
  }

  if (path === '/api/reveal' && request.method === 'POST') {
    const body = await readBody(request);
    const session = body ? sessions.get(body.session) : null;
    if (!session) {
      sendJson(response, 404, { ok: false, message: 'That puzzle is no longer open.' });
      return;
    }
    sendJson(response, 200, { ok: true, ...revealSolution(session) });
    return;
  }

  sendJson(response, 404, { ok: false, message: 'There is nothing at that address.' });
}

/**
 * The server of the page.
 */
export function createServer() {
  return http.createServer((request, response) => {
    handle(request, response).catch((error) => {
      sendJson(response, 500, {
        ok: false,
        message: 'Something went wrong on the server.',
        detail: String(error && error.message ? error.message : error),
      });
    });
  });
}

// The server only starts when this file is run on its own, so that the
// tests can use the parts of it without a port of their own.
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`[chess] listening on ${HOST}:${PORT}`);
  });

  const cleanupTimer = setInterval(cleanUp, 5 * 60 * 1000);
  cleanupTimer.unref();

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 2000).unref();
    });
  }
}
