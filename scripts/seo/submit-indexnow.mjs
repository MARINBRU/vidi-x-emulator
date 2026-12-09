#!/usr/bin/env node
/**
 * Tells the IndexNow participants that pages changed.
 *
 * IndexNow is the push channel that reaches Bing, Yandex, Naver, Seznam and
 * Yep. Google does not take part in the protocol, so Google keeps relying on
 * the sitemap; both are needed.
 *
 * The key proves ownership of the host: the same key has to be published at
 * the site root. The key is not a secret in the usual sense, it is a public
 * file that proves ownership, so it is kept in the repository and stays the
 * same across deploys.
 *
 * Usage: node scripts/seo/submit-indexnow.mjs
 *
 * Environment:
 *   INDEXNOW_KEY     Use this key instead of the one in the repository.
 *   INDEXNOW_DRYRUN  Set to 1 to print the request without sending it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_ORIGIN, allUrls } from './pages.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');
const ENDPOINT = 'https://api.indexnow.org/indexnow';
export const KEY_FILE = path.join(scriptDir, 'indexnow.key');

// The key has to be 8 to 128 characters of letters, digits and dashes.
export function isValidKey(key) {
  return typeof key === 'string' && /^[A-Za-z0-9-]{8,128}$/.test(key.trim());
}

export function readKey() {
  const fromEnv = (process.env.INDEXNOW_KEY || '').trim();
  if (fromEnv) return fromEnv;
  try {
    return fs.readFileSync(KEY_FILE, 'utf8').trim();
  } catch {
    return '';
  }
}

export function buildPayload(urls, key, keyLocation) {
  return {
    host: new URL(SITE_ORIGIN).host,
    key,
    keyLocation,
    urlList: urls,
  };
}

export async function submit(payload, fetchImpl = fetch) {
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });
  let detail = '';
  try { detail = (await response.text()).slice(0, 300); } catch { /* The body is optional. */ }
  return { status: response.status, detail };
}

function main() {
  const key = readKey();
  if (!isValidKey(key)) {
    console.warn('No valid IndexNow key found. Write one to ' + KEY_FILE + ' to enable the push channel.');
    return;
  }
  const keyLocation = SITE_ORIGIN + '/' + key + '.txt';
  const payload = buildPayload(allUrls(), key, keyLocation);

  if (process.env.INDEXNOW_DRYRUN === '1') {
    console.log('Dry run, not sending. Payload:');
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  submit(payload)
    .then((result) => {
      if (result.status === 200 || result.status === 202) {
        console.log('IndexNow accepted the submission (HTTP ' + result.status + ').');
      } else if (result.status === 403) {
        console.warn('IndexNow refused the key (HTTP 403). Check that ' + keyLocation + ' is reachable.');
      } else if (result.status === 429) {
        console.warn('IndexNow is rate limiting (HTTP 429). Wait before sending again.');
      } else {
        console.warn('IndexNow replied with HTTP ' + result.status + '. ' + result.detail);
      }
    })
    .catch((error) => {
      // A failed ping must never break the deploy.
      console.warn('Could not reach the IndexNow endpoint: ' + (error && error.message ? error.message : error));
    });
}

const isMain = process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
