import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The test of the promotion of a pawn.
 *
 * A pawn that reaches the last rank may become any of four pieces, and
 * the visitor is asked which one it is to be. The page has to play the
 * piece that was chosen, and not another one.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');

/** The puzzle: a white pawn on e7 that may become a queen on e8. */
const PUZZLE = {
  game: {
    id: 'promo0001',
    perf: { key: 'blitz', name: 'Blitz' },
    players: [
      { name: 'Someone', id: 'someone', color: 'white', rating: 1800 },
      { name: 'Another', id: 'another', color: 'black', rating: 1800 },
    ],
  },
  puzzle: {
    id: 'promo00',
    rating: 900,
    plays: 12,
    solution: ['e7e8q'],
    themes: ['promotion'],
    fen: '8/4P3/8/8/8/8/8/4K3 w - - 0 1',
    lastMove: 'e2e4',
    initialPly: 1,
  },
};

/** The same puzzle, but this time the pawn is to become a knight. */
const UNDER_PUZZLE = {
  ...PUZZLE,
  puzzle: {
    ...PUZZLE.puzzle,
    id: 'promo01',
    solution: ['e7e8n'],
    themes: ['underPromotion'],
  },
};

/** A puzzle for the black side, with a black pawn that is to be promoted. */
const BLACK_PUZZLE = {
  ...PUZZLE,
  puzzle: {
    ...PUZZLE.puzzle,
    id: 'promo02',
    solution: ['e2e1q'],
    themes: ['promotion'],
    fen: '8/8/8/8/8/8/4p3/7K b - - 0 1',
  },
};

const stub = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  response.setHeader('Content-Type', 'application/json');
  if (url.pathname === '/api/puzzle/next') {
    // The theme that is asked for decides what the puzzle is.
    const angle = url.searchParams.get('angle');
    const puzzle =
      angle === 'underPromotion'
        ? UNDER_PUZZLE
        : angle === 'castling'
          ? BLACK_PUZZLE
          : PUZZLE;
    response.end(JSON.stringify(puzzle));
    return;
  }
  response.statusCode = 404;
  response.end(JSON.stringify({ error: 'Not found' }));
});

const dom = new JSDOM(html, { url: 'https://marinbrusic.from.hr/chess/' });

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;

const realFetch = globalThis.fetch.bind(globalThis);
global.fetch = (url, options = {}) =>
  realFetch(
    String(url)
      .replace('https://lichess.org', `http://127.0.0.1:${stub.address().port}`)
      .replace('https://tablebase.lichess.org', `http://127.0.0.1:${stub.address().port}`),
    options
  );

async function waitFor(check, tries = 200) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The page did not get there in time.');
}

function pressSquare(index) {
  const square = document.querySelector(`.square[data-index="${index}"]`);
  expect(square).not.toBeNull();
  square.click();
}

function pieceOn(index) {
  const piece = document.querySelector(`.square[data-index="${index}"] .piece`);
  return piece ? piece.textContent : '';
}

const E8 = 4;
const E7 = 12;
const E1 = 60;

/** The buttons of the box that asks what a pawn is to become. */
function promotionButtons() {
  return Array.from(document.querySelectorAll('.promotion button'));
}

beforeAll(async () => {
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  await import('../app.js');
});

afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

describe('the promotion of a pawn', () => {
  it('asks the visitor what the pawn is to become', async () => {
    await waitFor(() => document.querySelectorAll('.square').length === 64);
    expect(document.getElementById('meta-themes').textContent).toContain('promotion');

    // The pawn is picked up and the square it may go to is pressed.
    pressSquare(E7);
    pressSquare(E8);

    await waitFor(() => promotionButtons().length > 0);
    // There are four pieces to choose from, and each of them is named.
    expect(promotionButtons()).toHaveLength(4);
    expect(promotionButtons().map((button) => button.getAttribute('aria-label'))).toEqual([
      'a queen',
      'a rook',
      'a bishop',
      'a knight',
    ]);
    // The board has not moved yet.
    expect(pieceOn(E8)).toBe('');
    expect(pieceOn(E7)).toBe('♙');
  });

  it('plays the piece that was chosen', async () => {
    // The queen is chosen.
    const queen = promotionButtons().find(
      (button) => button.getAttribute('aria-label') === 'a queen'
    );
    queen.click();

    await waitFor(() => pieceOn(E8) !== '');
    // The pawn became the queen that was chosen, and not another piece.
    expect(pieceOn(E8)).toBe('♕');
    expect(pieceOn(E7)).toBe('');
    // And the move was not turned down.
    expect(document.getElementById('status').textContent).not.toContain('Wrong move');
    expect(document.getElementById('status').textContent).toContain('solved');
    // The box is gone, or it would still be asking.
    expect(promotionButtons()).toHaveLength(0);
  });

  it('shows the board from the side of the visitor', async () => {
    // A puzzle for the black side.
    const theme = document.getElementById('theme');
    theme.value = 'castling';
    theme.dispatchEvent(new window.Event('change', { bubbles: true }));
    await waitFor(() => document.getElementById('meta-id').textContent === 'promo02');

    // The board is shown the way black sees it: the h-file on the left
    // and the eighth rank at the top, and not the board upside down.
    const squares = Array.from(document.querySelectorAll('.square'));
    expect(squares[0].dataset.index).toBe('7');
    expect(squares[63].dataset.index).toBe('56');
    // The black pawn is on e2, which is the row above the last one.
    expect(pieceOn(52)).toBe('♟');
  });

  it('lets a black pawn be promoted as well', async () => {
    // The black pawn on e2 is picked up and e1 is pressed.
    pressSquare(52);
    pressSquare(60);
    await waitFor(() => promotionButtons().length > 0);

    // The pieces are shown in black, for a black pawn.
    expect(promotionButtons().map((button) => button.textContent)).toEqual([
      '♛',
      '♜',
      '♝',
      '♞',
    ]);

    const queen = promotionButtons().find(
      (button) => button.getAttribute('aria-label') === 'a queen'
    );
    queen.click();

    await waitFor(() => pieceOn(60) !== '');
    expect(pieceOn(60)).toBe('♛');
    expect(document.getElementById('status').textContent).not.toContain('Wrong move');
  });

  it('lets the pawn become something smaller on purpose', async () => {
    // Another puzzle, in which the pawn is to become a knight.
    const theme = document.getElementById('theme');
    theme.value = 'underPromotion';
    theme.dispatchEvent(new window.Event('change', { bubbles: true }));
    await waitFor(() => document.getElementById('meta-id').textContent === 'promo01');

    pressSquare(E7);
    pressSquare(E8);
    await waitFor(() => promotionButtons().length > 0);

    const knight = promotionButtons().find(
      (button) => button.getAttribute('aria-label') === 'a knight'
    );
    knight.click();

    await waitFor(() => pieceOn(E8) !== '');
    // The pawn became the knight that was chosen, and not a queen.
    expect(pieceOn(E8)).toBe('♘');
    expect(document.getElementById('status').textContent).not.toContain('Wrong move');
  });
});
