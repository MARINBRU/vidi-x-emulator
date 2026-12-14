/*
 * The sign-in page.
 *
 * There is no account service behind the page yet, so an account cannot be
 * checked. The page does the honest thing instead of pretending: it keeps
 * the name of the account in this browser, it never keeps the password, and
 * it says plainly that nothing was checked. When there is a service to sign
 * in to, this is the place where its answer goes.
 */

const ACCOUNT_KEY = 'vidix_account';

const form = document.getElementById('signinForm');
const accountInput = document.getElementById('account');
const passwordInput = document.getElementById('password');
const forgetButton = document.getElementById('forget');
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

/** Take the name of the account out of this browser. */
function forgetAccount() {
  try {
    window.localStorage.removeItem(ACCOUNT_KEY);
  } catch (error) {
    // Nothing to do: there is nothing to forget then.
  }
}

/** Show in the header which account this browser holds. */
function showAccount(name) {
  if (name) {
    accountState.textContent = 'Account: ' + name;
    accountState.className = 'account-state known';
    forgetButton.hidden = false;
  } else {
    accountState.textContent = 'No account';
    accountState.className = 'account-state';
    forgetButton.hidden = true;
  }
}

form.addEventListener('submit', (event) => {
  // The page is static, so there is nowhere to send the form to. The
  // answer of the site stays in the browser.
  event.preventDefault();

  const name = accountInput.value.trim();
  const password = passwordInput.value;

  if (!name) {
    say('The account needs a name.', 'bad');
    accountInput.focus();
    return;
  }

  if (!password) {
    say('The password needs something in it.', 'bad');
    passwordInput.focus();
    return;
  }

  // The password is not kept and it is not sent anywhere. Only the name of
  // the account stays, in this browser.
  passwordInput.value = '';
  rememberAccount(name);
  showAccount(name);
  say(
    'Nothing was checked, because there is no account service yet. The name of the account ' +
      'is kept in this browser until there is something to check it against.',
    'good'
  );
});

forgetButton.addEventListener('click', () => {
  forgetAccount();
  accountInput.value = '';
  showAccount('');
  say('The name of the account is forgotten. The password was never kept.');
});

// A browser that still knows the account shows it right away, so that the
// visitor does not have to type the name again.
const known = rememberedAccount();
if (known) {
  accountInput.value = known;
  showAccount(known);
}
