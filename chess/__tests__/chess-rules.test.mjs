import { describe, expect, it } from 'vitest';

import {
  applyMove,
  describeMove,
  findMoveBySan,
  formatFen,
  generateLegalMoves,
  isCheck,
  isCheckmate,
  isStalemate,
  moveToSan,
  moveToUci,
  parseFen,
  sanOf,
  squareIndex,
  squareName,
} from '../chess-rules.js';

/**
 * The tests of the chess rules.
 *
 * The heart of it is the perft test. Perft counts the leaves of the tree of
 * moves, so a wrong rule changes the number. The numbers below are the ones
 * that every chess program has to give, and they are the proof that the
 * rules of this module are the rules of chess.
 */
function perft(state, depth) {
  const moves = generateLegalMoves(state);
  if (depth === 1) return moves.length;
  let nodes = 0;
  for (const move of moves) {
    nodes += perft(applyMove(state, move), depth - 1);
  }
  return nodes;
}

const POSITIONS = [
  {
    name: 'the start of the game',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    counts: [20, 400, 8902, 197281],
  },
  {
    name: 'a middlegame with castling on both sides',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    counts: [48, 2039, 97862],
  },
  {
    name: 'an endgame with an en passant in it',
    fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    counts: [14, 191, 2812, 43238],
  },
  {
    name: 'a position with promotions on both sides',
    fen: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    counts: [6, 264, 9467],
  },
  {
    name: 'a position where the black king is in the middle',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    counts: [44, 1486, 62379],
  },
  {
    name: 'a quiet middlegame',
    fen: 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
    counts: [46, 2079, 89890],
  },
];

describe('the rules of chess', () => {
  it.each(POSITIONS)('counts the moves of $name', ({ fen, counts }) => {
    const state = parseFen(fen);
    counts.forEach((expected, index) => {
      expect(perft(state, index + 1)).toBe(expected);
    });
  });

  it('reads a position and writes it back the same way', () => {
    for (const { fen } of POSITIONS) {
      expect(formatFen(parseFen(fen))).toBe(fen);
    }
  });

  it('knows the name of a square', () => {
    expect(squareName(squareIndex('a8'))).toBe('a8');
    expect(squareName(squareIndex('h1'))).toBe('h1');
    expect(squareName(squareIndex('e4'))).toBe('e4');
    expect(squareIndex('e4')).toBe(36);
  });

  it('gives the twenty moves of the start of the game', () => {
    const moves = generateLegalMoves(parseFen(POSITIONS[0].fen)).map(moveToUci);
    expect(moves).toHaveLength(20);
    expect(moves).toContain('e2e4');
    expect(moves).toContain('g1f3');
    expect(moves).not.toContain('e2e5');
  });

  it('does not allow a piece to walk through another one', () => {
    // The rook on a1 is held back by its own pawn on a2.
    const state = parseFen('4k3/8/8/8/8/8/P7/R3K3 w - - 0 1');
    const moves = generateLegalMoves(state).map(moveToUci);
    expect(moves).not.toContain('a1a2');
    expect(moves).not.toContain('a1a3');
  });

  it('lets a pawn step over an empty square when it starts', () => {
    const state = parseFen('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
    const moves = generateLegalMoves(state).map(moveToUci);
    expect(moves).toContain('e2e3');
    expect(moves).toContain('e2e4');
  });

  it('does not allow a move that leaves the king in check', () => {
    // The knight on e2 is the only thing that holds the king on e1, so
    // the knight cannot move at all.
    const state = parseFen('4r3/8/8/8/8/8/4N3/4K3 w - - 0 1');
    const moves = generateLegalMoves(state).map(moveToUci);
    expect(moves.filter((move) => move.startsWith('e2'))).toEqual([]);
    expect(moves).toContain('e1d1');
    expect(moves).toContain('e1f1');
  });

  it('allows castling when the way is clear', () => {
    const state = parseFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const moves = generateLegalMoves(state).map(moveToUci);
    expect(moves).toContain('e1g1');
    expect(moves).toContain('e1c1');
  });

  it('does not allow castling through a square that is attacked', () => {
    // The bishop on a6 covers f1, so the king may not go past it.
    const state = parseFen('4k3/8/b7/8/8/8/8/R3K2R w KQ - 0 1');
    const moves = generateLegalMoves(state).map(moveToUci);
    expect(moves).not.toContain('e1g1');
    expect(moves).toContain('e1c1');
  });

  it('does not allow castling while the king is in check', () => {
    const state = parseFen('4k3/8/8/8/8/8/4r3/R3K2R w KQ - 0 1');
    const moves = generateLegalMoves(state).map(moveToUci);
    expect(moves).not.toContain('e1g1');
    expect(moves).not.toContain('e1c1');
  });

  it('puts the rook beside the king when the king castles', () => {
    const state = parseFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const after = formatFen(applyMove(state, 'e1g1'));
    expect(after.split(' ')[0]).toBe('r3k2r/8/8/8/8/8/8/R4RK1');
    expect(after.split(' ')[2]).toBe('kq');
  });

  it('takes a pawn that passes by', () => {
    // The black pawn on e5 may take the white pawn on d5 as it passes.
    const state = parseFen('8/8/8/3pP3/8/8/8/K6k w - d6 0 2');
    const moves = generateLegalMoves(state).map(moveToUci);
    expect(moves).toContain('e5d6');
  });

  it('gives a pawn four ways to become a queen', () => {
    const state = parseFen('8/4P3/8/8/8/8/8/K6k w - - 0 1');
    const moves = generateLegalMoves(state).map(moveToUci);
    expect(moves.filter((move) => move.startsWith('e7e8')).sort()).toEqual([
      'e7e8b',
      'e7e8n',
      'e7e8q',
      'e7e8r',
    ]);
  });

  it('knows when the game is over', () => {
    // The black king is caught by the queen on the back rank.
    const mate = parseFen('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1');
    expect(isCheckmate(applyMove(mate, 'a1a8'))).toBe(true);
    expect(isStalemate(applyMove(mate, 'a1a8'))).toBe(false);

    // The white king has nowhere to go and is not in check.
    const stale = parseFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(isCheckmate(stale)).toBe(false);
    expect(isStalemate(stale)).toBe(true);
  });

  it('writes a move the way a book does', () => {
    const state = parseFen('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4');
    // The bishop on c4 holds the queen on f7, so the king cannot take it
    // and the move is a mate.
    expect(sanOf(state, 'f3f7')).toBe('Qxf7#');
    expect(sanOf(state, 'c4f7')).toBe('Bxf7+');
    expect(sanOf(state, 'e1g1')).toBe('O-O');
  });

  it('finds a move that is written in a game', () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const move = findMoveBySan(state, 'Nf3');
    expect(move).not.toBeNull();
    expect(moveToUci(move)).toBe('g1f3');
    expect(findMoveBySan(state, 'Nf6')).toBeNull();
  });

  it('does not read a move that is not a move', () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(describeMove(state, 'z9z9')).toBeNull();
    expect(describeMove(state, 'e2')).toBeNull();
    expect(describeMove(state, 'e2e5')).not.toBeNull();
  });

  it('says whether the side to move is in check', () => {
    expect(isCheck(parseFen('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1'))).toBe(false);
    expect(isCheck(parseFen('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1'))).toBe(true);
  });
});
