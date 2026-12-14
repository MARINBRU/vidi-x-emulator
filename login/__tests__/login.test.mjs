import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

/**
 * The tests of the sign-in page.
 *
 * The page is static and there is no account service behind it, so it cannot
 * check an account. What it must do is say so honestly: it keeps the name of
 * the account in the browser, it never keeps the password, and it never sends
 * anything to the site.
 */

const loginHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const loginScript = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const loginStyle = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const textStyle = readFileSync(new URL('../../textshare/style.css', import.meta.url), 'utf8');

const clients = [];

afterEach(() => {
  for (const client of clients) client.dom.window.close();
  clients.length = 0;
});

function openLogin(seed) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(loginHtml, {
    url: 'https://marinbrusic.from.hr/login/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  // What the browser still holds is put in place before the page starts,
  // the way it is on a second visit.
  for (const [key, value] of Object.entries((seed && seed.localStorage) || {})) {
    window.localStorage.setItem(key, value);
  }
  window.eval(loginScript);
  const client = { dom, window, document: window.document, errors };
  clients.push(client);
  return client;
}

/** Fill the form in and sign in, the way a visitor does. */
function signIn(client, account, password) {
  client.document.getElementById('account').value = account;
  client.document.getElementById('password').value = password;
  client.document.getElementById('signinForm').dispatchEvent(
    new client.window.Event('submit', { bubbles: true, cancelable: true })
  );
}

function noticeOf(client) {
  return client.document.getElementById('notice').textContent;
}

describe('the sign-in page', () => {
  it('asks for an account and a password', () => {
    const { document } = openLogin();
    const account = document.getElementById('account');
    const password = document.getElementById('password');

    expect(account).toBeTruthy();
    expect(password).toBeTruthy();
    expect(account.getAttribute('type')).toBe('text');
    expect(password.getAttribute('type')).toBe('password');
    // The browser can fill both in on its own, which is what a visitor
    // expects of a sign-in form.
    expect(account.getAttribute('autocomplete')).toBe('username');
    expect(password.getAttribute('autocomplete')).toBe('current-password');
    // Both fields have a name of their own, so a browser that saves the
    // form can fill it again.
    expect(account.getAttribute('name')).toBe('account');
    expect(password.getAttribute('name')).toBe('password');
  });

  it('labels both fields', () => {
    const { document } = openLogin();
    const labels = [...document.querySelectorAll('label')].map(label => label.textContent.trim());
    expect(labels).toContain('Account');
    expect(labels).toContain('Password');
    for (const id of ['account', 'password']) {
      const label = document.querySelector('label[for="' + id + '"]');
      expect(label, 'the field ' + id + ' has no label').toBeTruthy();
    }
  });

  it('keeps the name of the account and says that nothing was checked', () => {
    const client = openLogin();
    signIn(client, 'marin', 'hunter2');

    expect(client.window.localStorage.getItem('vidix_account')).toBe('marin');
    // The page must not pretend that the account was checked.
    expect(noticeOf(client)).toContain('Nothing was checked');
    expect(noticeOf(client)).toContain('no account service');
    // The header says which account the browser holds.
    expect(client.document.getElementById('accountState').textContent).toContain('marin');
  });

  it('keeps no password anywhere', () => {
    const client = openLogin();
    signIn(client, 'marin', 'hunter2');

    // The password is gone from the form.
    expect(client.document.getElementById('password').value).toBe('');
    // And it is nowhere in the browser.
    const stored = JSON.stringify(Object.entries({ ...client.window.localStorage }));
    expect(stored).not.toContain('hunter2');
    expect(client.document.body.textContent).not.toContain('hunter2');
  });

  it('sends nothing to the site', () => {
    const client = openLogin();
    signIn(client, 'marin', 'hunter2');

    // The form stays on the page. A page that has no service behind it has
    // nowhere to send a form, and a password must never travel in the
    // address of the page.
    expect(client.errors).toEqual([]);
    expect(client.window.location.href).toBe('https://marinbrusic.from.hr/login/');
    expect(client.document.getElementById('signinForm').getAttribute('method')).toBe('post');
  });

  it('asks for the name of the account when it is empty', () => {
    const client = openLogin();
    signIn(client, '', 'hunter2');

    expect(noticeOf(client)).toContain('needs a name');
    expect(client.window.localStorage.getItem('vidix_account')).toBeNull();
  });

  it('asks for the password when it is empty', () => {
    const client = openLogin();
    signIn(client, 'marin', '');

    expect(noticeOf(client)).toContain('password needs something in it');
    expect(client.window.localStorage.getItem('vidix_account')).toBeNull();
  });

  it('forgets the account when the visitor asks it to', () => {
    const client = openLogin();
    signIn(client, 'marin', 'hunter2');

    const forget = client.document.getElementById('forget');
    expect(forget.hidden).toBe(false);
    forget.click();

    expect(client.window.localStorage.getItem('vidix_account')).toBeNull();
    expect(client.document.getElementById('account').value).toBe('');
    expect(client.document.getElementById('accountState').textContent).toBe('No account');
    expect(forget.hidden).toBe(true);
  });

  it('remembers the account of an earlier visit', () => {
    // The page is opened again with the same browser, which still holds
    // the name of the account.
    const client = openLogin({ localStorage: { vidix_account: 'marin' } });

    expect(client.document.getElementById('account').value).toBe('marin');
    expect(client.document.getElementById('accountState').textContent).toContain('marin');
  });
});

describe('the look of the sign-in page', () => {
  it('has the colours of TextShare', () => {
    // The page belongs to the same site as TextShare, so it is written in
    // the same colours. The two stylesheets must not drift apart.
    const coloursOf = (text) => {
      const root = text.slice(text.indexOf(':root'), text.indexOf('}', text.indexOf(':root')));
      const found = {};
      for (const line of root.split('\n')) {
        const match = line.match(/(--[a-z-]+):\s*([^;]+);/);
        if (match) found[match[1]] = match[2].trim();
      }
      return found;
    };

    expect(coloursOf(loginStyle)).toEqual(coloursOf(textStyle));
  });

  it('looks like the pages of TextShare', () => {
    // The same paper and ink background, the same panels, and the same
    // accent colour for the button that does the thing.
    expect(loginStyle).toContain('background: var(--bg);');
    expect(loginStyle).toContain('background: var(--panel);');
    expect(loginStyle).toContain('--accent: #e3a44a;');
  });
});
