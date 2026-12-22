import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

/**
 * The tests of the home page, and of the change from one page to the next.
 *
 * The home page is a menu of five buttons on a black face. It is drawn
 * the same way on every screen, and the text of the button that is chosen
 * slides into the heading of the page it opens.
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

/**
 * Opens the home page for real, in a window that pretends to be of a
 * given kind, and waits until the page is ready.
 */
async function openPage({ still = false } = {}) {
  const dom = new JSDOM(home, {
    url: 'https://marinbrusic.from.hr/',
    runScripts: 'dangerously',
    beforeParse(window) {
      // The stub of the test tells the page what kind of screen it is on.
      window.matchMedia = (query) => ({
        matches: query.includes('reduced-motion') && still,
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
  // buttons, because a script of the head runs before the body of the
  // page is there.
  await new Promise((resolve) => {
    if (window.document.readyState === 'loading') {
      window.document.addEventListener('DOMContentLoaded', resolve);
    } else {
      resolve();
    }
  });
  return { window };
}

/** Points a button of the page at a place on the screen. */
function place(button, { left = 0, top = 0, width = 400, height = 60 } = {}) {
  button.getBoundingClientRect = () => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
  });
}

/** Moves a pointer over the page, the way a mouse does. */
function pointer(window, target, type, { x = 0, y = 0, kind = 'mouse' } = {}) {
  const event = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, 'pointerType', { value: kind });
  target.dispatchEvent(event);
  return event;
}

/** The name that the text of a button carries, if it carries one. */
function nameOf(label) {
  return label.style.viewTransitionName || '';
}

describe('the menu of the home page', () => {
  it('has one button for every tool', () => {
    const buttons = [...homeDoc.querySelectorAll('.tool')];
    expect(buttons).toHaveLength(TOOLS.length);
    buttons.forEach((button, index) => {
      expect(button.textContent.trim()).toBe(TOOLS[index].name);
      expect(button.getAttribute('href')).toBe(TOOLS[index].href);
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
    expect(home).not.toMatch(/@media\s*\((min|max)-width/);
    // The buttons are one under the other, wherever the page is opened.
    expect(homeStyles).toMatch(/\.tools \{[\s\S]*?display: grid;/);
    expect(homeStyles).toMatch(/\.tool \{[\s\S]*?display: block;/);
    // Nothing is taken out of the flow and put somewhere on the screen.
    expect(homeStyles).not.toContain('position: fixed');
    expect(homeStyles).toMatch(/\.tool \{[\s\S]*?position: relative;/);
    // The only thing that is put somewhere is the border of a button,
    // which is drawn over the button itself.
    expect(homeStyles.match(/position: absolute/g)).toHaveLength(1);
    // And the menu is not drawn a second time for a wider screen.
    expect(homeStyles).not.toContain('is-expanded');
    expect(homeStyles).not.toContain('has-expanded-item');
  });

  it('has a black face and white text on it', () => {
    // A phone should not flash white before the page arrives.
    expect(homeStyles).toMatch(/html \{[\s\S]*?background: #000;/);
    expect(homeStyles).toMatch(/body \{[\s\S]*?background: #000;/);
    expect(homeStyles).toMatch(/body \{[\s\S]*?color: #fff;/);
    expect(home).toContain('<meta name="theme-color" content="#000000" />');
  });

  it('has buttons big enough for a finger', () => {
    // The phone is one of the machines the site runs on, so a button has
    // to be wide and tall enough to be pressed with a thumb.
    expect(homeStyles).toMatch(/\.tool \{[\s\S]*?padding: 1rem 1\.25rem;/);
    expect(homeStyles).toMatch(/\.tool \{[\s\S]*?font-size: 1\.0625rem;/);
    // And they are apart from one another, so that one is not pressed by
    // accident when another is.
    expect(homeStyles).toMatch(/\.tools \{[\s\S]*?gap: 0\.75rem;/);
  });

  it('draws the border of a button apart from its text', () => {
    // The border is what the magnet pulls, and the text of the button
    // stands still while it happens.
    expect(homeStyles).toMatch(/\.tool::after \{[\s\S]*?border: 1px solid #fff;/);
    expect(homeStyles).toMatch(
      /\.tool::after \{[\s\S]*?transform: translate\(var\(--mx, 0px\), var\(--my, 0px\)\);/
    );
    // The text of a button is in a box of its own, so that the name of
    // the tool can be given to it alone.
    expect(homeStyles).toMatch(/\.tool \{[\s\S]*?border: 1px solid transparent;/);
    for (const tool of TOOLS) {
      expect(homeDoc.querySelector(`.tool[data-view="${tool.view}"] .label`)).toBeTruthy();
    }
  });

  it('carries one small script of its own', () => {
    // The script moves the border of a button around and gives its text
    // the name of the tool. It is of the page and of nothing else, and
    // the links are ordinary links, so the page is a menu even when it
    // does not run.
    const scripts = [...homeDoc.querySelectorAll('script')];
    expect(scripts).toHaveLength(1);
    expect(scripts[0].getAttribute('src')).toBeNull();
    // The script is in the head, so that the text of the page is only
    // what a visitor reads.
    expect(scripts[0].closest('head')).toBeTruthy();
    expect(scripts[0].textContent).toContain('DOMContentLoaded');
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

describe('the magnet of the buttons', () => {
  it('pulls the border of a button towards the pointer', async () => {
    // The script of the page is run for real, and the pointer is moved
    // over a button as a mouse moves it.
    const { window } = await openPage();
    const button = window.document.querySelector('.tool');
    place(button);
    pointer(window, button, 'pointermove', { x: 400, y: 30 });

    // The border goes to the right, where the pointer is.
    expect(button.style.getPropertyValue('--mx')).toBe('8.00px');
    expect(button.style.getPropertyValue('--my')).toBe('0.00px');
    window.close();
  });

  it('leaves the text of the button where it is', async () => {
    const { window } = await openPage();
    const button = window.document.querySelector('.tool');
    const label = button.querySelector('.label');
    place(button);
    pointer(window, button, 'pointermove', { x: 400, y: 30 });

    // The text is not moved, not even a little.
    expect(label.style.transform).toBe('');
    expect(label.style.getPropertyValue('--mx')).toBe('');
    window.close();
  });

  it('gives the border back when the pointer goes away', async () => {
    const { window } = await openPage();
    const button = window.document.querySelector('.tool');
    place(button);
    pointer(window, button, 'pointermove', { x: 400, y: 30 });
    pointer(window, button, 'pointerleave', { x: 400, y: 30 });

    expect(button.style.getPropertyValue('--mx')).toBe('0px');
    expect(button.style.getPropertyValue('--my')).toBe('0px');
    window.close();
  });

  it('does not move anything for a visitor who asked for less movement', async () => {
    const { window } = await openPage({ still: true });
    const button = window.document.querySelector('.tool');
    place(button);
    pointer(window, button, 'pointermove', { x: 400, y: 30 });

    expect(button.style.getPropertyValue('--mx')).toBe('');
    expect(button.style.getPropertyValue('--my')).toBe('');
    window.close();
  });
});

describe('the change from one page to the next', () => {
  it('is asked of the browser on the home page', () => {
    // The rule tells the browser that a change of page is a movement and
    // not a cut. It is asked for on every screen, so that a phone gets
    // the same change as a computer.
    expect(home).toContain('@view-transition { navigation: auto; }');
  });

  it('gives every tool the name of the page it opens', () => {
    // Every button carries the name of the tool, and the page it opens
    // answers to that name, so that the text can slide into place.
    for (const tool of TOOLS) {
      const button = homeDoc.querySelector(`.tool[data-view="${tool.view}"]`);
      expect(button, tool.name + ' has no name of its own').toBeTruthy();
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

  it('gives the name to the text of a button that is chosen', async () => {
    // A tap on a phone gives the name as well, so that the change of
    // page is the same on a phone and on a computer.
    const { window } = await openPage();
    const button = window.document.querySelector('.tool[data-view="tool-chess"]');
    pointer(window, button, 'pointerdown', { kind: 'touch' });

    expect(nameOf(button.querySelector('.label'))).toBe('tool-chess');
    // And only one text carries a name at a time.
    for (const other of window.document.querySelectorAll('.tool')) {
      if (other === button) continue;
      expect(nameOf(other.querySelector('.label'))).toBe('');
    }
    window.close();
  });

  it('gives the name to the text of a button that is reached by the keyboard', async () => {
    const { window } = await openPage();
    const button = window.document.querySelector('.tool[data-view="tool-localshare"]');
    button.dispatchEvent(new window.FocusEvent('focus'));

    expect(nameOf(button.querySelector('.label'))).toBe('tool-localshare');
    window.close();
  });

  it('is asked of the browser on the pages of the tools', () => {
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
