/**
 * The rules of chess, in the part that the puzzle page needs.
 *
 * The browser uses this module for the whole puzzle: it draws the board
 * with it, it turns the squares the visitor taps into moves, and it decides
 * whether a move is legal and whether it is the move the puzzle wants. The
 * rules are here in one place, so the board and the judgement of a move can
 * never disagree.
 *
 * A board is an array of 64 squares. The first square is a8 and the last one
 * is h1, so the squares are held in the same order a FEN prints them in.
 * A piece is one character: the capital letters are the white ones and the
 * small letters are the black ones.
 */

export const WHITE = 'w';
export const BLACK = 'b';

export const START_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** The squares a knight can reach, as file and rank steps. */
const KNIGHT_STEPS = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];

/** The squares a king can reach, as file and rank steps. */
const KING_STEPS = [
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
];

/** The directions a bishop slides in. */
const BISHOP_DIRECTIONS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/** The directions a rook slides in. */
const ROOK_DIRECTIONS = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

const FILES = 'abcdefgh';

/** The name of a square, such as "e4". */
export function squareName(index) {
  const file = index % 8;
  const rank = 8 - Math.floor(index / 8);
  return FILES[file] + rank;
}

/** The index of a square, such as 36 for "e4". */
export function squareIndex(name) {
  const file = FILES.indexOf(String(name).charAt(0));
  const rank = Number(String(name).charAt(1));
  if (file < 0 || !(rank >= 1 && rank <= 8)) {
    throw new Error(`"${name}" is not a square`);
  }
  return (8 - rank) * 8 + file;
}

/** The file of a square, counted from 0 for the a file. */
export function fileOf(index) {
  return index % 8;
}

/** The rank of a square, counted from 1 for the first rank. */
export function rankOf(index) {
  return 8 - Math.floor(index / 8);
}

/** The letter of a file, such as "e". */
export function fileName(index) {
  return FILES[fileOf(index)];
}

/** True when the piece belongs to the white side. */
export function isWhite(piece) {
  return piece >= 'A' && piece <= 'Z';
}

/** The colour a piece belongs to. */
export function colorOf(piece) {
  return isWhite(piece) ? WHITE : BLACK;
}

/** The other colour. */
export function otherColor(color) {
  return color === WHITE ? BLACK : WHITE;
}

/**
 * Read a FEN and return the position it describes.
 */
export function parseFen(fen) {
  const parts = String(fen).trim().split(/\s+/);
  if (parts.length < 4) {
    throw new Error(`"${fen}" is not a position`);
  }
  const [placement, turn, castling, enPassant, halfmove, fullmove] = parts;

  const board = new Array(64).fill(null);
  const rows = placement.split('/');
  if (rows.length !== 8) {
    throw new Error('A position has eight ranks');
  }
  rows.forEach((row, rankIndex) => {
    let file = 0;
    for (const character of row) {
      if (character >= '1' && character <= '8') {
        file += Number(character);
      } else if (/[prnbqkPRNBQK]/.test(character)) {
        if (file > 7) throw new Error('A rank is too long');
        board[rankIndex * 8 + file] = character;
        file += 1;
      } else {
        throw new Error(`"${character}" is not a piece`);
      }
    }
  });

  return {
    board,
    turn: turn === 'b' ? BLACK : WHITE,
    castling: castling === '-' ? '' : castling,
    ep: enPassant && enPassant !== '-' ? squareIndex(enPassant) : -1,
    halfmove: Number(halfmove || 0),
    fullmove: Number(fullmove || 1),
  };
}

/**
 * Write a position back as a FEN.
 */
export function formatFen(state) {
  let placement = '';
  for (let rankIndex = 0; rankIndex < 8; rankIndex += 1) {
    let empty = 0;
    for (let file = 0; file < 8; file += 1) {
      const piece = state.board[rankIndex * 8 + file];
      if (piece) {
        if (empty > 0) {
          placement += empty;
          empty = 0;
        }
        placement += piece;
      } else {
        empty += 1;
      }
    }
    if (empty > 0) placement += empty;
    if (rankIndex < 7) placement += '/';
  }
  const enPassant = state.ep >= 0 ? squareName(state.ep) : '-';
  return [
    placement,
    state.turn,
    state.castling || '-',
    enPassant,
    state.halfmove,
    state.fullmove,
  ].join(' ');
}

/** A copy of a position that can be changed without touching the original. */
export function cloneState(state) {
  return {
    board: state.board.slice(),
    turn: state.turn,
    castling: state.castling,
    ep: state.ep,
    halfmove: state.halfmove,
    fullmove: state.fullmove,
  };
}

/** The square the king of the given colour stands on. */
export function kingSquare(state, color) {
  const king = color === WHITE ? 'K' : 'k';
  return state.board.indexOf(king);
}

/**
 * True when the square is attacked by the given colour.
 */
export function isAttacked(state, target, byColor) {
  const targetFile = fileOf(target);
  const targetRank = rankOf(target);

  // A pawn attacks the square diagonally in front of it.
  const pawn = byColor === WHITE ? 'P' : 'p';
  const pawnRank = byColor === WHITE ? targetRank - 1 : targetRank + 1;
  if (pawnRank >= 1 && pawnRank <= 8) {
    for (const step of [-1, 1]) {
      const file = targetFile + step;
      if (file < 0 || file > 7) continue;
      if (state.board[(8 - pawnRank) * 8 + file] === pawn) return true;
    }
  }

  // A knight jumps.
  const knight = byColor === WHITE ? 'N' : 'n';
  for (const [fileStep, rankStep] of KNIGHT_STEPS) {
    const file = targetFile + fileStep;
    const rank = targetRank + rankStep;
    if (file < 0 || file > 7 || rank < 1 || rank > 8) continue;
    if (state.board[(8 - rank) * 8 + file] === knight) return true;
  }

  // The king reaches the squares next to it.
  const king = byColor === WHITE ? 'K' : 'k';
  for (const [fileStep, rankStep] of KING_STEPS) {
    const file = targetFile + fileStep;
    const rank = targetRank + rankStep;
    if (file < 0 || file > 7 || rank < 1 || rank > 8) continue;
    if (state.board[(8 - rank) * 8 + file] === king) return true;
  }

  // A bishop and a queen slide on the diagonals.
  const sliders = byColor === WHITE ? ['B', 'Q'] : ['b', 'q'];
  for (const [fileStep, rankStep] of BISHOP_DIRECTIONS) {
    let file = targetFile + fileStep;
    let rank = targetRank + rankStep;
    while (file >= 0 && file <= 7 && rank >= 1 && rank <= 8) {
      const piece = state.board[(8 - rank) * 8 + file];
      if (piece) {
        if (sliders.includes(piece)) return true;
        break;
      }
      file += fileStep;
      rank += rankStep;
    }
  }

  // A rook and a queen slide on the files and ranks.
  const lineSliders = byColor === WHITE ? ['R', 'Q'] : ['r', 'q'];
  for (const [fileStep, rankStep] of ROOK_DIRECTIONS) {
    let file = targetFile + fileStep;
    let rank = targetRank + rankStep;
    while (file >= 0 && file <= 7 && rank >= 1 && rank <= 8) {
      const piece = state.board[(8 - rank) * 8 + file];
      if (piece) {
        if (lineSliders.includes(piece)) return true;
        break;
      }
      file += fileStep;
      rank += rankStep;
    }
  }

  return false;
}

/** True when the side to move is in check. */
export function isCheck(state) {
  const king = kingSquare(state, state.turn);
  if (king < 0) return false;
  return isAttacked(state, king, otherColor(state.turn));
}

/**
 * Every move that respects the movement of the pieces, before the check of
 * the king is applied.
 */
function pieceMoves(state, from) {
  const piece = state.board[from];
  const type = piece.toUpperCase();
  const white = isWhite(piece);
  const file = fileOf(from);
  const rank = rankOf(from);
  const moves = [];

  const add = (to, extra = {}) => {
    const target = state.board[to];
    if (target && colorOf(target) === (white ? WHITE : BLACK)) return;
    moves.push({
      from,
      to,
      piece,
      color: white ? WHITE : BLACK,
      capture: Boolean(target),
      ...extra,
    });
  };

  if (type === 'P') {
    const step = white ? 1 : -1;
    const startRank = white ? 2 : 7;
    const lastRank = white ? 8 : 1;

    const oneRank = rank + step;
    if (oneRank >= 1 && oneRank <= 8) {
      const one = (8 - oneRank) * 8 + file;
      if (!state.board[one]) {
        if (oneRank === lastRank) {
          for (const promotion of ['q', 'r', 'b', 'n']) {
            moves.push({
              from,
              to: one,
              piece,
              color: white ? WHITE : BLACK,
              capture: false,
              promotion,
            });
          }
        } else {
          add(one);
          const twoRank = rank + step * 2;
          if (rank === startRank) {
            const two = (8 - twoRank) * 8 + file;
            if (!state.board[two]) add(two, { doublePawn: true });
          }
        }
      }
    }

    for (const fileStep of [-1, 1]) {
      const targetFile = file + fileStep;
      if (targetFile < 0 || targetFile > 7) continue;
      const targetRank = rank + step;
      if (targetRank < 1 || targetRank > 8) continue;
      const to = (8 - targetRank) * 8 + targetFile;
      const target = state.board[to];
      if (target && colorOf(target) !== (white ? WHITE : BLACK)) {
        if (targetRank === lastRank) {
          for (const promotion of ['q', 'r', 'b', 'n']) {
            moves.push({
              from,
              to,
              piece,
              color: white ? WHITE : BLACK,
              capture: true,
              promotion,
            });
          }
        } else {
          add(to);
        }
      } else if (!target && to === state.ep) {
        moves.push({
          from,
          to,
          piece,
          color: white ? WHITE : BLACK,
          capture: true,
          enPassant: true,
        });
      }
    }
  } else if (type === 'N') {
    for (const [fileStep, rankStep] of KNIGHT_STEPS) {
      const targetFile = file + fileStep;
      const targetRank = rank + rankStep;
      if (targetFile < 0 || targetFile > 7 || targetRank < 1 || targetRank > 8) continue;
      add((8 - targetRank) * 8 + targetFile);
    }
  } else if (type === 'B' || type === 'R' || type === 'Q') {
    const directions =
      type === 'B'
        ? BISHOP_DIRECTIONS
        : type === 'R'
          ? ROOK_DIRECTIONS
          : [...BISHOP_DIRECTIONS, ...ROOK_DIRECTIONS];
    for (const [fileStep, rankStep] of directions) {
      let targetFile = file + fileStep;
      let targetRank = rank + rankStep;
      while (targetFile >= 0 && targetFile <= 7 && targetRank >= 1 && targetRank <= 8) {
        const to = (8 - targetRank) * 8 + targetFile;
        if (!state.board[to]) {
          add(to);
        } else {
          add(to);
          break;
        }
        targetFile += fileStep;
        targetRank += rankStep;
      }
    }
  } else if (type === 'K') {
    for (const [fileStep, rankStep] of KING_STEPS) {
      const targetFile = file + fileStep;
      const targetRank = rank + rankStep;
      if (targetFile < 0 || targetFile > 7 || targetRank < 1 || targetRank > 8) continue;
      add((8 - targetRank) * 8 + targetFile);
    }
  }

  return moves;
}

/** The castling moves the position still allows. */
function castlingMoves(state) {
  const moves = [];
  const white = state.turn === WHITE;
  const rank = white ? 1 : 8;
  const backRank = (8 - rank) * 8;
  const king = white ? 'K' : 'k';
  const rook = white ? 'R' : 'r';

  if (state.board[backRank + 4] !== king) return moves;

  const enemy = otherColor(state.turn);
  if (isAttacked(state, backRank + 4, enemy)) return moves;

  const kingSideRight = white ? 'K' : 'k';
  if (
    state.castling.includes(kingSideRight) &&
    state.board[backRank + 7] === rook &&
    !state.board[backRank + 5] &&
    !state.board[backRank + 6] &&
    !isAttacked(state, backRank + 5, enemy) &&
    !isAttacked(state, backRank + 6, enemy)
  ) {
    moves.push({
      from: backRank + 4,
      to: backRank + 6,
      piece: king,
      color: state.turn,
      capture: false,
      isCastling: true,
      kingside: true,
    });
  }

  const queenSideRight = white ? 'Q' : 'q';
  if (
    state.castling.includes(queenSideRight) &&
    state.board[backRank] === rook &&
    !state.board[backRank + 1] &&
    !state.board[backRank + 2] &&
    !state.board[backRank + 3] &&
    !isAttacked(state, backRank + 3, enemy) &&
    !isAttacked(state, backRank + 2, enemy)
  ) {
    moves.push({
      from: backRank + 4,
      to: backRank + 2,
      piece: king,
      color: state.turn,
      capture: false,
      isCastling: true,
      kingside: false,
    });
  }

  return moves;
}

/**
 * Every legal move of the position.
 *
 * A move is an object that says where the piece goes, and it carries the
 * move in UCI form, which is how the Lichess API writes moves.
 */
export function generateLegalMoves(state) {
  const moves = [];
  for (let from = 0; from < 64; from += 1) {
    const piece = state.board[from];
    if (!piece || colorOf(piece) !== state.turn) continue;
    for (const move of pieceMoves(state, from)) {
      const next = applyMove(state, move, { keepRights: true });
      const king = kingSquare(next, state.turn);
      if (king < 0 || !isAttacked(next, king, otherColor(state.turn))) {
        moves.push(move);
      }
    }
  }
  moves.push(...castlingMoves(state));
  return moves;
}

/**
 * Play a move and return the position that follows it.
 *
 * The move can be given as an object from the move list or in UCI form,
 * such as "e2e4" or "e7e8q".
 */
export function applyMove(state, move, options = {}) {
  const described =
    typeof move === 'string' ? describeMove(state, move) : move;
  if (!described) {
    throw new Error(`"${move}" is not a move`);
  }

  const next = cloneState(state);
  const { from, to, promotion, isCastling, kingside, enPassant } = described;
  const piece = next.board[from];
  const captured = next.board[to];

  next.board[from] = null;

  if (enPassant) {
    const captureRank = isWhite(piece) ? rankOf(to) - 1 : rankOf(to) + 1;
    next.board[(8 - captureRank) * 8 + fileOf(to)] = null;
  }

  next.board[to] = promotion ? (isWhite(piece) ? promotion.toUpperCase() : promotion) : piece;

  if (isCastling) {
    // The rook stands next to the king and jumps over it. The back rank of
    // the white pieces starts at square 56 and the one of the black pieces
    // at square 0, because the squares are counted from a8 downwards.
    const backRank = isWhite(piece) ? 56 : 0;
    if (kingside) {
      next.board[backRank + 7] = null;
      next.board[backRank + 5] = isWhite(piece) ? 'R' : 'r';
    } else {
      next.board[backRank] = null;
      next.board[backRank + 3] = isWhite(piece) ? 'R' : 'r';
    }
  }

  if (!options.keepRights) {
    next.castling = updatedCastling(state.castling, from, to, piece, captured);
  }

  next.ep = -1;
  if (piece.toUpperCase() === 'P' && Math.abs(rankOf(from) - rankOf(to)) === 2) {
    const middleRank = (rankOf(from) + rankOf(to)) / 2;
    next.ep = (8 - middleRank) * 8 + fileOf(from);
  }

  if (piece.toUpperCase() === 'P' || captured || enPassant) {
    next.halfmove = 0;
  } else {
    next.halfmove = state.halfmove + 1;
  }

  if (state.turn === BLACK) next.fullmove = state.fullmove + 1;
  next.turn = otherColor(state.turn);

  return next;
}

/** The castling rights that are left after a move. */
function updatedCastling(castling, from, to, piece, captured) {
  let rights = castling;
  const type = piece.toUpperCase();
  if (type === 'K') {
    // A king that moves gives up both of its own rights. The white king
    // and the black king have their own letters, so the right ones are the
    // ones that are taken away.
    rights = rights.replace(isWhite(piece) ? /[KQ]/g : /[kq]/g, '');
  }
  if (from === 63 || to === 63) rights = rights.replace(/K/g, '');
  if (from === 56 || to === 56) rights = rights.replace(/Q/g, '');
  if (from === 7 || to === 7) rights = rights.replace(/k/g, '');
  if (from === 0 || to === 0) rights = rights.replace(/q/g, '');
  if (captured) {
    if (to === 63) rights = rights.replace(/K/g, '');
    if (to === 56) rights = rights.replace(/Q/g, '');
    if (to === 7) rights = rights.replace(/k/g, '');
    if (to === 0) rights = rights.replace(/q/g, '');
  }
  return rights;
}

/** Turn a UCI move such as "e2e4" into a move object. */
export function describeMove(state, uci) {
  const text = String(uci).trim();
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(text)) return null;
  const from = squareIndex(text.slice(0, 2));
  const to = squareIndex(text.slice(2, 4));
  const piece = state.board[from];
  if (!piece) return null;
  const promotion = text.length > 4 ? text[4] : undefined;
  const move = {
    from,
    to,
    piece,
    color: colorOf(piece),
    capture: Boolean(state.board[to]),
    promotion,
  };
  if (promotion) move.capture = move.capture;
  if (state.ep === to && piece.toUpperCase() === 'P' && !state.board[to]) {
    move.enPassant = true;
  }
  if (piece.toUpperCase() === 'K' && Math.abs(fileOf(from) - fileOf(to)) === 2) {
    move.isCastling = true;
    move.kingside = fileOf(to) > fileOf(from);
  }
  return move;
}

/** The move in UCI form, such as "e2e4". */
export function moveToUci(move) {
  return (
    squareName(move.from) +
    squareName(move.to) +
    (move.promotion ? move.promotion : '')
  );
}

/**
 * The move in the notation that is written in a puzzle book, such as "Nf3".
 */
export function moveToSan(state, move, legalMoves = null) {
  const moves = legalMoves || generateLegalMoves(state);
  // The other pieces of the same kind that could go to the same square. The
  // move itself is left out by its square, because the move that is being
  // written down is not always the very same object as the one in the list.
  const sameTarget = moves.filter(
    (other) =>
      other.from !== move.from &&
      other.to === move.to &&
      other.piece === move.piece &&
      !other.isCastling
  );

  let text;
  if (move.isCastling) {
    text = move.kingside ? 'O-O' : 'O-O-O';
  } else if (move.piece.toUpperCase() === 'P') {
    text = move.capture ? `${fileName(move.from)}x${squareName(move.to)}` : squareName(move.to);
    if (move.promotion) text += `=${move.promotion.toUpperCase()}`;
  } else {
    let hint = '';
    if (sameTarget.length > 0) {
      const sameFile = sameTarget.some((other) => fileOf(other.from) === fileOf(move.from));
      const sameRank = sameTarget.some((other) => rankOf(other.from) === rankOf(move.from));
      if (!sameFile) {
        hint = fileName(move.from);
      } else if (!sameRank) {
        hint = String(rankOf(move.from));
      } else {
        hint = squareName(move.from);
      }
    }
    text =
      move.piece.toUpperCase() +
      hint +
      (move.capture ? 'x' : '') +
      squareName(move.to);
  }

  const next = applyMove(state, move);
  if (isCheck(next)) {
    const opponentMoves = generateLegalMoves(next);
    text += opponentMoves.length === 0 ? '#' : '+';
  }

  return text;
}

/** The SAN of a move given in UCI form. */
export function sanOf(state, uci) {
  const move = describeMove(state, uci);
  if (!move) return null;
  return moveToSan(state, move);
}

/**
 * The move that is written in a game in the notation of a book.
 *
 * The marks that people add to a move, such as "!" or "?", are ignored, and
 * so are the signs that show a check, because they are added here as well.
 */
export function sanCore(text) {
  return String(text).replace(/[+#]/g, '').replace(/[!?]/g, '').trim();
}

/**
 * Find the move that a piece of notation stands for.
 */
export function findMoveBySan(state, san) {
  const wanted = sanCore(san);
  if (!wanted) return null;
  const moves = generateLegalMoves(state);
  for (const move of moves) {
    if (sanCore(moveToSan(state, move, moves)) === wanted) return move;
  }
  return null;
}

/** True when the side to move cannot move and is in check. */
export function isCheckmate(state) {
  return isCheck(state) && generateLegalMoves(state).length === 0;
}

/** True when the side to move cannot move and is not in check. */
export function isStalemate(state) {
  return !isCheck(state) && generateLegalMoves(state).length === 0;
}

/** True when neither side has enough material to mate. */
export function isInsufficientMaterial(state) {
  const pieces = state.board.filter(Boolean);
  const minors = pieces.filter((piece) => 'bnBN'.includes(piece));
  if (pieces.length === 1) return true;
  if (pieces.length === 2 && minors.length === 2) return true;
  return false;
}

/** The number of pieces on the board. */
export function pieceCount(state) {
  return state.board.filter(Boolean).length;
}
