import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The tests of the dial of the home page, and of the change from one page
 * to the next.
 *
 * The home page is a dial with the five tools engraved around it. The dial
 * turns to the name under the pointer, and the name that is chosen grows
 * into the heading of the page it opens.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

const home = read('site', 'home.html');
const homeDoc = new JSDOM(home).window.document;

/** The five tools, the name each one carries, and the page that answers to it. */
const TOOLS = [
  {
    name: 'VIDI X Emulator',
    href: '/vidix-emulator/',
    view: 'tool-vidix-emulator',
    files: ['src/index.css'],
    // The emulator is built by the tool chain, so the name is given by a
    // class and the class is used by the heading.
    uses: [['src/components/HomeScreen.tsx', 'view-transition-title']],
  },
  { name: 'LocalShare', href: '/localshare/', view: 'tool-localshare', files: ['localshare/index.html'] },
  { name: 'TextShare', href: '/textshare/', view: 'tool-textshare', files: ['textshare/style.css'] },
  { name: 'HTML Studio', href: '/htmlstudio/', view: 'tool-htmlstudio', files: ['htmlstudio/style.css'] },
  { name: 'Chess', href: '/chess/', view: 'tool-chess', files: ['chess/style.css'] },
];

/** The angle of every name on the dial, as the page gives it. */
function anglesOfTheNames() {
  const links = [...homeDoc.querySelectorAll('.ring a')];
  return links.map((link) => {
    const style = link.getAttribute('style') || '';
    const match = style.match(/--p:\s*(-?[\d.]+)deg/);
    return match ? Number(match[1]) : null;
  });
}

/** The turn of the dial for every name, as the rules of the page give it. */
function turnsOfTheDial() {
  const turns = new Map();
  const rule = /\.dial:has\(\.ring a:nth-child\((\d)\):hover\)[^{]*\{\s*--ring:\s*(-?[\d.]+)deg;\s*\}/g;
  let match;
  while ((match = rule.exec(home)) !== null) {
    turns.set(Number(match[1]), Number(match[2]));
  }
  return turns;
}

describe('the dial of the home page', () => {
  it('has the five names on it, evenly around the circle', () => {
    const angles = anglesOfTheNames();
    expect(angles).toHaveLength(TOOLS.length);
    // Every name is 72 degrees from the one before it, so that the five of
    // them make a full turn.
    for (let index = 0; index < angles.length; index += 1) {
      expect(angles[index]).toBe(index * 72);
    }
  });

  it('turns to the name under the pointer', () => {
    const angles = anglesOfTheNames();
    const turns = turnsOfTheDial();
    expect(turns.size).toBe(TOOLS.length);

    for (let index = 0; index < angles.length; index += 1) {
      const turn = turns.get(index + 1);
      expect(turn, 'the name ' + index + ' has no turn of its own').toBeTruthy();
      // The name is put at its own angle and the dial turns by the rest of
      // it, so that the name ends up at the top, under the lamp.
      const fromTheTop = angles[index] - 90 + turn;
      expect(((fromTheTop % 360) + 360) % 360).toBe(0);
    }
  });

  it('keeps the lettering the right way up while it turns', () => {
    // Every name turns back by as much as the dial turned, so that no
    // letter ever stands on its side.
    expect(home).toContain('rotate(calc(-1 * (var(--ring) + var(--p) - 90deg)))');
  });

  it('carries the name of the site on the cap in the middle', () => {
    const hub = homeDoc.querySelector('.hub');
    expect(hub).toBeTruthy();
    expect(hub.querySelector('h1').textContent.trim()).toBe('marinbrusic.from.hr');
    // The name of the site comes before the names of the tools, so that a
    // reader of the page meets it first.
    const heading = homeDoc.querySelector('h1');
    const following = homeDoc.defaultView.Node.DOCUMENT_POSITION_FOLLOWING;
    expect(heading.compareDocumentPosition(homeDoc.querySelector('.ring')) & following).toBeTruthy();
  });

  it('moves only when the visitor wants it to', () => {
    // A visitor who asked for less movement gets none of it.
    expect(home).toContain('@media (prefers-reduced-motion: reduce)');
    expect(home).toContain('@media (prefers-reduced-motion: no-preference)');
  });

  it('stands on a narrow screen as well', () => {
    // The dial needs room, so on a narrow screen it becomes a column.
    expect(home).toContain('@media (max-width: 720px)');
  });
});

describe('the change from one page to the next', () => {
  it('is asked of the browser on the home page', () => {
    // The rule tells the browser that a change of page is a movement and
    // not a cut.
    expect(home).toContain('@view-transition { navigation: auto; }');
  });

  it('is asked of the browser on every page', () => {
    // Both sides of the change have to ask for it, or nothing happens.
    const pages = [
      'textshare/style.css',
      'htmlstudio/style.css',
      'chess/style.css',
      'login/style.css',
      'localshare/index.html',
      'src/index.css',
    ];
    for (const file of pages) {
      expect(read(...file.split('/')), file + ' asks for no change of page').toContain(
        '@view-transition { navigation: auto; }'
      );
    }
  });

  it('carries the name that is chosen into the page it opens', () => {
    // Every name of the dial has a name of its own, and the page it opens
    // has an element with that name, so that the one grows into the other.
    const names = [...home.matchAll(/view-transition-name:\s*(tool-[a-z-]+);/g)].map(
      (match) => match[1]
    );
    for (const tool of TOOLS) {
      expect(names, tool.name + ' has no name of its own').toContain(tool.view);
      for (const file of tool.files) {
        const text = read(...file.split('/'));
        expect(text, file + ' does not answer to the name of ' + tool.name).toContain(tool.view);
      }
      for (const [file, marker] of tool.uses || []) {
        const text = read(...file.split('/'));
        expect(text, file + ' does not use the name of ' + tool.name).toContain(marker);
      }
    }
  });

  it('gives every name a name of its own', () => {
    // Two names with the same name would confuse the browser, and the
    // whole change would come apart.
    const names = [...home.matchAll(/view-transition-name:\s*(tool-[a-z-]+);/g)].map(
      (match) => match[1]
    );
    expect(new Set(names).size).toBe(names.length);
  });

  it('arrives softly in a browser that does not know the change', () => {
    // Not every browser has the view transitions, and the page still has to
    // arrive in one piece there.
    for (const file of ['textshare/style.css', 'chess/style.css', 'src/index.css']) {
      const text = read(...file.split('/'));
      expect(text, file + ' has no way in for the older browsers').toContain(
        '@supports not (view-transition-name: none)'
      );
    }
  });
});
