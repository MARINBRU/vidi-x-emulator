#!/usr/bin/env node
/**
 * Receives a deploy hook and runs the deployment.
 *
 * The hook comes from GitHub, or from any other service that can send a POST
 * request. It runs the deploy script, so a push to the branch becomes a new
 * version of the site without anybody logging in.
 *
 * The listener binds to the loopback interface only. The Cloudflare Tunnel
 * or a reverse proxy is what exposes it, and the shared secret is checked
 * before anything is run.
 *
 * Usage: node scripts/deploy-webhook.mjs
 *
 * Environment:
 *   DEPLOY_HOOK_SECRET  The secret the request has to carry. Without it the
 *                        listener refuses every request.
 *   DEPLOY_HOOK_PORT     The port to listen on. Defaults to 3090.
 *   DEPLOY_HOOK_BRANCH   The branch that gets published. Defaults to main.
 *   DEPLOY_HOOK_REPO     Path to the repository. Defaults to the parent of
 *                        this script's directory.
 *   DEPLOY_HOOK_LOG      Where the log is written. Defaults to the repository
 *                        folder, so a failure can be read after the fact.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const PORT = Number(process.env.DEPLOY_HOOK_PORT || 3090);
const SECRET = process.env.DEPLOY_HOOK_SECRET || '';
const BRANCH = process.env.DEPLOY_HOOK_BRANCH || 'main';
const LOG_FILE = process.env.DEPLOY_HOOK_LOG || path.join(repoRoot, 'deploy.log');

// Only one deployment may run at a time. A second request while the first is
// still building has to wait, or the two would write to the same files.
let running = false;
let queued = false;

function log(message) {
  const line = '[' + new Date().toISOString() + '] ' + message + '\n';
  console.log(line.trimEnd());
  try {
    fs.appendFileSync(LOG_FILE, line);
  } catch {
    // A full or read-only disk must not stop the deployment itself.
  }
}

// GitHub sends the secret in this header. A plain form field is accepted too,
// because that is what a simpler sender tends to use.
function requestSecret(req, body) {
  const header = req.headers['x-hub-signature-256'] || req.headers['x-hub-signature'];
  if (typeof header === 'string' && header) {
    const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(body).digest('hex');
    // A timing safe comparison, so a wrong secret cannot be found by
    // measuring how long the check takes.
    const a = Buffer.from(expected);
    const b = Buffer.from(header);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    return false;
  }
  try {
    const parsed = new URLSearchParams(body);
    if (parsed.get('secret') === SECRET) return true;
  } catch {
    // Not a form body; fall through.
  }
  return false;
}

function runDeploy() {
  if (running) {
    queued = true;
    log('A deployment is already running. Another one was queued.');
    return;
  }
  running = true;
  log('Starting the deployment of branch ' + BRANCH + '.');

  const child = spawn('bash', [path.join(scriptDir, 'deploy.sh')], {
    cwd: repoRoot,
    env: { ...process.env, VIDIX_BRANCH: BRANCH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (chunk) => log(String(chunk).trimEnd()));
  child.stderr.on('data', (chunk) => log('ERROR: ' + String(chunk).trimEnd()));

  child.on('close', (code) => {
    running = false;
    if (code === 0) {
      log('The deployment finished.');
    } else {
      log('The deployment failed with exit code ' + code + '.');
    }
    if (queued) {
      queued = false;
      runDeploy();
    }
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, running }));
    return;
  }

  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'text/plain' });
    res.end('Only POST is accepted here.');
    return;
  }

  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    // A hook body is tiny. Anything larger is refused instead of buffered.
    if (size > 1024 * 1024) {
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');

    if (!SECRET) {
      log('A request was refused because DEPLOY_HOOK_SECRET is not set.');
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('The deploy hook is not configured.');
      return;
    }

    if (!requestSecret(req, body)) {
      log('A request with a wrong secret was refused.');
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      res.end('Wrong secret.');
      return;
    }

    log('A valid hook arrived. Deploying.');
    runDeploy();
    res.writeHead(202, { 'Content-Type': 'text/plain' });
    res.end('The deployment has started.');
  });
});

server.listen(PORT, '127.0.0.1', () => {
  log('The deploy hook is listening on 127.0.0.1:' + PORT + '.');
  if (!SECRET) {
    log('DEPLOY_HOOK_SECRET is not set, so every request will be refused.');
  }
});
