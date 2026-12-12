import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const scriptDir = path.resolve(testDir, '..');
const repoRoot = path.resolve(scriptDir, '..');

const serverConf = path.join(scriptDir, 'nginx', 'server.conf');

const template = fs.readFileSync(serverConf, 'utf8');

/**
 * nginx ends a word at an opening brace.
 *
 * That is why a pattern with a repetition count has to be quoted. Without
 * the quotes the {8,128} is read as the start of a block, and nginx
 * refuses the whole configuration with an error about an unknown
 * directive. It is a mistake that is easy to make and hard to see, because
 * the configuration looks right.
 */
function unquotedBraces(text) {
  const problems = [];
  const lines = text.split('\n');

  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;

    // Take the quoted parts out, because a brace inside quotes is a normal
    // character.
    const withoutQuoted = line.replace(/"[^"]*"/g, ' ');

    for (const word of withoutQuoted.split(/\s+/)) {
      if (word.includes('{') && word !== '{') {
        problems.push({ line: index + 1, text: line, word });
      }
    }
  });

  return problems;
}

describe('the nginx configuration', () => {
  it('has no unquoted brace in any word', () => {
    const problems = unquotedBraces(template);
    expect(problems).toEqual([]);
  });

  it('quotes the pattern that counts the characters', () => {
    // The IndexNow key file has a name of a fixed length, and the pattern
    // that matches it counts the characters with {8,128}.
    expect(template).toMatch(/location\s+~\s+"[^"]*\{8,128\}[^"]*"/);
  });

  it('still matches the IndexNow key file at the root', () => {
    const match = template.match(/location\s+~\s+"([^"]+)"/);
    expect(match).not.toBeNull();

    const pattern = new RegExp(match[1]);

    // The key that the repository really uses.
    expect(pattern.test('/8fae16992210e4573dc63bc0f6996669.txt')).toBe(true);
    // A name that is too short.
    expect(pattern.test('/abc.txt')).toBe(false);
    // A name that is not shaped like a key.
    expect(pattern.test('/sitemap.xml')).toBe(false);
  });

  it('serves the key file as plain text', () => {
    // The location clears the type map and sets the type itself, so the
    // file is not served as XML.
    const location = template.slice(template.indexOf('location ~'));
    expect(location).toContain('types { }');
    expect(location).toContain('default_type text/plain;');
  });

  it('has the same configuration on the Pi and on the phone', () => {
    // Both machines use this one file, so the two cannot drift apart.
    // They both write it through the same helper, so even the way it is
    // written cannot drift apart.
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    const setupTermux = fs.readFileSync(path.join(repoRoot, 'setup-termux.sh'), 'utf8');
    const render = fs.readFileSync(path.join(repoRoot, 'scripts', 'nginx', 'render.sh'), 'utf8');

    expect(setup).toContain('scripts/nginx/render.sh');
    expect(setupTermux).toContain('scripts/nginx/render.sh');
    // The helper is the one that reads the template.
    expect(render).toContain('server.conf');
    expect(render).toContain('__LISTEN_PORT__');
    expect(render).toContain('__WEB_ROOT__');
    expect(render).toContain('__EXTRA_LISTEN__');
  });

  it('writes the same routes on the Pi and on the phone', () => {
    // The port and the web root are the only things that differ, so the
    // routes of the two have to be word for word the same.
    const render = path.join(repoRoot, 'scripts', 'nginx', 'render.sh');
    const routesOf = (port, extra, root) => {
      const result = spawnSync(
        'bash',
        ['-c', `source ${render} && vidix_render_nginx_server ${port} '${extra}' ${root}`],
        { encoding: 'utf8' },
      );
      expect(result.status).toBe(0);
      return result.stdout;
    };

    const pi = routesOf(80, '    listen 8080;\n    listen [::]:8080;', '/var/www/html');
    const phone = routesOf(8080, '', '/tmp/www');

    const routes = (text) => text.match(/location[^\{]*\{[\s\S]*?\n    \}/g) || [];
    expect(routes(pi)).toEqual(routes(phone));
    // The chess page is on both of them.
    expect(pi).toContain('location /chess/');
    expect(phone).toContain('location /chess/');
    // And the port is the only thing that is different.
    expect(pi).toContain('listen 80 default_server;');
    expect(phone).toContain('listen 8080 default_server;');
  });
});
