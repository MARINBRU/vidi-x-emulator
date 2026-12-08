#!/usr/bin/env node
/**
 * Builds sitemap.xml and robots.txt for the site.
 *
 * The sitemap is the pull channel: every search engine reads it, including
 * Google. The "lastmod" of a page is the date of the last commit that
 * touched its sources, so it reflects a real content change instead of the
 * time the deploy happened.
 *
 * Usage: node scripts/seo/build-sitemap.mjs [output directory]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PAGES, SITE_ORIGIN, pageUrl } from './pages.mjs';
import { readKey, isValidKey, KEY_FILE } from './submit-indexnow.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');

function lastCommitDate(sources) {
  try {
    const output = execFileSync(
      'git',
      ['log', '-1', '--format=%cI', '--', ...sources],
      { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    return output || '';
  } catch {
    return '';
  }
}

function isoDate(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return new Date().toISOString().slice(0, 10);
  return date.toISOString().slice(0, 10);
}

export function buildSitemap(pages = PAGES, now = new Date()) {
  const entries = pages.map((page) => {
    const lastmod = isoDate(lastCommitDate(page.sources));
    return [
      '  <url>',
      `    <loc>${pageUrl(page)}</loc>`,
      `    <lastmod>${lastmod}</lastmod>`,
      `    <changefreq>monthly</changefreq>`,
      `    <priority>${page.priority || '0.5'}</priority>`,
      '  </url>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}

export function buildRobots(sitemapUrl = SITE_ORIGIN + '/sitemap.xml') {
  // A single wildcard group covers every crawler, Bingbot and Googlebot
  // included. Naming a bot separately would override the wildcard group
  // completely, so the rules below would stop applying to it.
  return [
    'User-agent: *',
    'Allow: /',
    '',
    '# The emulator, the sharing pages and the editor are all meant to be found.',
    '# The websocket endpoints carry no pages and are not worth crawling.',
    'Disallow: /localshare/ws',
    'Disallow: /textshare/ws',
    '',
    `Sitemap: ${sitemapUrl}`,
    '',
  ].join('\n');
}

function main() {
  const outDir = process.argv[2] || path.join(repoRoot, 'dist');
  fs.mkdirSync(outDir, { recursive: true });
  const sitemap = buildSitemap();
  const robots = buildRobots();
  fs.writeFileSync(path.join(outDir, 'sitemap.xml'), sitemap, 'utf8');
  fs.writeFileSync(path.join(outDir, 'robots.txt'), robots, 'utf8');
  console.log('Wrote sitemap.xml and robots.txt to ' + outDir);

  // The IndexNow key has to be reachable at the site root under its own name.
  const key = readKey();
  if (isValidKey(key)) {
    fs.writeFileSync(path.join(outDir, key + '.txt'), key, 'utf8');
    console.log('Wrote the IndexNow key file ' + key + '.txt to ' + outDir);
  } else {
    console.warn('No valid IndexNow key found. Write one to ' + KEY_FILE + ' to enable the push channel.');
  }
}

const isMain = process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
