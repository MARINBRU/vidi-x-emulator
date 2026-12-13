import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The tests of the page when Lichess cannot be reached.
 *
 * The puzzles come from the internet, so the page needs a connection to
 * it. When there is none, the page has to say so plainly instead of
 * showing an empty board.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');

const dom = new JSDOM(html, { url: 'https://marinbrusic.from.hr/chess/' });

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;

// This is what the browser answers when there is no connection.
global.fetch = async () => {
  throw new Error('The network is not there.');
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

describe('the page when Lichess cannot be reached', () => {
  it('says that the puzzle database could not be reached', async () => {
    const cover = document.getElementById('board-cover');
    const text = document.getElementById('cover-text');
    await waitFor(() => /could not be reached/i.test(text.textContent));
    expect(text.textContent).toContain('The puzzle database of Lichess could not be reached.');
    // The visitor is told that the page needs the internet, and that the
    // board is empty because there is no puzzle.
    expect(text.textContent).toContain('The page needs a connection to the internet.');
    expect(cover.hidden).toBe(false);
    // And the visitor can try again.
    expect(document.getElementById('cover-button').hidden).toBe(false);
  });

  it('does not show a puzzle that was never given', async () => {
    // There is no piece on the board, because there is no puzzle.
    expect(document.querySelectorAll('.piece').length).toBe(0);
  });
});
