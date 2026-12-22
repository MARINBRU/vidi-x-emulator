import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const homeFile = path.join(repoRoot, 'site', 'home.html');

// The five tools the site holds. The homepage is a menu of them, and
// nothing else.
const TOOLS = [
  { name: 'VIDI X Emulator', href: '/vidix-emulator/' },
  { name: 'LocalShare', href: '/localshare/' },
  { name: 'TextShare', href: '/textshare/' },
  { name: 'HTML Studio', href: '/htmlstudio/' },
  { name: 'Chess', href: '/chess/' },
];

function home() {
  const html = fs.readFileSync(homeFile, 'utf8');
  return { html, doc: new JSDOM(html).window.document };
}

// Every piece of text the visitor can read on the page.
function visibleText(doc) {
  const walker = doc.createTreeWalker(doc.body, doc.defaultView.NodeFilter.SHOW_TEXT);
  const texts = [];
  let node;
  while ((node = walker.nextNode())) {
    const text = node.textContent.replace(/\s+/g, ' ').trim();
    if (text) texts.push(text);
  }
  return texts;
}

describe('the homepage', () => {
  it('shows the name of the site and the buttons of the tools, and nothing else', () => {
    const { doc } = home();
    // The page is a menu. The name of the site and the name of each tool
    // are all that is on it, so that nothing has to be read before the
    // page can be used.
    expect(visibleText(doc)).toEqual(['marinbrusic.from.hr', ...TOOLS.map((t) => t.name)]);
  });

  it('has one button for every tool and they go to the tools', () => {
    const { doc } = home();
    const links = [...doc.querySelectorAll('nav a')];
    expect(links).toHaveLength(TOOLS.length);
    links.forEach((link, index) => {
      expect(link.textContent.trim()).toBe(TOOLS[index].name);
      expect(link.getAttribute('href')).toBe(TOOLS[index].href);
    });
  });

  it('has no links other than the buttons of the tools', () => {
    const { doc } = home();
    // A link that is not a button would add text to the page or take the
    // visitor somewhere that is not one of the four tools.
    const links = [...doc.querySelectorAll('a')];
    expect(links).toHaveLength(TOOLS.length);
  });

  it('keeps the name of the site as the one heading', () => {
    const { doc } = home();
    const headings = [...doc.querySelectorAll('h1, h2, h3, h4, h5, h6')];
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent.trim()).toBe('marinbrusic.from.hr');
    expect(headings[0].tagName).toBe('H1');
  });

  it('carries no paragraphs, lists or footers', () => {
    const { doc } = home();
    // These are what the old page was made of, and each of them holds
    // text that is not a button name.
    expect(doc.querySelectorAll('p, ul, ol, li, footer')).toHaveLength(0);
  });

  it('keeps what the search engines read', () => {
    const { html, doc } = home();
    // The text on the page is short, but the page still has to say what it
    // is about to the crawlers, and it still has to be the page the sitemap
    // points at.
    expect(doc.title).toContain('marinbrusic.from.hr');
    expect(doc.querySelector('meta[name="description"]')?.content).toBeTruthy();
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://marinbrusic.from.hr/'
    );
    expect(doc.querySelector('meta[name="robots"]')?.content).toBe('index, follow');
    expect(html).toContain('property="og:title"');
  });

  it('is published as the index of the site', () => {
    // The deploy copies this file to the index of the web root, so the
    // page the visitor sees at the root is this one.
    const deploy = fs.readFileSync(path.join(repoRoot, 'scripts', 'deploy.sh'), 'utf8');
    expect(deploy).toContain('site/home.html');
    expect(deploy).toMatch(/site\/home\.html"\s+"\$WEB_ROOT\/index\.html"/);
  });

  it('carries its own styles and no outside ones', () => {
    const { html, doc } = home();
    // The page is served over a tunnel to a phone as well, so it does not
    // wait for a font or a stylesheet from somewhere else.
    expect(doc.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(0);
    expect(doc.querySelectorAll('script[src]')).toHaveLength(0);
    expect(doc.querySelectorAll('style')).toHaveLength(1);
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://cdn');
  });

  it('carries one small script of its own, and the links do not need it', () => {
    const { doc } = home();
    // The script moves the border of the buttons and gives their text the
    // name of the tool. It is of the page and of nothing else, and the
    // links are ordinary links, so the page is a menu even when it does
    // not run.
    const scripts = [...doc.querySelectorAll('script')];
    expect(scripts).toHaveLength(1);
    expect(scripts[0].getAttribute('src')).toBeNull();
    for (const link of doc.querySelectorAll('.tools a')) {
      expect(link.getAttribute('href')).toBeTruthy();
    }
  });

  it('fits a phone screen', () => {
    const { doc } = home();
    // The phone is one of the machines the site runs on, so the buttons
    // have to be able to sit on one line of a narrow screen.
    const meta = doc.querySelector('meta[name="viewport"]');
    expect(meta?.getAttribute('content')).toContain('width=device-width');
  });
});
