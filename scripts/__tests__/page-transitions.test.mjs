import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The tests of the home page, and of the change from one page to the next.
 *
 * The home page is a plain menu: the name of the site and the five tools,
 * drawn the same way on every screen, in the colours of the browser
 * itself, with nothing moving of its own accord.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

const home = read('site', 'home.html');
const homeDoc = new JSDOM(home).window.document;
const homeStyles = home.slice(home.indexOf('<style>'), home.indexOf('</style>'));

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

describe('the menu of the home page', () => {
  it('has one row for every tool', () => {
    const rows = [...homeDoc.querySelectorAll('.tools a')];
    expect(rows).toHaveLength(TOOLS.length);
    rows.forEach((row, index) => {
      expect(row.textContent.trim()).toBe(TOOLS[index].name);
      expect(row.getAttribute('href')).toBe(TOOLS[index].href);
    });
  });

  it('carries the name of the site in its one heading', () => {
    const heading = homeDoc.querySelector('h1');
    expect(heading).toBeTruthy();
    expect(heading.textContent.trim()).toBe('marinbrusic.from.hr');
    // The name of the site comes before the names of the tools, so that a
    // reader of the page meets it first.
    const following = homeDoc.defaultView.Node.DOCUMENT_POSITION_FOLLOWING;
    expect(
      heading.compareDocumentPosition(homeDoc.querySelector('.tools')) & following
    ).toBeTruthy();
  });

  it('is drawn the same way on every screen', () => {
    // There is no width in the page at all: a phone and a computer are
    // given the same menu, and only the size of it is left to the screen.
    expect(home).not.toMatch(/@media/);
    // The rows are one under the other, wherever the page is opened.
    expect(homeStyles).toMatch(/\.tools a \{[\s\S]*?display: block;/);
    // Nothing is taken out of the flow and put somewhere on the screen.
    expect(homeStyles).not.toContain('position: absolute');
    expect(homeStyles).not.toContain('position: fixed');
    // And the menu is not drawn a second time for a wider screen.
    expect(homeStyles).not.toContain('is-expanded');
    expect(homeStyles).not.toContain('has-expanded-item');
  });

  it('has no colour of its own', () => {
    // The menu is drawn in the colours of the browser itself, and in
    // nothing else.
    expect(homeStyles).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(homeStyles).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch)\(/i);
    expect(homeStyles).not.toMatch(/gradient/i);
    expect(homeStyles).not.toMatch(/background-image/);
    // The only colour the page names is the one it takes from the
    // browser.
    for (const match of homeStyles.matchAll(/color:\s*([^;]+);/g)) {
      expect(match[1].trim()).toBe('inherit');
    }
    // And nothing asks the browser for a colour of its own either.
    expect(home).not.toContain('theme-color');
    expect(home).not.toMatch(/bgcolor=/i);
  });

  it('has no effect of its own', () => {
    // Nothing on the page moves, fades, grows, glows or changes when the
    // pointer comes near it.
    expect(homeStyles).not.toMatch(/animation/i);
    expect(homeStyles).not.toMatch(/transition/i);
    expect(homeStyles).not.toMatch(/@keyframes/i);
    expect(homeStyles).not.toMatch(/transform/i);
    expect(homeStyles).not.toMatch(/filter/i);
    expect(homeStyles).not.toMatch(/box-shadow/i);
    expect(homeStyles).not.toMatch(/view-transition/i);
    expect(home).not.toMatch(/prefers-reduced-motion/);
  });

  it('carries no script of its own', () => {
    // The menu is a menu, and the links are ordinary links, so the page
    // works when no script runs at all.
    expect(homeDoc.querySelectorAll('script')).toHaveLength(0);
    for (const link of homeDoc.querySelectorAll('.tools a')) {
      expect(link.getAttribute('href')).toBeTruthy();
    }
  });

  it('still carries its own styles and no outside ones', () => {
    // The front door of the site has to stand on its own.
    expect(homeDoc.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(0);
    expect(homeDoc.querySelectorAll('script[src]')).toHaveLength(0);
    expect(homeDoc.querySelectorAll('style')).toHaveLength(1);
  });

  it('asks for nothing that a browser may not know', () => {
    // Container queries, :has() and the units of a container are newer
    // than the page needs to be, and a browser that does not know them
    // draws the page wrong. Nothing of the sort is used here.
    expect(home).not.toContain('cqw');
    expect(home).not.toContain('container-type');
    expect(home).not.toContain(':has(');
    expect(home).not.toContain('aspect-ratio');
  });
});

describe('the change from one page to the next', () => {
  it('is not asked of the browser by the home page', () => {
    // The menu does not take part in it. The page that is opened arrives
    // in one piece, as it is.
    expect(home).not.toContain('@view-transition');
    expect(home).not.toContain('view-transition-name');
  });

  it('is asked of the browser on the pages of the tools', () => {
    // The pages of the tools still ask for it, so that they can change
    // into one another.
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
    // Every page of a tool still has a name of its own, so that the one
    // can grow into the other.
    for (const tool of TOOLS) {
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
