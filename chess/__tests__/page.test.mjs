import { describe, expect, it, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The tests of the page itself.
 *
 * The page is run in a browser that is made here, with a stand-in for the
 * API of Lichess. The tests play a puzzle with it and watch what the page
 * says, because that is what the visitor reads.
 *
 * The page asks Lichess from the browser, so the stand-in answers the
 * addresses of Lichess. The site itself sends nothing but the page.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');

/** The puzzle of the tests. It is the same one the tests of the rules use. */
const FEN = '8/p7/1p4pk/1P6/P2RQP2/3P2pq/8/6K1 b - - 1 1';

/** The answer of the API of Lichess, as it comes. */
const payload = {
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
    fen: FEN,
    lastMove: 'h1g1',
    initialPly: 88,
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

  // The answer of the API of Lichess is JSON in a body of text.
  const answer = (body, ok = true, status = 200) => ({
    ok,
    status,
    text: async () => JSON.stringify(body),
  });

  if (target.includes('lichess.org/api/puzzle/next')) {
    return answer(payload);
  }
  if (target.includes('tablebase.lichess.org')) {
    // The tables do not know this position, and they say so.
    return answer({ category: 'unknown', dtz: null, moves: [] });
  }
  if (target.includes('lichess.org/api/cloud-eval')) {
    // The cloud engine does not know this position either.
    return answer({ error: 'Not found' }, false, 404);
  }
  return answer({ error: 'Not found' }, false, 404);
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
/** The square of h1, where the queen may also go, but should not. */
const H1 = 63;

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
    // The queen may go to h1, and it should not. The move is legal, and
    // it does not solve the puzzle.
    pressSquare(H1);
    pressSquare(H3);
    pressSquare(H1);
    const status = document.getElementById('status');
    await waitFor(() => status.textContent.includes('Wrong move'));
    expect(status.textContent).toContain('Wrong move');
    expect(status.className).toContain('bad');
    // The board stays where it was, so the move can be tried again.
    const queen = document.querySelector('.square[data-index="47"] .piece');
    expect(queen).not.toBeNull();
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

  it('tells the theme and the piece when a hint is asked for', async () => {
    document.getElementById('hint').click();
    const status = document.getElementById('status');
    await waitFor(() => status.textContent.length > 0);
    // The theme of the puzzle is given away.
    expect(status.textContent).toMatch(/combination is in the endgame|mate/i);
    // And the piece that has to move.
    expect(status.textContent).toMatch(/queen/);
  });

  it('shows the whole line when the visitor gives up', async () => {
    document.getElementById('give-up').click();
    const status = document.getElementById('status');
    await waitFor(() => status.textContent.includes('line of the puzzle'));
    // The line is written the way a game is written down.
    expect(status.textContent).toContain('Qh2');
    expect(status.textContent).toContain('Kf1');
    expect(status.textContent).toContain('Qf2');
  });

  it('asks Lichess for the puzzle, and not the site', async () => {
    const asked = requests.filter((request) => request.url.includes('puzzle/next'));
    expect(asked.length).toBeGreaterThan(0);
    expect(asked[0].url).toContain('https://lichess.org/api/puzzle/next');
    // The page asks nothing of the site itself.
    expect(asked[0].url).not.toContain('marinbrusic.from.hr');
  });

  it('asks the engines of Lichess for the move of the opponent', async () => {
    // The cloud engine is asked, and it does not know the position, so the
    // line of the puzzle is used.
    const asked = requests.filter((request) => request.url.includes('cloud-eval'));
    expect(asked.length).toBeGreaterThan(0);
    expect(asked[0].url).toContain('https://lichess.org/api/cloud-eval');
  });

  it('explains how a chess puzzle is solved', () => {
    const text = document.body.textContent.replace(/\s+/g, ' ');
    expect(text).toContain('How to solve a chess puzzle');
    // The guide names the tactics a visitor has to look for.
    expect(text).toMatch(/fork/i);
    expect(text).toMatch(/pin/i);
  });
});
