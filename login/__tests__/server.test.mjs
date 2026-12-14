import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../accounts.mjs';

/**
 * The tests of the sign-in service.
 *
 * The service is started as it is started on the machine: as a program of
 * its own, with a database of its own, listening on a port of its own. The
 * tests speak to it over HTTP, the way the web server does.
 */

const servicePath = fileURLToPath(new URL('../server.mjs', import.meta.url));

let folder;
let dbFile;
let child;
let base;
let output = '';

/** A port that nothing listens on. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Starts the service and waits until it answers. */
async function startService() {
  const port = await freePort();
  dbFile = path.join(folder, 'login.db');
  child = spawn(process.execPath, [servicePath], {
    env: {
      ...process.env,
      LOGIN_HOST: '127.0.0.1',
      LOGIN_PORT: String(port),
      LOGIN_DB: dbFile,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });

  base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(base + '/login/api/health');
      if (response.ok) return;
    } catch (error) {
      // The service is not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The sign-in service did not start:\n' + output);
}

beforeAll(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vidix-login-service-'));
  await startService();
});

afterEach(async () => {
  // The accounts are made anew for every test, so that one test cannot
  // change what another one finds.
  const store = Store.open(dbFile);
  for (const account of store.listAccounts()) store.removeAccount(account.name);
  store.close();
});

afterAll(async () => {
  if (child) {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.on('exit', resolve));
  }
  fs.rmSync(folder, { recursive: true, force: true });
});

/** Makes an account in the database of the service. */
function makeAccount(name, password) {
  const store = Store.open(dbFile);
  store.createAccount(name, password);
  store.close();
}

/** The cookie of an answer, without the parts that are not the cookie. */
function cookieOf(response) {
  const header = response.headers.get('set-cookie') || '';
  return header.split(';')[0];
}

describe('the sign-in service', () => {
  it('answers that it is up', async () => {
    const response = await fetch(base + '/login/api/health');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
  });

  it('listens on the loopback interface of the machine and nowhere else', async () => {
    // The service holds the accounts, so it must not be reachable from
    // outside the machine. The web server is the only way in.
    expect(output).toContain('listening on 127.0.0.1:');
  });

  it('answers nothing but the requests of the page', async () => {
    const response = await fetch(base + '/');
    expect(response.status).toBe(404);
    const other = await fetch(base + '/login/api/nothing');
    expect(other.status).toBe(404);
  });

  it('never lets a browser keep its answer', async () => {
    const response = await fetch(base + '/login/api/session');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('signs a visitor in with the right password', async () => {
    makeAccount('marin', 'a-good-password');
    const response = await fetch(base + '/login/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: 'marin', password: 'a-good-password' }),
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.account).toBe('marin');

    // The cookie holds the session, and the browser may not read it or
    // send it to another address.
    const header = response.headers.get('set-cookie');
    expect(header).toContain('vidix_session=');
    expect(header).toContain('HttpOnly');
    expect(header).toContain('SameSite=Lax');
    expect(header).toContain('Path=/');
  });

  it('says the same for a wrong password and for an account that is not there', async () => {
    makeAccount('marin', 'a-good-password');
    const wrong = await fetch(base + '/login/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: 'marin', password: 'a-wrong-password' }),
    });
    const missing = await fetch(base + '/login/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: 'nobody', password: 'a-good-password' }),
    });

    expect(wrong.status).toBe(401);
    expect(missing.status).toBe(401);
    // The same words, so that the answer does not say which it was.
    expect((await wrong.json()).message).toBe((await missing.json()).message);
    // And no cookie for either of them.
    expect(wrong.headers.get('set-cookie')).toBeNull();
  });

  it('needs both an account and a password', async () => {
    const response = await fetch(base + '/login/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: 'marin' }),
    });
    expect(response.status).toBe(400);
  });

  it('knows who is signed in', async () => {
    makeAccount('marin', 'a-good-password');
    const signIn = await fetch(base + '/login/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: 'marin', password: 'a-good-password' }),
    });
    const cookie = cookieOf(signIn);

    const session = await fetch(base + '/login/api/session', { headers: { Cookie: cookie } });
    const body = await session.json();
    expect(body.account).toBe('marin');

    // Nobody is signed in without the cookie.
    const anonymous = await fetch(base + '/login/api/session');
    expect((await anonymous.json()).account).toBeNull();
  });

  it('signs a visitor out', async () => {
    makeAccount('marin', 'a-good-password');
    const signIn = await fetch(base + '/login/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: 'marin', password: 'a-good-password' }),
    });
    const cookie = cookieOf(signIn);

    const signOut = await fetch(base + '/login/api/sign-out', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(signOut.status).toBe(200);
    expect(signOut.headers.get('set-cookie')).toContain('Max-Age=0');

    // The session is gone, so the cookie is worth nothing any more.
    const session = await fetch(base + '/login/api/session', { headers: { Cookie: cookie } });
    expect((await session.json()).account).toBeNull();
  });

  it('refuses a request that came from another address', async () => {
    // Otherwise a page on another site could make the browser of a visitor
    // sign in or sign out.
    const response = await fetch(base + '/login/api/sign-out', {
      method: 'POST',
      headers: { Origin: 'https://somewhere-else.example' },
    });
    expect(response.status).toBe(403);
  });

  it('takes a request from the site itself', async () => {
    const response = await fetch(base + '/login/api/sign-out', {
      method: 'POST',
      headers: { Origin: base, Host: '127.0.0.1' },
    });
    expect(response.status).toBe(200);
  });

  it('turns an address away after too many wrong passwords', async () => {
    // A guess costs the machine something, so there is a limit to it.
    const other = await freePort();
    const otherDb = path.join(folder, 'rate.db');
    const otherChild = spawn(process.execPath, [servicePath], {
      env: { ...process.env, LOGIN_HOST: '127.0.0.1', LOGIN_PORT: String(other), LOGIN_DB: otherDb },
      stdio: 'ignore',
    });
    const otherBase = `http://127.0.0.1:${other}`;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        if ((await fetch(otherBase + '/login/api/health')).ok) break;
      } catch (error) {
        // Not up yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    try {
      let last = null;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        last = await fetch(otherBase + '/login/api/sign-in', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: 'marin', password: 'wrong' }),
        });
      }
      expect(last.status).toBe(429);
      expect(last.headers.get('retry-after')).toBeTruthy();
    } finally {
      otherChild.kill('SIGTERM');
      fs.rmSync(otherDb, { force: true });
    }
  });

  it('writes the password nowhere', async () => {
    makeAccount('marin', 'a-good-password');
    const bytes = fs.readFileSync(dbFile);
    expect(bytes.includes(Buffer.from('a-good-password'))).toBe(false);
  });
});
