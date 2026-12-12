import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The test of the whole page.
 *
 * The page, the service of the site and the stand-in for the API of Lichess
 * are all started here, and the page is played through the service. Nothing
 * of it is faked except the API of Lichess, because the real one cannot be
 * reached from the tests.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');

/** The puzzle that the stand-in for Lichess gives. */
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

const stub = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  response.setHeader('Content-Type', 'application/json');
  if (url.pathname === '/api/puzzle/next') {
    response.end(JSON.stringify(PUZZLE));
    return;
  }
  // The cloud engine and the tablebase do not know these positions.
  response.statusCode = 404;
  response.end(JSON.stringify({ error: 'Not found' }));
});

let service = null;
let serviceUrl = '';

const dom = new JSDOM(html, { url: 'https://marinbrusic.from.hr/chess/' });

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;

// The page asks the service of the site. Here the requests go straight to
// it, without the web server in between. The real fetch is kept aside
// first, or else the page would ask itself.
const realFetch = globalThis.fetch.bind(globalThis);
global.fetch = (url, options = {}) =>
  realFetch(String(url).replace('/chess/api', `${serviceUrl}/chess/api`), options);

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

const H3 = 47;
const H2 = 55;
const H1 = 63;
const F2 = 53;

beforeAll(async () => {
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  process.env.CHESS_LICHESS_URL = `http://127.0.0.1:${stub.address().port}`;
  process.env.CHESS_TABLEBASE_URL = `http://127.0.0.1:${stub.address().port}`;

  const { createServer } = await import('../server.mjs');
  service = createServer();
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  serviceUrl = `http://127.0.0.1:${service.address().port}`;

  await import('../app.js');
});

afterAll(async () => {
  await new Promise((resolve) => service.close(resolve));
  await new Promise((resolve) => stub.close(resolve));
});

describe('the whole chess page', () => {
  it('takes a puzzle from the database of Lichess and draws it', async () => {
    await waitFor(() => document.querySelectorAll('.square').length === 64);
    expect(document.getElementById('meta-id').textContent).toBe('4LWmj');
    expect(document.getElementById('meta-rating').textContent).toBe('1046');
    expect(document.getElementById('meta-themes').textContent).toContain('mateIn2');
    // The visitor plays the black side of this puzzle.
    expect(document.getElementById('status').textContent).toContain('Black');
  });

  it('tells the visitor that a move which is wrong is wrong', async () => {
    // The queen may also go to h1, which is allowed but does not solve the
    // puzzle.
    pressSquare(H3);
    pressSquare(H1);

    const status = document.getElementById('status');
    await waitFor(() => status.textContent.includes('Wrong move'));
    expect(status.className).toContain('bad');
    // The board stays where it was, so that the move can be tried again.
    expect(document.querySelector('.square[data-index="47"] .piece')).not.toBeNull();
  });

  it('takes the move that the puzzle wants and lets the opponent answer', async () => {
    pressSquare(H3);
    pressSquare(H2);

    const status = document.getElementById('status');
    await waitFor(() => status.textContent.includes('Correct'));
    expect(status.className).toContain('good');

    const bot = document.getElementById('bot-line');
    await waitFor(() => bot.textContent.includes('Kf1'));
    // The page says where the move of the opponent came from.
    expect(bot.textContent).toContain('Lichess');
  });

  it('finishes the puzzle when the last move is found', async () => {
    // The queen of the puzzle goes from h2 to f2, which ends the puzzle.
    pressSquare(H2);
    pressSquare(F2);

    const status = document.getElementById('status');
    await waitFor(() => status.textContent.includes('solved'));
    expect(status.className).toContain('good');
  });
});
