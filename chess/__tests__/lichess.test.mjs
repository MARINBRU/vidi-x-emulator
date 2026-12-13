import { describe, expect, it, beforeEach } from 'vitest';
import { parseFen, pieceCount } from '../chess-rules.js';
import {
  cloudEvalMove,
  fetchPuzzle,
  opponentMove,
  tablebaseMove,
} from '../lichess.js';

/**
 * The tests of the talks with Lichess.
 *
 * The page asks Lichess from the browser, so these tests watch what the
 * page asks and what it does with the answer. The answers are written here
 * by hand, because the real ones cannot be reached from the tests.
 */

/** The puzzle the answer of Lichess carries. */
const PAYLOAD = {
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

/** The requests the page made. */
let asked = [];

/** Write an answer for a request. */
function answer(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

/** The answer for every address the page knows. */
function stubAnswers(handlers = {}) {
  return async (url) => {
    const target = String(url);
    asked.push(target);
    for (const [needle, reply] of Object.entries(handlers)) {
      if (target.includes(needle)) {
        return typeof reply === 'function' ? reply(target) : reply;
      }
    }
    if (target.includes('puzzle/next')) return answer(PAYLOAD);
    if (target.includes('cloud-eval')) return answer({ error: 'Not found' }, { ok: false, status: 404 });
    if (target.includes('tablebase')) return answer({ category: 'unknown', dtz: null, moves: [] });
    return answer({ error: 'Not found' }, { ok: false, status: 404 });
  };
}

beforeEach(() => {
  asked = [];
});

describe('the puzzle of Lichess', () => {
  it('is asked for with the difficulty and the theme the visitor picked', async () => {
    global.fetch = stubAnswers();

    const puzzle = await fetchPuzzle({ difficulty: 'harder', theme: 'mateIn2' });

    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('https://lichess.org/api/puzzle/next');
    expect(asked[0]).toContain('difficulty=harder');
    expect(asked[0]).toContain('angle=mateIn2');
    expect(asked[0]).toContain('app_name=');
    // The puzzle comes back whole.
    expect(puzzle.id).toBe('4LWmj');
    expect(puzzle.rating).toBe(1046);
    expect(puzzle.plays).toBe(482);
    expect(puzzle.themes).toEqual(['short', 'endgame', 'mateIn2']);
    expect(puzzle.solution).toEqual(['h3h2', 'g1f1', 'h2f2']);
    expect(puzzle.fen).toBe('8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/6K1 b - - 1 1');
    expect(puzzle.side).toBe('black');
    expect(puzzle.link).toBe('https://lichess.org/training/4LWmj');
  });

  it('is read from the game when the answer carries no position', async () => {
    global.fetch = stubAnswers({
      'puzzle/next': answer({
        game: {
          id: 'g',
          perf: { key: 'rapid', name: 'Rapid' },
          pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6',
          players: [
            { name: 'A', id: 'a', color: 'white', rating: 1 },
            { name: 'B', id: 'b', color: 'black', rating: 2 },
          ],
        },
        puzzle: {
          id: 'p',
          rating: 1,
          plays: 1,
          solution: ['c6b4'],
          themes: ['fork'],
          // Five half-moves have been played: e4 e5 Nf3 Nc6 Bb5.
          initialPly: 5,
        },
      }),
    });

    const puzzle = await fetchPuzzle({});
    // The position is the one after the fifth half-move of the game.
    expect(puzzle.fen.startsWith('r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3')).toBe(true);
  });

  it('says plainly when Lichess cannot be reached', async () => {
    global.fetch = async () => {
      throw new Error('The network is not there.');
    };

    await expect(fetchPuzzle({})).rejects.toThrow(/could not be reached/i);
  });

  it('says plainly when Lichess asks for a slower pace', async () => {
    global.fetch = stubAnswers({
      'puzzle/next': answer({ error: 'Too many requests' }, { ok: false, status: 429 }),
    });

    await expect(fetchPuzzle({})).rejects.toThrow(/slower pace/i);
  });
});

describe('the tablebase of Lichess', () => {
  it('gives the move of the position it knows', async () => {
    global.fetch = stubAnswers({
      tablebase: answer({
        category: 'mate',
        dtz: -5,
        moves: [{ uci: 'g1f1', san: 'Kf1', dtz: -5, zeroing: false, checkmate: true }],
      }),
    });

    const move = await tablebaseMove(parseFen('8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/6K1 b - - 1 1'));
    expect(move.move).toBe('g1f1');
    expect(move.san).toBe('Kf1');
    expect(move.source).toBe('tablebase');
    expect(asked[0]).toContain('https://tablebase.lichess.org/standard?fen=');
  });

  it('gives nothing for a position it does not know', async () => {
    global.fetch = stubAnswers({
      tablebase: answer({ category: 'unknown', dtz: null, moves: [] }),
    });

    const move = await tablebaseMove(parseFen('8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/6K1 b - - 1 1'));
    expect(move).toBeNull();
  });
});

describe('the cloud engine of Lichess', () => {
  it('gives the first move of the variation it knows', async () => {
    global.fetch = stubAnswers({
      'cloud-eval': answer({
        depth: 20,
        fen: '8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/6K1 b - - 1 1',
        knodes: 100,
        pvs: [{ cp: -120, moves: 'g1f1 f3e2' }],
      }),
    });

    const move = await cloudEvalMove(parseFen('8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/6K1 b - - 1 1'));
    expect(move.move).toBe('g1f1');
    expect(move.source).toBe('cloud-engine');
    expect(move.eval).toBe(-120);
    expect(asked[0]).toContain('https://lichess.org/api/cloud-eval?fen=');
  });

  it('gives nothing for a position it has not seen', async () => {
    global.fetch = stubAnswers();

    const move = await cloudEvalMove(parseFen('8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/6K1 b - - 1 1'));
    expect(move).toBeNull();
  });
});

describe('the move of the opponent', () => {
  /**
   * The position after the move of the visitor, so it is the turn of the
   * opponent. It is the position of the puzzle of the tests, after the
   * queen of black has gone from h3 to h2.
   */
  const afterTheSolver = parseFen('8/p7/1p4pk/1P6/P2RQP2/3P2p1/7q/6K1 w - - 1 2');

  it('comes from the tablebase when the position has few enough pieces', async () => {
    global.fetch = stubAnswers({
      tablebase: answer({
        category: 'mate',
        dtz: -5,
        moves: [{ uci: 'e1f1', san: 'Qf1', dtz: -5, zeroing: false }],
      }),
    });

    // A position of three pieces, so the tables know it.
    const small = parseFen('8/8/8/8/8/3k4/8/3KQ3 w - - 0 1');
    expect(pieceCount(small)).toBeLessThanOrEqual(7);

    const reply = await opponentMove(small, ['e1f1'], 0);
    expect(reply.choice.move).toBe('e1f1');
    expect(reply.choice.source).toBe('tablebase');
    // The place in the line follows along.
    expect(reply.nextSolver).toBe(1);
    // The cloud engine was not needed.
    expect(asked.some((url) => url.includes('cloud-eval'))).toBe(false);
  });

  it('comes from the cloud engine when the tablebase does not know the position', async () => {
    global.fetch = stubAnswers({
      'cloud-eval': answer({
        depth: 20,
        fen: '8/p7/1p4pk/1P6/P2RQP2/3P2p1/7q/6K1 w - - 1 2',
        knodes: 100,
        pvs: [{ cp: -120, moves: 'g1f1 f3e2' }],
      }),
    });

    const reply = await opponentMove(afterTheSolver, ['h3h2', 'g1f1', 'h2f2'], 1);
    expect(reply.choice.move).toBe('g1f1');
    expect(reply.choice.source).toBe('cloud-engine');
    expect(reply.nextSolver).toBe(2);
  });

  it('comes from the line of the puzzle when no engine knows the position', async () => {
    global.fetch = stubAnswers();

    const reply = await opponentMove(afterTheSolver, ['h3h2', 'g1f1', 'h2f2'], 1);
    expect(reply.choice.move).toBe('g1f1');
    expect(reply.choice.source).toBe('puzzle-line');
    expect(reply.choice.san).toBe('Kf1');
    expect(reply.nextSolver).toBe(2);
  });

  it('is not asked of the tablebase when there are too many pieces', async () => {
    global.fetch = stubAnswers();

    // A position with more than seven pieces is out of reach of the
    // tables, so they are not asked at all.
    expect(pieceCount(afterTheSolver)).toBeGreaterThan(7);

    await opponentMove(afterTheSolver, ['h3h2', 'g1f1', 'h2f2'], 1);
    expect(asked.some((url) => url.includes('tablebase'))).toBe(false);
  });
});
