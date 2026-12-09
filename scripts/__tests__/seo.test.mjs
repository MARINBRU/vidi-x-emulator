import { describe, expect, it } from 'vitest';
import fs, { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildRobots, buildSitemap } from '../seo/build-sitemap.mjs';
import { buildPayload, isValidKey, readKey, submit } from '../seo/submit-indexnow.mjs';
import { PAGES, SITE_ORIGIN, allUrls } from '../seo/pages.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('SEO tooling', () => {
  it('lists every public page in the sitemap', () => {
    const sitemap = buildSitemap();
    expect(sitemap).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    for (const page of PAGES) {
      expect(sitemap).toContain('<loc>' + SITE_ORIGIN + page.path + '</loc>');
    }
    expect(sitemap.match(/<url>/g)).toHaveLength(PAGES.length);
  });

  it('gives every page a lastmod date in the sitemap format', () => {
    const sitemap = buildSitemap();
    const dates = sitemap.match(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g) || [];
    expect(dates).toHaveLength(PAGES.length);
    for (const date of dates) {
      expect(date).toMatch(/^<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>$/);
    }
  });

  it('points robots.txt at the sitemap and keeps the websocket paths out', () => {
    const robots = buildRobots();
    expect(robots).toContain('Sitemap: ' + SITE_ORIGIN + '/sitemap.xml');
    expect(robots).toContain('Disallow: /localshare/ws');
    expect(robots).toContain('Disallow: /textshare/ws');
    expect(robots).toContain('Allow: /');
  });

  it('does not separate bot groups, because that would drop the rules for them', () => {
    const robots = buildRobots();
    // A named group replaces the wildcard group for that bot, so the
    // disallow rules would stop applying to it.
    expect(robots).not.toContain('User-agent: Bingbot');
    expect(robots).not.toContain('User-agent: Googlebot');
    expect(robots.match(/User-agent:/g)).toHaveLength(1);
  });

  it('builds an IndexNow payload with the host, the key and every URL', () => {
    const urls = allUrls();
    const payload = buildPayload(urls, 'abcd1234abcd1234', SITE_ORIGIN + '/abcd1234abcd1234.txt');
    expect(payload.host).toBe('marinbrusic.from.hr');
    expect(payload.key).toBe('abcd1234abcd1234');
    expect(payload.keyLocation).toBe(SITE_ORIGIN + '/abcd1234abcd1234.txt');
    expect(payload.urlList).toEqual(urls);
    expect(payload.urlList).toContain(SITE_ORIGIN + '/htmlstudio/');
  });

  it('only accepts a key in the format the protocol allows', () => {
    expect(isValidKey('8fae16992210e4573dc63bc0f6996669')).toBe(true);
    expect(isValidKey('short')).toBe(false);
    expect(isValidKey('has spaces in it')).toBe(false);
    expect(isValidKey('')).toBe(false);
    expect(isValidKey(undefined)).toBe(false);
  });

  it('ships a usable key in the repository', () => {
    const key = readKey();
    expect(isValidKey(key)).toBe(true);
  });

  it('gives every page a canonical link that matches the sitemap', () => {
    for (const page of PAGES) {
      // The homepage has a page of its own, the others are real files.
      const file = page.path === '/' ? 'site/home.html' : page.sources[0];
      const html = fs.readFileSync(path.join(repoRoot, file), 'utf8');
      const canonical = html.match(/<link rel="canonical" href="([^"]+)"/);
      expect(canonical, file + ' needs a canonical link').toBeTruthy();
      expect(canonical[1], file + ' has the wrong canonical link').toBe(SITE_ORIGIN + page.path);
    }
  });

  it('lets the crawlers in on every page', () => {
    for (const page of PAGES) {
      const file = page.path === '/' ? 'site/home.html' : page.sources[0];
      const html = fs.readFileSync(path.join(repoRoot, file), 'utf8');
      expect(html, file + ' needs a robots meta tag').toContain('<meta name="robots" content="index, follow"');
    }
  });

  it('publishes the sitemap, the robots file and the key file at the site root', () => {
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    expect(setup).toContain('build-sitemap.mjs');
    expect(setup).toContain('/var/www/html/sitemap.xml');
    expect(setup).toContain('/var/www/html/robots.txt');
    expect(setup).toMatch(/\/var\/www\/html\/\$INDEXNOW_KEY\.txt/);
    // The key file is published by name, so the name has to come from the
    // key file itself and not from a hard coded value.
    expect(setup).toContain('scripts/seo/indexnow.key');
  });

  it('sends the IndexNow notification after the server is running', () => {
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    const notify = setup.indexOf('submit-indexnow.mjs');
    const nginx = setup.indexOf('systemctl restart nginx');
    expect(notify).toBeGreaterThan(-1);
    expect(nginx).toBeGreaterThan(-1);
    // The key has to be reachable before the notification goes out.
    expect(notify).toBeGreaterThan(nginx);
    // A failed ping must not stop the deploy.
    expect(setup).toMatch(/submit-indexnow\.mjs"\s*\|\|\s*true/);
  });

  it('publishes the Bing verification file when there is one', () => {
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    expect(setup).toContain('BingSiteAuth.xml');
  });

  it('serves the sitemap and the key file with the right content types', () => {
    // The nginx configuration is shared between the Raspberry Pi and the
    // phone, so it lives in its own file.
    const nginx = fs.readFileSync(path.join(repoRoot, 'scripts', 'nginx', 'server.conf'), 'utf8');
    expect(nginx).toContain('location = /sitemap.xml');
    expect(nginx).toContain('default_type application/xml;');
    expect(nginx).toContain('location = /robots.txt');
    expect(nginx).toContain('default_type text/plain;');
  });

  it('writes the files the site root needs when it runs', () => {
    const outDir = mkdtempSync(path.join(tmpdir(), 'vidix-seo-test-'));
    try {
      const result = spawnSync(
        process.execPath,
        [path.join(repoRoot, 'scripts/seo/build-sitemap.mjs'), outDir],
        { encoding: 'utf8', timeout: 20000 }
      );
      expect(result.status, result.stderr).toBe(0);

      const files = fs.readdirSync(outDir).sort();
      expect(files).toContain('robots.txt');
      expect(files).toContain('sitemap.xml');
      // The key file has to be there under the name of the key.
      expect(files).toContain(readKey() + '.txt');

      // The key file has to hold exactly the key, nothing else.
      expect(fs.readFileSync(path.join(outDir, readKey() + '.txt'), 'utf8')).toBe(readKey());

      // The sitemap has to be readable XML with one entry per page.
      const sitemap = fs.readFileSync(path.join(outDir, 'sitemap.xml'), 'utf8');
      expect(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
      expect(sitemap).toContain('</urlset>');
      expect(sitemap.match(/<url>/g)).toHaveLength(PAGES.length);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it('sends the payload to the IndexNow endpoint and reads the answer', async () => {
    const calls = [];
    const fakeFetch = async (url, options) => {
      calls.push({ url, options });
      return {
        status: 200,
        text: async () => '',
      };
    };
    const payload = buildPayload(allUrls(), readKey(), SITE_ORIGIN + '/' + readKey() + '.txt');
    const result = await submit(payload, fakeFetch);

    expect(result.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.indexnow.org/indexnow');
    expect(calls[0].options.method).toBe('POST');
    expect(calls[0].options.headers['Content-Type']).toContain('application/json');
    const body = JSON.parse(calls[0].options.body);
    expect(body.key).toBe(readKey());
    expect(body.host).toBe('marinbrusic.from.hr');
    expect(body.urlList).toHaveLength(PAGES.length);
  });

  it('reports a refused key instead of throwing', async () => {
    const fakeFetch = async () => ({
      status: 403,
      text: async () => 'Key mismatch',
    });
    const result = await submit(buildPayload(allUrls(), 'wrongkey00', SITE_ORIGIN + '/wrongkey00.txt'), fakeFetch);
    expect(result.status).toBe(403);
    expect(result.detail).toContain('Key mismatch');
  });
});
