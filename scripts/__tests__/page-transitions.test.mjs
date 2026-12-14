import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The tests of the home page, and of the change from one page to the next.
 *
 * The home page is a panel of five plates. It is drawn the same way on
 * every screen, because a page that is drawn differently from one device
 * to the next is a page that is broken on one of them.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

const home = read('site', 'home.html');
const homeDoc = new JSDOM(home).window.document;

/**
 * Opens the home page for real, in a window that pretends to be of a
 * given kind, and waits until the page is ready.
 */
async function openPage({ wide, still = false }) {
  const dom = new JSDOM(home, {
    url: 'https://marinbrusic.from.hr/',
    runScripts: 'dangerously',
    beforeParse(window) {
      // The stub of the test tells the page what kind of screen it is on.
      window.matchMedia = (query) => ({
        matches: query.includes('min-width') ? wide : query.includes('reduced-motion') && still,
        media: query,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      });
    },
  });
  const { window } = dom;
  // The script of the page waits for the page before it looks for the
  // panels, because a script of the head runs before the body is there.
  await new Promise((resolve) => {
    if (window.document.readyState === 'loading') {
      window.document.addEventListener('DOMContentLoaded', resolve);
    } else {
      resolve();
    }
  });
  return { window };
}

/**
 * Clicks a plate as a visitor clicks it, and tells whether the browser
 * was left to follow the link.
 */
function click(window, plate) {
  const event = new window.MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  plate.dispatchEvent(event);
  return !event.defaultPrevented;
}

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

describe('the panel of the home page', () => {
  it('has one plate for every tool', () => {
    const plates = [...homeDoc.querySelectorAll('.plates a')];
    expect(plates).toHaveLength(TOOLS.length);
    plates.forEach((plate, index) => {
      expect(plate.textContent.trim()).toBe(TOOLS[index].name);
      expect(plate.getAttribute('href')).toBe(TOOLS[index].href);
    });
  });

  it('carries the name of the site on its own cap', () => {
    const cap = homeDoc.querySelector('.cap');
    expect(cap).toBeTruthy();
    expect(cap.querySelector('h1').textContent.trim()).toBe('marinbrusic.from.hr');
    // The name of the site comes before the names of the tools, so that a
    // reader of the page meets it first.
    const following = homeDoc.defaultView.Node.DOCUMENT_POSITION_FOLLOWING;
    expect(
      cap.querySelector('h1').compareDocumentPosition(homeDoc.querySelector('.plates')) & following
    ).toBeTruthy();
  });

  it('gives a narrow screen a column of plates', () => {
    // The rules that every screen gets are the column, and the plates are
    // a column of links.
    const styles = home.slice(home.indexOf('<style>'), home.indexOf('</style>'));
    expect(styles).toMatch(/\.plates \{\s*display: grid;/);
    expect(styles).toMatch(/\.plates a \{\s*position: relative;/);
    expect(styles).toMatch(/\.plates a \{[\s\S]*?display: flex;/);
  });

  it('gives a wide screen the fullscreen layout', () => {
    // The panels share the screen, and the one that is chosen grows over
    // all of them.
    const styles = home.slice(home.indexOf('<style>'), home.indexOf('</style>'));
    const wide = styles.slice(styles.indexOf('@media (min-width: 900px)'));
    expect(wide).toMatch(/\.plates a \{[\s\S]*?position: absolute;/);
    expect(wide).toMatch(/\.plates a\.is-expanded \{[\s\S]*?width: 100%;[\s\S]*?height: 100%;/);
    // The others make way for it.
    expect(wide).toMatch(/body\.has-expanded-item \.plates a:not\(\.is-expanded\)/);
    // Every panel has its own place on the screen.
    for (let index = 1; index <= 5; index += 1) {
      expect(wide).toContain('.plates a:nth-child(' + index + ')');
    }
  });

  it('grows the panel that is chosen when it is clicked', async () => {
    // The script of the page is run for real, and the panel is clicked as
    // a visitor clicks it.
    const { window } = await openPage({ wide: true });
    const panel = window.document.querySelector('.plates a');
    click(window, panel);

    // The panel grows over the screen, and the rest of them make way.
    expect(panel.classList.contains('is-expanded')).toBe(true);
    expect(window.document.body.classList.contains('has-expanded-item')).toBe(true);
    window.close();
  });

  it('leaves a narrow screen to the browser', async () => {
    // A plate on a narrow screen is not a screen, and there is nothing to
    // grow. The link is followed as it is.
    const { window } = await openPage({ wide: false });
    const panel = window.document.querySelector('.plates a');
    const followed = click(window, panel);

    expect(panel.classList.contains('is-expanded')).toBe(false);
    expect(followed).toBe(true);
    window.close();
  });

  it('does not move anything for a visitor who asked for less movement', async () => {
    // The page is still a menu, and the link is followed at once.
    const { window } = await openPage({ wide: true, still: true });
    const panel = window.document.querySelector('.plates a');
    const followed = click(window, panel);

    expect(panel.classList.contains('is-expanded')).toBe(false);
    expect(followed).toBe(true);
    window.close();
  });

  it('leaves a link that is opened in another tab to the browser', async () => {
    // The browser knows better than the page how a link is opened in
    // another tab, or in another window.
    const { window } = await openPage({ wide: true });
    const panel = window.document.querySelector('.plates a');
    const event = new window.MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: true,
    });
    panel.dispatchEvent(event);

    expect(panel.classList.contains('is-expanded')).toBe(false);
    expect(event.defaultPrevented).toBe(false);
    window.close();
  });

  it('grows the panel that is chosen with a script of its own', () => {
    // The script is what puts the panel over the screen and then goes to
    // the page it opens.
    const script = homeDoc.querySelector('script').textContent;
    expect(script).toContain("classList.add('is-expanded')");
    expect(script).toContain("classList.add('has-expanded-item')");
    expect(script).toContain('window.location.href = panel.href');
    // A link that is opened in another tab is left to the browser.
    expect(script).toContain('event.metaKey');
    // And a visitor who asked for less movement gets none of it.
    expect(script).toContain("prefers-reduced-motion: reduce");
  });

  it('asks for nothing that a browser may not know', () => {
    // Container queries, :has() and the units of a container are newer
    // than the page needs to be, and a browser that does not know them
    // draws the panel wrong. Nothing of the sort is used here.
    expect(home).not.toContain('cqw');
    expect(home).not.toContain('container-type');
    expect(home).not.toContain(':has(');
    expect(home).not.toContain('aspect-ratio');
  });

  it('keeps the name of each plate for the narrow screen only', () => {
    // On a wide screen the panel grows over the screen and the page takes
    // over from there. On a narrow screen the plate is carried into the
    // page and grows into its heading.
    const styles = home.slice(home.indexOf('<style>'), home.indexOf('</style>'));
    const narrow = styles.slice(styles.indexOf('@media (max-width: 899px)'));
    expect(narrow).toContain('view-transition-name: tool-chess');
  });

  it('moves only when the visitor wants it to', () => {
    // A visitor who asked for less movement gets none of it.
    expect(home).toContain('@media (prefers-reduced-motion: reduce)');
    expect(home).toContain('@media (prefers-reduced-motion: no-preference)');
  });

  it('still carries its own styles and no outside ones', () => {
    // The front door of the site has to stand on its own.
    expect(homeDoc.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(0);
    expect(homeDoc.querySelectorAll('script[src]')).toHaveLength(0);
    expect(homeDoc.querySelectorAll('style')).toHaveLength(1);
    // The script of the page is in the head, so that the text of the page
    // is only what a visitor reads.
    const script = homeDoc.querySelector('script');
    expect(script.closest('head')).toBeTruthy();
    expect(script.textContent).toContain('DOMContentLoaded');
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
    // Every plate has a name of its own, and the page it opens has an
    // element with that name, so that the one grows into the other.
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
