/**
 * The accounts of the site, and the sessions of the people who are signed in.
 *
 * The store is one SQLite file. It lives on the machine that serves the
 * site, so on the phone it is inside the Termux prefix.
 *
 * A password is never written down. What is kept is a hash of it, made with
 * scrypt and a salt of its own, and the hash is all there is to compare a
 * password with. The sessions are the same: the cookie holds a random
 * number, and only a hash of that number is written down, so that a copy of
 * the database cannot be used to sign in as somebody.
 *
 * Usage:
 *   node accounts.mjs add <account>       # asks for the password twice
 *   node accounts.mjs list
 *   node accounts.mjs password <account>
 *   node accounts.mjs remove <account>
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// The SQLite module of Node is still marked as experimental, and it says so
// every time it is loaded. The warning is noise in the log of the service.
process.removeAllListeners('warning');
process.on('warning', (warning) => {
  if (warning.name === 'ExperimentalWarning' && /SQLite/i.test(warning.message)) return;
  console.warn(warning.stack || String(warning.message));
});

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch (error) {
  DatabaseSync = null;
}

/** The cost of the hashing. It is slow on purpose, and it is not cheap. */
const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 64 };
/** The memory the hashing is allowed to use. */
const SCRYPT_MAX_MEMORY = 64 * 1024 * 1024;
/** How long a session lasts. */
export const SESSION_DAYS = 30;
/** The shortest password that is accepted. */
export const MIN_PASSWORD_LENGTH = 8;
/** The longest account name that is accepted. */
export const MAX_ACCOUNT_LENGTH = 40;

/**
 * The file the database lives in.
 *
 * It can be told with LOGIN_DB. Otherwise it follows the machine: the
 * prefix of Termux on Android, and the usual place on Linux.
 */
export function defaultDatabasePath() {
  if (process.env.LOGIN_DB) return process.env.LOGIN_DB;
  const prefix = process.env.PREFIX || '';
  if (prefix.includes('/com.termux/files/usr')) {
    return path.join(prefix, 'var', 'lib', 'vidix', 'login.db');
  }
  return '/var/lib/vidix/login.db';
}

/**
 * The name an account is known by.
 *
 * The name is written down twice: once as it was typed, and once in small
 * letters, which is the one the accounts are looked up by. "Marin" and
 * "marin" are therefore the same account.
 */
export function normaliseAccount(name) {
  return String(name || '').trim().toLowerCase();
}

/** Whether a name may be used for an account at all. */
export function accountNameProblem(name) {
  const trimmed = String(name || '').trim();
  if (trimmed.length < 2) return 'The name of the account needs at least two letters.';
  if (trimmed.length > MAX_ACCOUNT_LENGTH) {
    return 'The name of the account may be at most ' + MAX_ACCOUNT_LENGTH + ' letters long.';
  }
  if (!/^[\p{L}\p{N} ._-]+$/u.test(trimmed)) {
    return 'The name of the account may hold letters, numbers, spaces, dots, dashes and underscores.';
  }
  return null;
}

/** Whether a password may be used at all. */
export function passwordProblem(password) {
  const value = String(password || '');
  if (value.length < MIN_PASSWORD_LENGTH) {
    return 'The password needs at least ' + MIN_PASSWORD_LENGTH + ' letters.';
  }
  if (value.length > 200) return 'The password is too long.';
  return null;
}

/** The hash of a password, with the salt and the cost that made it. */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keyLength, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: SCRYPT_MAX_MEMORY,
  });
  return [
    'scrypt',
    SCRYPT.N,
    SCRYPT.r,
    SCRYPT.p,
    salt.toString('base64'),
    hash.toString('base64'),
  ].join('$');
}

/**
 * Whether a password is the one a hash was made of.
 *
 * The comparison takes the same time whether the hash is of the password or
 * of something else, so that the answer does not say which it was.
 */
export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, salt, hash] = parts;
  let expected;
  try {
    expected = Buffer.from(hash, 'base64');
  } catch (error) {
    return false;
  }
  let actual;
  try {
    actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: SCRYPT_MAX_MEMORY,
    });
  } catch (error) {
    return false;
  }
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

/**
 * A hash of a value that is not a password.
 *
 * The session cookie holds a random number, and this is the hash of it that
 * is written down. A copy of the database is therefore no good to sign in
 * with.
 */
export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** A random number for a session cookie. */
export function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * The store itself.
 *
 * It holds the database and the statements that are used, so that the
 * server does not have to know any SQL.
 */
export class Store {
  constructor(database) {
    this.db = database;
  }

  /** Opens the store of a file, and makes sure the tables are there. */
  static open(file) {
    if (!DatabaseSync) {
      throw new Error(
        'This Node has no SQLite. The sign-in service needs Node 22.5 or newer. ' +
          'On the phone: pkg upgrade nodejs-lts'
      );
    }
    const folder = path.dirname(file);
    if (folder && !fs.existsSync(folder)) {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    }
    const database = new DatabaseSync(file);
    database.exec('PRAGMA journal_mode = WAL');
    database.exec('PRAGMA foreign_keys = ON');
    // The file holds the hashes of the passwords, so it belongs to the one
    // user that runs the service and to nobody else.
    try {
      fs.chmodSync(file, 0o600);
    } catch (error) {
      // A filesystem that does not allow it is not a reason to stop.
    }
    database.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        name       TEXT PRIMARY KEY,
        display    TEXT NOT NULL,
        salt       TEXT NOT NULL,
        hash       TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        account    TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_expires ON sessions (expires_at);
    `);
    return new Store(database);
  }

  close() {
    try {
      this.db.close();
    } catch (error) {
      // The database is closed already, which is what was wanted.
    }
  }

  /** Every account, with the date it was made. */
  listAccounts() {
    return this.db
      .prepare('SELECT name, display, created_at FROM accounts ORDER BY display COLLATE NOCASE')
      .all()
      .map((row) => ({ name: row.name, display: row.display, createdAt: row.created_at }));
  }

  /** The account of a name, or nothing when there is none. */
  findAccount(name) {
    const row = this.db
      .prepare('SELECT name, display, salt, hash, created_at FROM accounts WHERE name = ?')
      .get(normaliseAccount(name));
    if (!row) return null;
    return {
      name: row.name,
      display: row.display,
      salt: row.salt,
      hash: row.hash,
      createdAt: row.created_at,
    };
  }

  /**
   * Makes an account.
   *
   * The name is refused when it is already taken, so that an account is
   * never quietly replaced by another one.
   */
  createAccount(name, password) {
    const nameProblem = accountNameProblem(name);
    if (nameProblem) throw new Error(nameProblem);
    const passwordProblemText = passwordProblem(password);
    if (passwordProblemText) throw new Error(passwordProblemText);

    const key = normaliseAccount(name);
    if (this.findAccount(key)) {
      throw new Error('There is already an account with that name.');
    }
    const now = Date.now();
    // The salt is kept as text, but the hash is made with the bytes of it,
    // or the two would not agree later on.
    const saltBytes = crypto.randomBytes(16);
    const salt = saltBytes.toString('base64');
    const hash = crypto.scryptSync(password, saltBytes, SCRYPT.keyLength, {
      N: SCRYPT.N,
      r: SCRYPT.r,
      p: SCRYPT.p,
      maxmem: SCRYPT_MAX_MEMORY,
    });
    this.db
      .prepare(
        'INSERT INTO accounts (name, display, salt, hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(key, String(name).trim(), salt, hash.toString('base64'), now, now);
    return { name: key, display: String(name).trim(), createdAt: now };
  }

  /** Gives an account a new password. */
  setPassword(name, password) {
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    const account = this.findAccount(name);
    if (!account) throw new Error('There is no account with that name.');
    const saltBytes = crypto.randomBytes(16);
    const salt = saltBytes.toString('base64');
    const hash = crypto.scryptSync(password, saltBytes, SCRYPT.keyLength, {
      N: SCRYPT.N,
      r: SCRYPT.r,
      p: SCRYPT.p,
      maxmem: SCRYPT_MAX_MEMORY,
    });
    this.db
      .prepare('UPDATE accounts SET salt = ?, hash = ?, updated_at = ? WHERE name = ?')
      .run(salt, hash.toString('base64'), Date.now(), account.name);
    // The sessions of the account are taken away as well, so that a
    // password that was changed cannot be used from an old session.
    this.db.prepare('DELETE FROM sessions WHERE account = ?').run(account.name);
    return true;
  }

  /** Takes an account away, and its sessions with it. */
  removeAccount(name) {
    const account = this.findAccount(name);
    if (!account) return false;
    this.db.prepare('DELETE FROM sessions WHERE account = ?').run(account.name);
    this.db.prepare('DELETE FROM accounts WHERE name = ?').run(account.name);
    return true;
  }

  /**
   * Whether a password belongs to an account.
   *
   * The answer is the same for an account that is not there and for a
   * password that is wrong, so that the name of an account cannot be found
   * out by trying.
   */
  checkPassword(name, password) {
    const account = this.findAccount(name);
    if (!account) {
      // The same work is done anyway, so that a missing account takes as
      // long as a wrong password.
      crypto.scryptSync(String(password || ''), crypto.randomBytes(16), SCRYPT.keyLength, {
        N: SCRYPT.N,
        r: SCRYPT.r,
        p: SCRYPT.p,
        maxmem: SCRYPT_MAX_MEMORY,
      });
      return null;
    }
    const stored = ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, account.salt, account.hash].join('$');
    if (!verifyPassword(password, stored)) return null;
    return { name: account.name, display: account.display };
  }

  /** Makes a session and gives back the number that goes into the cookie. */
  createSession(name, days = SESSION_DAYS) {
    const token = newToken();
    const now = Date.now();
    const expires = now + days * 24 * 60 * 60 * 1000;
    this.db
      .prepare(
        'INSERT INTO sessions (token_hash, account, created_at, expires_at) VALUES (?, ?, ?, ?)'
      )
      .run(hashToken(token), name, now, expires);
    return { token, expiresAt: expires };
  }

  /** The account of a session, or nothing when the session is not good. */
  sessionForToken(token) {
    if (!token) return null;
    const row = this.db
      .prepare('SELECT account, expires_at FROM sessions WHERE token_hash = ?')
      .get(hashToken(token));
    if (!row) return null;
    if (row.expires_at <= Date.now()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
      return null;
    }
    const account = this.findAccount(row.account);
    if (!account) return null;
    return { name: account.name, display: account.display, expiresAt: row.expires_at };
  }

  /** Takes a session away. */
  deleteSession(token) {
    if (!token) return false;
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    return true;
  }

  /** Takes the sessions that have run out away. */
  purgeExpiredSessions() {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  }
}

/** The lines that came from the standard input, when there is no terminal. */
let linesFromInput = null;
/** The line that is used next. */
let nextLine = 0;

/**
 * Reads the standard input, when there is no terminal to read from.
 *
 * The lines are all read at once and handed out one by one, so that two
 * questions in a row get two different lines.
 */
function readInputLines() {
  if (!linesFromInput) {
    linesFromInput = new Promise((resolve) => {
      let buffer = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buffer += chunk;
      });
      process.stdin.on('end', () => {
        resolve(buffer.split('\n').map((line) => line.replace(/\r$/, '')));
      });
      process.stdin.resume();
    });
  }
  return linesFromInput;
}

/**
 * Reads a line from the terminal without showing what is typed.
 *
 * The password must not be shown while it is typed, and it must not end up
 * in the history of the shell either.
 */
async function askHidden(question) {
  const input = process.stdin;
  const output = process.stdout;

  if (!input.isTTY) {
    // Without a terminal the password comes from the standard input. It
    // is the way the tests use it.
    output.write(question);
    const lines = await readInputLines();
    const line = lines[nextLine] ?? '';
    nextLine += 1;
    return line;
  }

  return new Promise((resolve) => {

    output.write(question);
    const wasRaw = Boolean(input.isRaw);
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    let value = '';
    const onData = (char) => {
      if (char === '\r' || char === '\n' || char === '\u0004') {
        input.setRawMode(wasRaw);
        input.pause();
        input.removeListener('data', onData);
        output.write('\n');
        resolve(value);
        return;
      }
      if (char === '\u0003') {
        output.write('\n');
        process.exit(130);
      }
      if (char === '\u007f' || char === '\b') {
        value = value.slice(0, -1);
        return;
      }
      value += char;
    };
    input.on('data', onData);
  });
}

/** The command line of the accounts. */
async function runCli(argv) {
  const file = defaultDatabasePath();
  const store = Store.open(file);
  const command = argv[0] || 'list';

  try {
    try {
      await runCommand(store, command, argv);
    } catch (error) {
      // The message of the error is what the person needs. The stack of it
      // is not.
      console.error(error.message || String(error));
      process.exitCode = 1;
    }
  } finally {
    store.close();
  }
}

/** The commands of the command line. */
async function runCommand(store, command, argv) {
  if (command === 'list') {
    const accounts = store.listAccounts();
    if (!accounts.length) {
      console.log('There are no accounts yet.');
      console.log('Make one with: node accounts.mjs add <name>');
      return;
    }
    console.log('The accounts of ' + defaultDatabasePath() + ':');
    for (const account of accounts) {
      console.log(
        '  ' + account.display + '  (made ' + new Date(account.createdAt).toISOString().slice(0, 10) + ')'
      );
    }
    return;
  }

  if (command === 'add' || command === 'password') {
    const name = argv[1];
    if (!name) {
      console.error('Which account? Try: node accounts.mjs ' + command + ' <name>');
      process.exitCode = 2;
      return;
    }
    const password = await askHidden('Password: ');
    const again = await askHidden('Password again: ');
    if (password !== again) {
      console.error('The two passwords are not the same.');
      process.exitCode = 1;
      return;
    }
    if (command === 'add') {
      const account = store.createAccount(name, password);
      console.log('The account ' + account.display + ' is made.');
    } else {
      store.setPassword(name, password);
      console.log('The password of ' + name + ' is changed.');
    }
    return;
  }

  if (command === 'remove') {
    const name = argv[1];
    if (!name) {
      console.error('Which account? Try: node accounts.mjs remove <name>');
      process.exitCode = 2;
      return;
    }
    if (store.removeAccount(name)) {
      console.log('The account ' + name + ' is gone.');
    } else {
      console.error('There is no account with that name.');
      process.exitCode = 1;
    }
    return;
  }

  console.error('Unknown command: ' + command);
  console.error('The commands are: add, list, password, remove.');
  process.exitCode = 2;
}

// The command line only runs when this file is the one that was started.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli(process.argv.slice(2));
}
