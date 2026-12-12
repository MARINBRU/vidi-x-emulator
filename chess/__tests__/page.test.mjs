import { describe, expect, it, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The tests of the page itself.
 *
 * The page is run in a browser that is made here, with a stand-in for the
 * service of the site. The tests play a puzzle with it and watch what the
 * page says, because that is what the visitor reads.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');

/** The puzzle of the tests. It is the same one the tests of the service use. */
const FEN = '8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/6K1 b - - 1 1';

/** The answers the stand-in for the service gives. */
const answers = {
  puzzle: {
    ok: true,
    id: '4LWmj',
    session: 'session-1',
    fen: FEN,
    side: 'black',
    rating: 1046,
    plays: 482,
    themes: ['short', 'endgame', 'mateIn2'],
    moves: 2,
    totalPlies: 3,
  },
  wrong: {
    ok: true,
    result: 'wrong',
    status: 'playing',
    message: 'Wrong move. The move that is wanted starts with your queen.',
    fen: FEN,
  },
  correct: {
    ok: true,
    result: 'correct',
    status: 'playing',
    message: 'Correct.',
    fen: '8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/5K2 w - - 1 1',
    lastMove: { from: 'h3', to: 'h2', san: 'Qh2' },
    bot: {
      move: 'g1f1',
      san: 'Kf1',
      source: 'puzzle-line',
      sourceLabel: 'the line Lichess found for this puzzle',
      eval: null,
    },
    movesLeft: 1,
  },
};

const requests = [];

const dom = new JSDOM(html, { url: 'https://marinbrusic.from.hr/chess/' });

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.fetch = async (url, options = {}) => {
  const target = String(url);
  requests.push({ url: target, options });

  let body = answers.puzzle;
  if (target.includes('/chess/api/move')) {
    // The first move the visitor makes is the wrong one, and the second
    // one is the move the puzzle wants.
    const sent = JSON.parse(options.body || '{}');
    const moves = requests.filter((request) => request.url.includes('/chess/api/move'));
    body = moves.length === 1 ? answers.wrong : answers.correct;
    expect(sent.move).toBeTruthy();
  }
  return {
    ok: true,
    status: 200,
    json: async () => body,
  };
};

await import('../app.js');

/** Wait until a thing is true. */
async function waitFor(check, tries = 100) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The page did not get there in time.');
}

/** Press a square of the board. */
function pressSquare(index) {
  const square = document.querySelector(`.square[data-index="${index}"]`);
  expect(square).not.toBeNull();
  square.click();
}

/** The square of h3, where the black queen of the puzzle stands. */
const H3 = 47;
/** The square of h2, where the queen may go. */
const H2 = 55;

describe('the chess page', () => {
  it('draws the board of the puzzle', async () => {
    await waitFor(() => document.querySelectorAll('.square').length === 64);
    expect(document.querySelectorAll('.square').length).toBe(64);
    // The black queen of the puzzle stands on h3.
    const queen = document.querySelector('.square[data-index="47"] .piece');
    expect(queen).not.toBeNull();
    expect(queen.textContent).toBe('♛');
  });

  it('shows the pieces that the piece that was picked up may go to', async () => {
    pressSquare(H3);
    const targets = document.querySelectorAll('.square .target');
    expect(targets.length).toBeGreaterThan(0);
  });

  it('says at once that a move which is wrong is wrong', async () => {
    pressSquare(H2);
    const status = document.getElementById('status');
    await waitFor(() => status.textContent.includes('Wrong move'));
    expect(status.textContent).toContain('Wrong move');
    expect(status.className).toContain('bad');
    // The board stays where it was, so the move can be tried again.
    expect(document.getElementById('status').textContent).toMatch(/wrong/i);
  });

  it('says that a move which is right is right, and shows the answer of the opponent', async () => {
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

  it('sends the move of the visitor to the service of the site', async () => {
    const sent = requests.filter((request) => request.url.includes('/chess/api/move'));
    expect(sent.length).toBeGreaterThan(0);
    const body = JSON.parse(sent[0].options.body);
    expect(body.session).toBe('session-1');
    expect(body.move).toMatch(/^[a-h][1-8][a-h][1-8]/);
  });

  it('explains how a chess puzzle is solved', () => {
    const text = document.body.textContent.replace(/\s+/g, ' ');
    expect(text).toContain('How to solve a chess puzzle');
    // The guide names the tactics a visitor has to look for.
    expect(text).toContain('Fork');
    expect(text).toContain('Pin');
    expect(text).toContain('Discovered attack');
    expect(text).toContain('Back rank mate');
  });

  it('says where the puzzles come from and that they are free', () => {
    const text = document.body.textContent.replace(/\s+/g, ' ');
    expect(text).toContain('Lichess');
    expect(text).toMatch(/free/i);
    expect(text).toMatch(/tablebase/i);
  });

  it('has a button for a new puzzle', () => {
    const button = document.getElementById('new-puzzle');
    expect(button).not.toBeNull();
    expect(button.textContent.trim()).toBe('New puzzle');
  });

  it('waits for outside files for nothing', () => {
    // The site is also served to a phone over a tunnel, so the page must
    // not wait for a font or a script from somewhere else.
    expect(document.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);
    expect(document.querySelectorAll('script')).toHaveLength(1);
    expect(document.querySelector('script').getAttribute('src')).toBe('app.js');
    expect(html).not.toContain('https://cdn');
  });
});
