import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const studioHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const studioScript = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const suggestionsScript = readFileSync(new URL('../suggestions.js', import.meta.url), 'utf8');

const clients = [];

afterEach(() => {
  for (const client of clients) client.dom.window.close();
  clients.length = 0;
});

function openStudio(seed) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(studioHtml, {
    url: 'https://marinbrusic.from.hr/htmlstudio/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  window.confirm = () => true;
  window.Blob = globalThis.Blob;
  const downloads = [];
  window.URL.createObjectURL = blob => { downloads.push(blob); return 'blob:studio-test'; };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () {};
  // Seed the browser stores before the app boots so it finds an existing workspace.
  for (const cookie of (seed && seed.cookies) || []) {
    window.document.cookie = cookie + '; path=/htmlstudio; max-age=31536000; SameSite=Lax';
  }
  for (const [key, value] of Object.entries((seed && seed.localStorage) || {})) {
    window.localStorage.setItem(key, value);
  }
  window.eval(suggestionsScript);
  window.eval(studioScript);
  const client = { dom, window, document: window.document, errors, downloads };
  clients.push(client);
  return client;
}

// Collect what this browser would carry over to the next visit.
function browserState(client) {
  return {
    cookies: client.document.cookie.split(';').map(part => part.trim()).filter(Boolean),
    localStorage: { htmleditor_backup: client.window.localStorage.getItem('htmleditor_backup') },
  };
}

function tabs(client) {
  return Array.from(client.document.querySelectorAll('#tabBar .doc-tab'));
}
function activeTab(client) {
  return tabs(client).find(tab => tab.getAttribute('aria-selected') === 'true');
}
function type(client, element, value) {
  element.value = value;
  element.dispatchEvent(new client.window.Event('input', { bubbles: true }));
}
function typeInEditor(client, value) {
  const editor = client.document.querySelector('#codeEditor');
  type(client, editor, value);
}
function keydown(client, element, key, options = {}) {
  const event = new client.window.KeyboardEvent('keydown', {
    key, bubbles: true, cancelable: true,
    ctrlKey: !!options.ctrlKey, shiftKey: !!options.shiftKey, altKey: !!options.altKey,
  });
  element.dispatchEvent(event);
  return event;
}
// Type a character the way a browser does: fire the key first, then insert the
// text unless the handler took care of it.
function press(client, element, char) {
  const event = keydown(client, element, char);
  if (event.defaultPrevented) return;
  const start = element.selectionStart;
  const end = element.selectionEnd;
  element.setRangeText(char, start, end, 'end');
  element.dispatchEvent(new client.window.Event('input', { bubbles: true }));
}

// Write a whole piece of text into the editor, the way a paste does.
function write(client, text) {
  const editor = client.document.querySelector('#codeEditor');
  editor.value = text;
  editor.setSelectionRange(text.length, text.length);
  editor.dispatchEvent(new client.window.Event('input', { bubbles: true }));
  return editor;
}

// The words that are offered at the moment.
function offered(client) {
  return Array.from(client.document.querySelectorAll('#suggestList li'))
    .map(row => row.dataset.value);
}
// Turn the suggestions on.
function turnOn(client) {
  const toggle = client.document.querySelector('#suggestToggle');
  toggle.click();
  return toggle;
}

describe('HTML Studio', () => {
  it('starts with one document and shows a live preview', () => {
    const client = openStudio();
    expect(tabs(client)).toHaveLength(1);
    expect(activeTab(client).textContent).toContain('Untitled');
    expect(client.document.querySelector('#codeEditor').value).toContain('<h1>Hello from HTML Studio</h1>');
    expect(client.document.querySelector('#preview').getAttribute('sandbox')).toContain('allow-scripts');
    expect(client.errors).toEqual([]);
  });

  it('updates the preview as the code changes', async () => {
    const client = openStudio();
    typeInEditor(client, '<h1>Live</h1>');
    await vi.waitFor(() => {
      expect(client.document.querySelector('#preview').srcdoc).toBe('<h1>Live</h1>');
    }, { timeout: 5000, interval: 10 });
    expect(client.errors).toEqual([]);
  });

  it('saves the workspace in cookies and restores it on the next visit', async () => {
    const client = openStudio();
    typeInEditor(client, '<p>saved page</p>');
    await vi.waitFor(() => {
      expect(client.document.querySelector('#saveState').textContent).toContain('Saved');
    }, { timeout: 5000, interval: 10 });

    // The workspace really is in cookies.
    const cookies = client.document.cookie;
    expect(cookies).toContain('htmleditor_meta');
    expect(cookies).toContain('htmleditor_c0');

    // A fresh visit reads the same cookies back.
    const second = openStudio(browserState(client));
    expect(second.document.querySelector('#codeEditor').value).toBe('<p>saved page</p>');
  });

  it('keeps several tabs open and switches between them', async () => {
    const client = openStudio();
    typeInEditor(client, '<p>first</p>');

    client.document.querySelector('#newTab').click();
    expect(tabs(client)).toHaveLength(2);
    typeInEditor(client, '<p>second</p>');
    expect(client.document.querySelector('#codeEditor').value).toBe('<p>second</p>');

    // The first tab still holds its own code.
    tabs(client)[0].click();
    expect(client.document.querySelector('#codeEditor').value).toBe('<p>first</p>');
    expect(activeTab(client)).toBe(tabs(client)[0]);

    // Closing a tab removes it.
    tabs(client)[0].querySelector('.tab-close').click();
    expect(tabs(client)).toHaveLength(1);
    expect(client.document.querySelector('#codeEditor').value).toBe('<p>second</p>');
    expect(client.errors).toEqual([]);
  });

  it('renames a tab and keeps the name in the tab bar', () => {
    const client = openStudio();
    const nameField = client.document.querySelector('#docName');
    type(client, nameField, 'Landing page');
    expect(tabs(client)[0].textContent).toContain('Landing page');
    expect(client.document.querySelector('#docStats').textContent).toContain('1 tab');
  });

  it('indents, closes brackets, and closes HTML tags while typing', () => {
    const client = openStudio();
    const editor = client.document.querySelector('#codeEditor');

    // Typing ">" after an opening tag adds the matching closing tag.
    type(client, editor, '<div');
    editor.setSelectionRange(4, 4);
    press(client, editor, '>');
    expect(client.document.querySelector('#codeEditor').value).toBe('<div></div>');

    // Enter between the tags opens an indented line.
    editor.setSelectionRange(5, 5);
    keydown(client, editor, 'Enter');
    expect(client.document.querySelector('#codeEditor').value).toBe('<div>\n  \n</div>');

    // A bracket closes itself, and the closing one steps over the partner.
    type(client, editor, '');
    type(client, editor, 'fn(');
    editor.setSelectionRange(3, 3);
    press(client, editor, ')');
    expect(client.document.querySelector('#codeEditor').value).toBe('fn()');
    editor.setSelectionRange(3, 3);
    press(client, editor, ')');
    expect(client.document.querySelector('#codeEditor').value).toBe('fn()');
    expect(client.errors).toEqual([]);
  });

  it('ships the suggestions with the page', () => {
    // The page loads the list of the suggestions from its own folder, so
    // the deploy has to carry that file along with the page.
    expect(studioHtml).toContain('./suggestions.js');
    const deploy = readFileSync(new URL('../../scripts/deploy.sh', import.meta.url), 'utf8');
    expect(deploy).toContain('suggestions.js');
  });

  it('downloads the current document and copies it', async () => {
    const client = openStudio();
    typeInEditor(client, '<p>download me</p>');
    client.document.querySelector('#downloadFile').click();
    expect(client.downloads).toHaveLength(1);
    expect(await client.downloads[0].text()).toBe('<p>download me</p>');
    expect(client.errors).toEqual([]);
  });

  it('switches the preview width', () => {
    const client = openStudio();
    const phone = client.document.querySelector('.viewport-buttons button[data-width="390"]');
    phone.click();
    expect(phone.classList.contains('active')).toBe(true);
    expect(client.document.querySelector('#previewStage').classList.contains('framed')).toBe(true);
    expect(client.document.querySelector('#preview').style.width).toBe('390px');
  });

  it('moves a big workspace to local storage instead of bloating the cookies', async () => {
    const client = openStudio();
    // Far more than the cookie budget can hold.
    const big = '<p>' + 'x'.repeat(60000) + '</p>';
    typeInEditor(client, big);
    await vi.waitFor(() => {
      expect(client.document.querySelector('#storageMode').textContent).toBe('Cookies + local');
    }, { timeout: 5000, interval: 10 });

    // The cookies no longer carry the document itself.
    expect(client.document.cookie).not.toContain('htmleditor_c0');

    // The work is still restored on the next visit.
    const second = openStudio(browserState(client));
    expect(second.document.querySelector('#codeEditor').value).toBe(big);
    expect(second.document.querySelector('#storageMode').textContent).toBe('Cookies + local');
  }, 20000);

describe('the suggestions of the editor', () => {
  it('are turned on and off with a checkbox', () => {
    const client = openStudio();
    const toggle = client.document.querySelector('#suggestToggle');
    expect(toggle).toBeTruthy();
    expect(toggle.checked).toBe(false);
    expect(client.document.querySelector('#suggestList').hidden).toBe(true);
    turnOn(client);
    expect(toggle.checked).toBe(true);
    expect(client.errors).toEqual([]);
  });

  it('keep quiet until the checkbox is turned on', () => {
    const client = openStudio();
    write(client, '<di');
    expect(offered(client)).toEqual([]);
    expect(client.document.querySelector('#suggestList').hidden).toBe(true);
  });

  it('offer the tags that may come next', () => {
    const client = openStudio();
    turnOn(client);
    write(client, '<di');
    expect(offered(client)).toContain('div');
    expect(offered(client)).toContain('dialog');
    // The word that was meant comes first.
    expect(offered(client)[0]).toBe('div');
    expect(client.errors).toEqual([]);
  });

  it('take the word that is chosen', () => {
    const client = openStudio();
    turnOn(client);
    const editor = write(client, '<di');
    keydown(client, editor, 'Enter');
    expect(editor.value).toBe('<div');
    expect(client.document.querySelector('#suggestList').hidden).toBe(true);
    expect(client.errors).toEqual([]);
  });

  it('offer the attributes of the tag that is being written', () => {
    const client = openStudio();
    turnOn(client);
    write(client, '<img ');
    const list = offered(client);
    expect(list).toContain('src');
    expect(list).toContain('alt');
    expect(list).toContain('loading');
    // The attributes of another tag are not offered.
    expect(list).not.toContain('colspan');
  });

  it('offer the values of an attribute', () => {
    const client = openStudio();
    turnOn(client);
    write(client, '<input type="');
    const list = offered(client);
    expect(list).toContain('text');
    expect(list).toContain('email');
    expect(list).not.toContain('stylesheet');
  });

  it('offer the tags that are still open when a tag is closed', () => {
    const client = openStudio();
    turnOn(client);
    write(client, '<div><span></');
    expect(offered(client)).toEqual(['span', 'div']);
  });

  it('offer the properties of CSS and the words of JavaScript', () => {
    const client = openStudio();
    turnOn(client);
    write(client, '<style>\n  back');
    expect(offered(client)).toContain('background');
    expect(offered(client)).toContain('background-color');

    write(client, '<script>\n  con');
    expect(offered(client)).toContain('const');
  });

  it('offer the class names that are already used', () => {
    const client = openStudio();
    turnOn(client);
    write(client, '<p class="lead">x</p><span class="');
    expect(offered(client)).toContain('lead');
  });

  it('move through the list with the arrow keys', () => {
    const client = openStudio();
    turnOn(client);
    const editor = write(client, '<di');
    keydown(client, editor, 'ArrowDown');
    const rows = client.document.querySelectorAll('#suggestList li');
    expect(rows[0].getAttribute('aria-selected')).toBe('false');
    expect(rows[1].getAttribute('aria-selected')).toBe('true');
    keydown(client, editor, 'Enter');
    expect(editor.value).toBe('<dialog');
  });

  it('are taken away with the escape key', () => {
    const client = openStudio();
    turnOn(client);
    const editor = write(client, '<di');
    keydown(client, editor, 'Escape');
    expect(client.document.querySelector('#suggestList').hidden).toBe(true);
    expect(editor.value).toBe('<di');
  });

  it('are opened with the control and the space', () => {
    const client = openStudio();
    turnOn(client);
    const editor = client.document.querySelector('#codeEditor');
    editor.value = '<div';
    editor.setSelectionRange(4, 4);
    keydown(client, editor, ' ', { ctrlKey: true });
    expect(offered(client)).toContain('div');
  });

  it('are remembered for the next visit', () => {
    const client = openStudio();
    turnOn(client);
    expect(client.document.cookie).toContain('htmleditor_suggest=1');
    const second = openStudio(browserState(client));
    expect(second.document.querySelector('#suggestToggle').checked).toBe(true);
  });
});

  it('does not let an untouched second tab overwrite the saved workspace', async () => {
    const first = openStudio();
    typeInEditor(first, '<p>first tab wrote this</p>');
    await vi.waitFor(() => {
      expect(first.document.querySelector('#saveState').textContent).toContain('Saved');
    }, { timeout: 5000, interval: 10 });

    // A second studio tab opens with the saved workspace already in place.
    const second = openStudio(browserState(first));
    expect(second.document.querySelector('#codeEditor').value).toBe('<p>first tab wrote this</p>');

    // It is left alone until the user actually edits something.
    second.window.document.querySelector('#codeEditor').dispatchEvent(
      new second.window.Event('input', { bubbles: true }));
    await vi.waitFor(() => {
      expect(second.document.querySelector('#saveState').textContent).toContain('Saved');
    }, { timeout: 5000, interval: 10 });

    // And the workspace survives another visit.
    const third = openStudio(browserState(second));
    expect(third.document.querySelector('#codeEditor').value).toBe('<p>first tab wrote this</p>');
  }, 20000);
});
