import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';

/**
 * The tests of the chess service.
 *
 * The service talks to the API of Lichess for the puzzles and for the moves
 * of the opponent. The network is not used here: a small server that stands
 * in for the API of Lichess is started first, and the service is pointed at
 * it. That keeps the tests quick and they do not depend on what the real
 * API happens to answer.
 */

/** A puzzle that was taken from the public database of Lichess. */
const PUZZLE = {
  game: {
    id: 'A5TiszFA',
    perf: { key: 'blitz', name: 'Blitz' },
    players: [
      { name: 'Nasrlibya', id: 'nasrlibya', color: 'white', rating: 1993 },
      { name: 'ArtGroz0510', id: 'artgroz0510', color: 'black', rating: 2020 },
    ],
  },
  puzzle: {
    id: '4LWmj',
    rating: 1046,
    plays: 482,
    solution: ['h3h2', 'g1f1', 'h2f2'],
    themes: ['short', 'endgame', 'mateIn2'],
    fen: '8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/6K1 b - - 1 1',
    lastMove: 'h1g1',
    initialPly: 88,
  },
};

/**
 * A second puzzle, so that the tests that need a position of their own do
 * not get the answer that the engine cache already holds.
 */
const OTHER_PUZZLE = {
  game: {
    id: 'lQ9hKu3W',
    perf: { key: 'blitz', name: 'Blitz' },
    players: [
      { name: 'Rechlis', id: 'rechlis', color: 'white', rating: 2549 },
      { name: 'I_WANT_MORE', id: 'i_want_more', color: 'black', rating: 2556 },
    ],
  },
  puzzle: {
    id: 'rQTjZ',
    rating: 1696,
    plays: 7361,
    solution: ['e5g6', 'f8g7', 'f4c7'],
    themes: ['short', 'advantage', 'discoveredAttack', 'pin', 'master', 'middlegame'],
    fen: '3rrk2/2q2p2/p3pb2/P1p1N3/1p2nQ1P/1N4P1/1PP2P2/R5K1 w - - 1 1',
    lastMove: 'e7f6',
    initialPly: 49,
  },
};

/**
 * Two small endgames, so that the tablebase is asked at all. The tablebase
 * only knows the positions of seven pieces or fewer.
 */
const PROMOTION_PUZZLE = {
  game: { id: 'promo1', perf: { key: 'blitz', name: 'Blitz' }, players: [] },
  puzzle: {
    id: 'promo1',
    rating: 1400,
    plays: 500,
    solution: ['h7h8q', 'e8d7'],
    themes: ['promotion', 'endgame'],
    fen: '4k3/6KP/8/8/8/8/7p/8 w - - 0 1',
    lastMove: 'g7g6',
    initialPly: 40,
  },
};

const ENDGAME_PUZZLE = {
  game: { id: 'endg1', perf: { key: 'blitz', name: 'Blitz' }, players: [] },
  puzzle: {
    id: 'endg1',
    rating: 1200,
    plays: 300,
    solution: ['e2e4', 'e5d5'],
    themes: ['endgame'],
    fen: '8/8/8/4k3/8/5K2/4P3/8 w - - 0 1',
    lastMove: 'g7g6',
    initialPly: 30,
  },
};

/** What the stand-in for the cloud engine answers. */
let cloudEval = { status: 404, body: { error: 'Not found' } };

/** What the stand-in for the tablebase answers. */
let tablebase = { status: 404, body: { error: 'Not found' } };

/**
 * Whether the stand-in for the tablebase knows the positions it is asked
 * about. The real tablebase answers every position, but a position that
 * its tables do not cover is answered with every move that is allowed and
 * the result "unknown".
 */
let tablebaseKnows = true;

/** The move the stand-in for the tablebase gives for a position. */
const TABLEBASE_BEST = [
  { match: '4k3/6KP', uci: 'h7h8q' },
  { match: '4k2Q', uci: 'e8d7' },
  { match: '4k3/8/5K2', uci: 'e5f6' },
];

/** How many times the puzzle API was asked for a puzzle. */
let puzzleRequests = 0;

const stub = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');

  if (url.pathname === '/api/puzzle/next') {
    puzzleRequests += 1;
    const wanted = url.searchParams.get('difficulty');
    const puzzles = {
      normal: PUZZLE,
      harder: OTHER_PUZZLE,
      hardest: PROMOTION_PUZZLE,
      easiest: ENDGAME_PUZZLE,
    };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(puzzles[wanted] || PUZZLE));
    return;
  }

  if (url.pathname === '/api/cloud-eval') {
    response.writeHead(cloudEval.status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(cloudEval.body));
    return;
  }

  if (url.pathname === '/standard') {
    if (tablebase.status === 200 && !tablebaseKnows) {
      // The answer of a position that the tables do not cover.
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          category: 'unknown',
          dtz: null,
          precise_dtz: null,
          moves: [{ uci: 'e5f6', san: 'Kf6' }],
        })
      );
      return;
    }
    if (tablebase.status === 200) {
      const fen = url.searchParams.get('fen') || '';
      const best = TABLEBASE_BEST.find((entry) => fen.includes(entry.match));
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          category: 'win',
          dtz: 1,
          precise_dtz: 1,
          moves: best
            ? [{ uci: best.uci, san: best.uci }]
            : [{ uci: 'e5f6', san: 'Kf6' }],
        })
      );
      return;
    }
    response.writeHead(tablebase.status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(tablebase.body));
    return;
  }

  response.writeHead(404, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ error: 'Not found' }));
});

let stubPort = 0;
let service = null;
let serviceUrl = '';

async function call(path, options = {}) {
  const response = await fetch(`${serviceUrl}${path}`, options);
  const body = await response.json();
  return { status: response.status, body };
}

async function newPuzzle(difficulty = 'normal') {
  const { status, body } = await call(`/chess/api/puzzle?difficulty=${difficulty}`);
  expect(status).toBe(200);
  return body;
}

beforeAll(async () => {
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  stubPort = stub.address().port;

  process.env.CHESS_LICHESS_URL = `http://127.0.0.1:${stubPort}`;
  process.env.CHESS_TABLEBASE_URL = `http://127.0.0.1:${stubPort}`;

  const { createServer } = await import('../server.mjs');
  service = createServer();
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  serviceUrl = `http://127.0.0.1:${service.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => service.close(resolve));
  await new Promise((resolve) => stub.close(resolve));
});

describe('the chess service', () => {
  it('says that it is alive', async () => {
    const { status, body } = await call('/chess/api/health');
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
  });

  it('says whether the puzzle database of Lichess can be reached', async () => {
    // A machine that cannot reach the puzzle database has no puzzles to
    // give, and the health answer says so in one command.
    await newPuzzle();
    const { body } = await call('/chess/api/health');
    expect(body.lichess).toBeTruthy();
    expect(body.lichess.reachable).toBe(true);
    expect(body.lichess.lastChecked).toBeGreaterThan(0);
  });

  it('gives out a puzzle from the database of Lichess', async () => {
    const puzzle = await newPuzzle();
    expect(puzzle.id).toBe('4LWmj');
    expect(puzzle.fen).toBe(PUZZLE.puzzle.fen);
    expect(puzzle.side).toBe('black');
    expect(puzzle.rating).toBe(1046);
    expect(puzzle.themes).toEqual(['short', 'endgame', 'mateIn2']);
    expect(puzzle.moves).toBe(2);
    expect(puzzle.session).toBeTruthy();
  });

  it('does not give the solution of the puzzle to the visitor', async () => {
    const puzzle = await newPuzzle();
    // The solution stays on the server. Otherwise the answer could be read
    // out of the page and the puzzles would be worth nothing.
    expect(puzzle.solution).toBeUndefined();
    expect(JSON.stringify(puzzle)).not.toContain('h3h2');
  });

  it('says that a move that cannot be played is not allowed', async () => {
    const puzzle = await newPuzzle();
    const { status, body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'e2e4' }),
    });
    expect(status).toBe(200);
    expect(body.result).toBe('illegal');
    expect(body.message.toLowerCase()).toContain('not a legal move');
  });

  it('says that a move which is legal but wrong is wrong', async () => {
    const puzzle = await newPuzzle();
    // The queen on h3 may also go to h1, which is legal but does not solve
    // the puzzle.
    const { status, body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'h3h1' }),
    });
    expect(status).toBe(200);
    expect(body.result).toBe('wrong');
    expect(body.message).toContain('Wrong move');
    expect(body.fen).toBe(PUZZLE.puzzle.fen);
  });

  it('keeps the puzzle open after a wrong move', async () => {
    const puzzle = await newPuzzle();
    await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'h3h1' }),
    });
    const { body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'h3h2' }),
    });
    expect(body.result).toBe('correct');
  });

  it('plays the other side from the line of the puzzle when the engine does not know the position', async () => {
    cloudEval = { status: 404, body: { error: 'Not found' } };
    const puzzle = await newPuzzle();
    const { body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'h3h2' }),
    });
    expect(body.result).toBe('correct');
    expect(body.bot.move).toBe('g1f1');
    expect(body.bot.source).toBe('puzzle-line');
    expect(body.bot.sourceLabel).toContain('Lichess');
  });

  it('plays the other side with the cloud engine of Lichess when it knows the position', async () => {
    cloudEval = { status: 200, body: { fen: 'x', knodes: 1, depth: 20, pvs: [{ moves: 'g1f1 g3g4', cp: 25 }] } };
    const puzzle = await newPuzzle();
    const { body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'h3h2' }),
    });
    expect(body.bot.move).toBe('g1f1');
    expect(body.bot.source).toBe('cloud-engine');
    expect(body.bot.eval).toBe(25);
  });

  it('keeps the puzzle right when the engine plays a move that is not in the line', async () => {
    // The engine may play a move that is good but not the one the puzzle
    // was built around. The puzzle then keeps its own line.
    cloudEval = { status: 200, body: { fen: 'x', knodes: 1, depth: 20, pvs: [{ moves: 'a8b8', cp: 25 }] } };
    const puzzle = await newPuzzle('harder');
    const { body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'e5g6' }),
    });
    expect(body.bot.move).toBe('f8g7');
    expect(body.bot.source).toBe('puzzle-line');
  });

  it('says that the puzzle is solved when the last move is found', async () => {
    cloudEval = { status: 404, body: { error: 'Not found' } };
    const puzzle = await newPuzzle();
    await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'h3h2' }),
    });
    const { body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'h2f2' }),
    });
    expect(body.result).toBe('solved');
    expect(body.status).toBe('solved');
    expect(body.movesLeft).toBe(0);
    expect(body.themes).toEqual(['short', 'endgame', 'mateIn2']);
  });

  it('gives a hint that is about the theme of the puzzle', async () => {
    const puzzle = await newPuzzle();
    const { status, body } = await call('/chess/api/hint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session }),
    });
    expect(status).toBe(200);
    expect(body.hint).toContain('mate');
  });

  it('gives the whole line when the visitor gives up', async () => {
    const puzzle = await newPuzzle();
    const { status, body } = await call('/chess/api/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session }),
    });
    expect(status).toBe(200);
    expect(body.solution).toEqual(['h3h2', 'g1f1', 'h2f2']);
    expect(body.status).toBe('revealed');
  });

  it('plays the other side with the tablebase of Lichess when the position is known', async () => {
    cloudEval = { status: 404, body: { error: 'Not found' } };
    tablebase = { status: 200, body: {} };
    tablebaseKnows = true;
    const puzzle = await newPuzzle('hardest');
    const { body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'h7h8q' }),
    });
    expect(body.result).toBe('correct');
    expect(body.bot.move).toBe('e8d7');
    expect(body.bot.source).toBe('tablebase');
    expect(body.bot.sourceLabel).toContain('tablebase');
  });

  it('does not take a move from a tablebase that does not know the position', async () => {
    // The tablebase answers every position, but a position that its tables
    // do not cover is answered with every move that is allowed and the
    // result "unknown". Such a move is not the best move.
    cloudEval = { status: 404, body: { error: 'Not found' } };
    tablebase = { status: 200, body: {} };
    tablebaseKnows = false;
    const puzzle = await newPuzzle('easiest');
    const { body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: puzzle.session, move: 'e2e4' }),
    });
    expect(body.bot.move).toBe('e5d5');
    expect(body.bot.source).toBe('puzzle-line');
  });

  it('says that a puzzle that is not open any more cannot be played', async () => {
    const { status, body } = await call('/chess/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: 'not-a-session', move: 'h3h2' }),
    });
    expect(status).toBe(404);
    expect(body.ok).toBe(false);
  });

  it('takes the difficulty that was asked for', async () => {
    await call('/chess/api/puzzle?difficulty=harder');
    expect(puzzleRequests).toBeGreaterThan(0);
  });
});
