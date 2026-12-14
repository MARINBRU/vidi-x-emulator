import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  Store,
  accountNameProblem,
  hashPassword,
  normaliseAccount,
  passwordProblem,
  verifyPassword,
} from '../accounts.mjs';

/**
 * The tests of the store of the accounts.
 *
 * The store is what keeps the accounts and the sessions. Two things have to
 * hold for it: a password is never written down, and a session cannot be
 * used unless the number of the cookie belongs to it.
 */

const stores = [];
const folders = [];

afterEach(() => {
  for (const store of stores) store.close();
  stores.length = 0;
  for (const folder of folders) fs.rmSync(folder, { recursive: true, force: true });
  folders.length = 0;
});

/** A store in a folder of its own. */
function openStore() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vidix-login-'));
  folders.push(folder);
  const store = Store.open(path.join(folder, 'login.db'));
  stores.push(store);
  return { store, folder };
}

describe('the names of the accounts', () => {
  it('are looked up in small letters', () => {
    // "Marin" and "marin" are the same account, so that a name cannot be
    // taken twice by writing it in another way.
    expect(normaliseAccount('Marin')).toBe('marin');
    expect(normaliseAccount('  Marin  ')).toBe('marin');
  });

  it('are checked before they are used', () => {
    expect(accountNameProblem('marin')).toBeNull();
    expect(accountNameProblem('Marin Brusic')).toBeNull();
    expect(accountNameProblem('a')).toContain('at least two');
    expect(accountNameProblem('x'.repeat(41))).toContain('at most');
    expect(accountNameProblem('marin<script>')).toContain('may hold letters');
  });

  it('need a password of a decent length', () => {
    expect(passwordProblem('longenough')).toBeNull();
    expect(passwordProblem('short')).toContain('at least 8');
    expect(passwordProblem('x'.repeat(201))).toContain('too long');
  });
});

describe('the passwords', () => {
  it('are never written down', () => {
    const { store } = openStore();
    store.createAccount('marin', 'a-good-password');

    const row = store.findAccount('marin');
    // What is kept is the hash, with the salt and the cost that made it.
    expect(row.hash).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(row.salt).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(JSON.stringify(row)).not.toContain('a-good-password');
  });

  it('are checked with scrypt', () => {
    const stored = hashPassword('a-good-password');
    expect(stored.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(verifyPassword('a-good-password', stored)).toBe(true);
    expect(verifyPassword('a-good-passwore', stored)).toBe(false);
    expect(verifyPassword('', stored)).toBe(false);
  });

  it('use a salt of their own', () => {
    // Two accounts with the same password must not have the same hash,
    // or one of them could be found by the other.
    const first = hashPassword('a-good-password');
    const second = hashPassword('a-good-password');
    expect(first).not.toBe(second);
    expect(verifyPassword('a-good-password', second)).toBe(true);
  });
});

describe('the accounts', () => {
  it('are made, listed and taken away', () => {
    const { store } = openStore();
    store.createAccount('marin', 'a-good-password');
    store.createAccount('ana', 'another-password');

    expect(store.listAccounts().map((a) => a.display)).toEqual(['ana', 'marin']);
    expect(store.removeAccount('ana')).toBe(true);
    expect(store.listAccounts().map((a) => a.display)).toEqual(['marin']);
    expect(store.removeAccount('ana')).toBe(false);
  });

  it('cannot be made twice', () => {
    const { store } = openStore();
    store.createAccount('marin', 'a-good-password');
    expect(() => store.createAccount('Marin', 'another-password')).toThrow(/already an account/);
  });

  it('keep the name as it was written', () => {
    const { store } = openStore();
    store.createAccount('Marin', 'a-good-password');
    expect(store.findAccount('marin').display).toBe('Marin');
  });

  it('tell a right password from a wrong one', () => {
    const { store } = openStore();
    store.createAccount('marin', 'a-good-password');
    expect(store.checkPassword('marin', 'a-good-password')).not.toBeNull();
    expect(store.checkPassword('marin', 'a-wrong-password')).toBeNull();
    // An account that is not there is the same as a wrong password, so
    // that the answer does not say which it was.
    expect(store.checkPassword('nobody', 'a-good-password')).toBeNull();
  });

  it('get a new password, and lose their sessions', () => {
    const { store } = openStore();
    store.createAccount('marin', 'a-good-password');
    const session = store.createSession('marin');

    store.setPassword('marin', 'a-new-password');
    expect(store.checkPassword('marin', 'a-good-password')).toBeNull();
    expect(store.checkPassword('marin', 'a-new-password')).not.toBeNull();
    // The old session cannot be used any more.
    expect(store.sessionForToken(session.token)).toBeNull();
  });
});

describe('the sessions', () => {
  it('are found by the number of the cookie', () => {
    const { store } = openStore();
    store.createAccount('marin', 'a-good-password');
    const session = store.createSession('marin');

    const found = store.sessionForToken(session.token);
    expect(found.name).toBe('marin');
    expect(found.display).toBe('marin');
  });

  it('are not found by anything else', () => {
    const { store } = openStore();
    store.createAccount('marin', 'a-good-password');
    const session = store.createSession('marin');

    expect(store.sessionForToken('something-else')).toBeNull();
    expect(store.sessionForToken('')).toBeNull();
    expect(store.sessionForToken(undefined)).toBeNull();
  });

  it('are taken away when they are used up', () => {
    const { store } = openStore();
    store.createAccount('marin', 'a-good-password');
    const session = store.createSession('marin');
    expect(store.sessionForToken(session.token)).not.toBeNull();
    store.deleteSession(session.token);
    expect(store.sessionForToken(session.token)).toBeNull();
  });

  it('do not keep the number of the cookie in the database', () => {
    const { store, folder } = openStore();
    store.createAccount('marin', 'a-good-password');
    const session = store.createSession('marin');
    store.close();
    stores.length = 0;

    // The number itself is not in the file, only a hash of it.
    const bytes = fs.readFileSync(path.join(folder, 'login.db'));
    expect(bytes.includes(Buffer.from(session.token))).toBe(false);
  });
});

describe('the database', () => {
  it('is one file that nobody else may read', () => {
    const { store, folder } = openStore();
    store.createAccount('marin', 'a-good-password');
    const file = path.join(folder, 'login.db');
    expect(fs.existsSync(file)).toBe(true);
    // The mode of the file says who may read it.
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('is not a secret of its own', () => {
    // The password of an account is nowhere in the file, not even in a
    // form that could be read back.
    const { store, folder } = openStore();
    store.createAccount('marin', 'a-good-password');
    store.close();
    stores.length = 0;

    const bytes = fs.readFileSync(path.join(folder, 'login.db'));
    expect(bytes.includes(Buffer.from('a-good-password'))).toBe(false);
  });
});
