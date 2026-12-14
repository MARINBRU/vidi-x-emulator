import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

/**
 * The tests of the sign-in page.
 *
 * The page asks the sign-in service of the machine through the web server.
 * The service is stood in for here, so that the tests can say what the
 * service answers and look at what the page asked it.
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

/** An answer of the service. */
function answer(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

/**
 * Opens the page with a service that answers in a given way.
 *
 * The service stands in for the one on the machine. The session is who is
 * signed in, and the signIn is what the service says about a sign-in.
 */
function openLogin({ session = null, signIn = null, broken = false } = {}) {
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

  const calls = [];
  window.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options: options || {} });
    if (broken) throw new TypeError('Failed to fetch');
    if (String(url).endsWith('/session')) {
      return answer(200, { ok: true, account: session });
    }
    if (String(url).endsWith('/sign-in')) {
      if (signIn && signIn.ok === false) {
        return answer(signIn.status || 401, signIn);
      }
      return answer(200, { ok: true, account: (signIn && signIn.account) || 'marin' });
    }
    if (String(url).endsWith('/sign-out')) {
      return answer(200, { ok: true });
    }
    return answer(404, { ok: false, message: 'There is nothing here.' });
  };

  window.eval(loginScript);
  const client = { dom, window, document: window.document, errors, calls };
  clients.push(client);
  return client;
}

/** Waits for the page to finish what it is doing. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Fills the form in and signs in, the way a visitor does. */
async function signIn(client, account, password) {
  client.document.getElementById('account').value = account;
  client.document.getElementById('password').value = password;
  client.document.getElementById('signinForm').dispatchEvent(
    new client.window.Event('submit', { bubbles: true, cancelable: true })
  );
  await settle();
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

  it('asks the service who is signed in when it opens', async () => {
    const client = openLogin({ session: 'marin' });
    await settle();

    const asked = client.calls.map((call) => call.url);
    expect(asked).toContain('/login/api/session');
    // The page asks the service of the site and nothing else.
    for (const url of asked) {
      expect(url.startsWith('/login/api/')).toBe(true);
    }
  });

  it('shows a visitor who is signed in, and no form', async () => {
    const client = openLogin({ session: 'marin' });
    await settle();

    expect(client.document.getElementById('signedIn').hidden).toBe(false);
    expect(client.document.getElementById('signedInName').textContent).toBe('marin');
    expect(client.document.getElementById('signinForm').hidden).toBe(true);
    expect(client.document.getElementById('accountState').textContent).toContain('marin');
  });

  it('shows the form to a visitor who is not signed in', async () => {
    const client = openLogin({ session: null });
    await settle();

    expect(client.document.getElementById('signinForm').hidden).toBe(false);
    expect(client.document.getElementById('signedIn').hidden).toBe(true);
  });

  it('signs a visitor in', async () => {
    const client = openLogin({ signIn: { ok: true, account: 'marin' } });
    await settle();
    await signIn(client, 'marin', 'a-good-password');

    const asked = client.calls.find((call) => call.url.endsWith('/sign-in'));
    expect(asked).toBeTruthy();
    expect(asked.options.method).toBe('POST');
    // The account and the password go to the service, and nowhere else.
    expect(JSON.parse(asked.options.body)).toEqual({
      account: 'marin',
      password: 'a-good-password',
    });

    expect(client.document.getElementById('signedIn').hidden).toBe(false);
    expect(client.document.getElementById('signedInName').textContent).toBe('marin');
    expect(noticeOf(client)).toContain('Signed in');
  });

  it('keeps no password anywhere', async () => {
    const client = openLogin({ signIn: { ok: true, account: 'marin' } });
    await settle();
    await signIn(client, 'marin', 'a-good-password');

    // The password is gone from the form.
    expect(client.document.getElementById('password').value).toBe('');
    // And it is nowhere in the browser.
    const stored = JSON.stringify(Object.entries({ ...client.window.localStorage }));
    expect(stored).not.toContain('a-good-password');
    expect(client.document.body.textContent).not.toContain('a-good-password');
  });

  it('keeps the name of the account in the browser, so it need not be typed again', async () => {
    const client = openLogin({ signIn: { ok: true, account: 'marin' } });
    await settle();
    await signIn(client, 'marin', 'a-good-password');

    expect(client.window.localStorage.getItem('vidix_account')).toBe('marin');
  });

  it('says when the account or the password is not right', async () => {
    const client = openLogin({
      signIn: { ok: false, status: 401, message: 'The account or the password is not right.' },
    });
    await settle();
    await signIn(client, 'marin', 'a-wrong-password');

    expect(noticeOf(client)).toContain('not right');
    // The form stays, so that the visitor can try again.
    expect(client.document.getElementById('signinForm').hidden).toBe(false);
    expect(client.document.getElementById('signedIn').hidden).toBe(true);
  });

  it('says when the service is not answering', async () => {
    const client = openLogin({ broken: true });
    await settle();

    expect(noticeOf(client)).toContain('not answering');
  });

  it('asks for the name of the account when it is empty', async () => {
    const client = openLogin();
    await settle();
    await signIn(client, '', 'a-good-password');

    expect(noticeOf(client)).toContain('needs a name');
    expect(client.calls.some((call) => call.url.endsWith('/sign-in'))).toBe(false);
  });

  it('asks for the password when it is empty', async () => {
    const client = openLogin();
    await settle();
    await signIn(client, 'marin', '');

    expect(noticeOf(client)).toContain('password needs something in it');
    expect(client.calls.some((call) => call.url.endsWith('/sign-in'))).toBe(false);
  });

  it('signs a visitor out', async () => {
    const client = openLogin({ session: 'marin' });
    await settle();

    client.document.getElementById('signOut').click();
    await settle();

    expect(client.calls.some((call) => call.url.endsWith('/sign-out'))).toBe(true);
    expect(client.document.getElementById('signinForm').hidden).toBe(false);
    expect(client.document.getElementById('signedIn').hidden).toBe(true);
    expect(client.document.getElementById('accountState').textContent).toBe('No account');
  });

  it('never lets the browser keep the answer of the service', async () => {
    const client = openLogin({ session: 'marin' });
    await settle();
    // The page asks the service with the cookies of the browser, and the
    // service is the one that says that nothing may be kept.
    const asked = client.calls.find((call) => call.url.endsWith('/session'));
    expect(asked.options.credentials).toBe('same-origin');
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
