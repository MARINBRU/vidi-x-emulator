import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The tests of the page when the service of the site is not answering.
 *
 * The service of the site is what holds the solution of the puzzle, so the
 * page cannot work without it. When the web server cannot reach it, it
 * answers with an error page of its own, and the page has to say so
 * plainly instead of showing an empty board.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');

const dom = new JSDOM(html, { url: 'https://marinbrusic.from.hr/chess/' });

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;

// This is what the web server answers when the service is not running.
global.fetch = async () => ({
  ok: false,
  status: 502,
  json: async () => {
    throw new SyntaxError('Unexpected token < in JSON at position 0');
  },
});

await import('../app.js');

/** Wait until a thing is true. */
async function waitFor(check, tries = 100) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The page did not get there in time.');
}

describe('the page when the puzzle service is not running', () => {
  it('says that the service is not running on the server', async () => {
    const cover = document.getElementById('board-cover');
    const text = document.getElementById('cover-text');
    await waitFor(() => /not running/i.test(text.textContent));
    expect(text.textContent).toContain('The puzzle service is not running on the server.');
    // The cover is shown, so the visitor knows that the board is empty
    // because there is no puzzle, and not because the page is broken.
    expect(cover.hidden).toBe(false);
    // And the visitor can try again.
    expect(document.getElementById('cover-button').hidden).toBe(false);
  });

  it('does not show a puzzle that was never given', async () => {
    // There is no piece on the board, because there is no puzzle.
    expect(document.querySelectorAll('.piece').length).toBe(0);
  });
});
