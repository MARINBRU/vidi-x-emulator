/*
 * The sign-in page.
 *
 * The page asks the sign-in service of the machine through the web server,
 * and the service holds the accounts. The service is at the same address as
 * the page, so the browser sends the session cookie with every request.
 *
 * The name of the account is also kept in this browser, so that the visitor
 * does not have to type it again. It is only the name: the password is
 * never kept anywhere.
 */

const API = '/login/api';
const ACCOUNT_KEY = 'vidix_account';

const form = document.getElementById('signinForm');
const accountInput = document.getElementById('account');
const passwordInput = document.getElementById('password');
const signedInBox = document.getElementById('signedIn');
const signedInName = document.getElementById('signedInName');
const signOutButton = document.getElementById('signOut');
const notice = document.getElementById('notice');
const accountState = document.getElementById('accountState');

/** Say something under the form. */
function say(text, kind = '') {
  notice.textContent = text;
  notice.className = 'notice ' + kind;
}

/** The name of the account this browser remembers, or an empty string. */
function rememberedAccount() {
  try {
    return window.localStorage.getItem(ACCOUNT_KEY) || '';
  } catch (error) {
    // A browser that keeps nothing is unusual, but it must not break the
    // page.
    return '';
  }
}

/** Keep the name of the account in this browser. */
function rememberAccount(name) {
  try {
    window.localStorage.setItem(ACCOUNT_KEY, name);
  } catch (error) {
    // The name is a convenience, so a browser that refuses to keep it is
    // not a reason to stop.
  }
}

/**
 * Ask the service something.
 *
 * The answer comes back as a piece of JSON. A service that is not there is
 * not an error of the page, so it is reported in words the visitor can read.
 */
async function ask(path, options = {}) {
  let response;
  try {
    response = await fetch(API + path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
  } catch (error) {
    return { ok: false, message: 'The sign-in service is not answering.' };
  }

  let body = {};
  try {
    body = await response.json();
  } catch (error) {
    body = {};
  }

  if (!response.ok && !body.message) {
    return { ok: false, message: 'The sign-in service answered with an error.' };
  }
  return { ok: response.ok && body.ok !== false, ...body };
}

/** Show who is signed in, and hide the form. */
function showSignedIn(account) {
  signedInName.textContent = account;
  signedInBox.hidden = false;
  form.hidden = true;
  accountState.textContent = 'Account: ' + account;
  accountState.className = 'account-state known';
}

/** Show the form again, for somebody who is not signed in. */
function showSignedOut() {
  signedInBox.hidden = true;
  form.hidden = false;
  accountState.textContent = 'No account';
  accountState.className = 'account-state';
}

/** Ask the service who is signed in, and show it. */
async function showSession() {
  const answer = await ask('/session');
  if (!answer.ok && answer.message) {
    say(answer.message, 'bad');
    return;
  }
  if (answer.account) {
    showSignedIn(answer.account);
  } else {
    showSignedOut();
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const account = accountInput.value.trim();
  const password = passwordInput.value;

  if (!account) {
    say('The account needs a name.', 'bad');
    accountInput.focus();
    return;
  }
  if (!password) {
    say('The password needs something in it.', 'bad');
    passwordInput.focus();
    return;
  }

  const answer = await ask('/sign-in', {
    method: 'POST',
    body: JSON.stringify({ account, password }),
  });

  // The password is not kept, whether the sign-in worked or not.
  passwordInput.value = '';

  if (!answer.ok) {
    say(answer.message || 'The account or the password is not right.', 'bad');
    return;
  }

  rememberAccount(answer.account || account);
  showSignedIn(answer.account || account);
  say('Signed in.', 'good');
});

signOutButton.addEventListener('click', async () => {
  const answer = await ask('/sign-out', { method: 'POST' });
  if (!answer.ok && answer.message) {
    say(answer.message, 'bad');
    return;
  }
  showSignedOut();
  say('Signed out.');
});

// A browser that still knows the name of the account shows it right away,
// so that the visitor does not have to type it again.
const known = rememberedAccount();
if (known) {
  accountInput.value = known;
}

showSession();
