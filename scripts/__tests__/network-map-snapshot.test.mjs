import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(new URL('../network_map_snapshot.py', import.meta.url));
const tempDirs = [];
const canRunLinuxMock = process.platform === 'linux' && spawnSync('python3', ['--version']).status === 0;

afterEach(() => {
  for (const directory of tempDirs.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function runWithMockNetworkTools(extraArgs = []) {
  const directory = mkdtempSync(path.join(tmpdir(), 'vidix-network-map-test-'));
  tempDirs.push(directory);
  const calls = path.join(directory, 'calls');
  const nmcli = path.join(directory, 'nmcli');
  const ip = path.join(directory, 'ip');
  writeFileSync(nmcli, `#!/usr/bin/env bash
set -eu
printf 'nmcli %s\\n' "$*" >> "$NETMAP_CALLS"
case "$*" in
  *"device wifi list"*)
    printf '%s\\n' '*:Home\\:Office:WPA2:82' '*:Home\\:Office:WPA2:73' ':Guest Wi-Fi:--:55'
    ;;
  *"device status"*)
    printf '%s\\n' 'wlan0:wifi:connected' 'eth0:ethernet:connected'
    ;;
  *) echo "unexpected nmcli arguments: $*" >&2; exit 2 ;;
esac
`);
  writeFileSync(ip, `#!/usr/bin/env bash
set -eu
printf 'ip %s\\n' "$*" >> "$NETMAP_CALLS"
case "$*" in
  *"route show default"*)
    echo '[{"gateway":"192.168.1.1","dev":"wlan0"}]'
    ;;
  *"neigh show"*)
    echo '[{"dst":"192.168.1.1","state":["REACHABLE"]},{"dst":"192.168.1.25","state":["STALE"],"lladdr":"aa:bb:cc:dd:ee:ff"},{"dst":"192.168.1.99","state":["FAILED"]}]'
    ;;
  *) echo "unexpected ip arguments: $*" >&2; exit 2 ;;
esac
`);
  chmodSync(nmcli, 0o755);
  chmodSync(ip, 0o755);

  const result = spawnSync('python3', [helper, ...extraArgs], {
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      PATH: directory + path.delimiter + process.env.PATH,
      NETMAP_CALLS: calls,
    },
  });
  return {
    ...result,
    calls: readFileSync(calls, 'utf8'),
  };
}

describe('local Wi-Fi snapshot helper', () => {
  it.skipIf(!canRunLinuxMock)('exports all reported SSIDs and only the connected Wi-Fi neighbor cache', () => {
    const result = runWithMockNetworkTools(['--include-neighbors']);
    expect(result.status).toBe(0);
    const snapshot = JSON.parse(result.stdout);
    expect(snapshot.version).toBe(1);
    expect(snapshot.networks).toHaveLength(2);
    expect(snapshot.networks[0]).toMatchObject({
      ssid: 'Home:Office',
      security: 'WPA2',
      signalPercent: 82,
      connected: true,
      routerIp: '192.168.1.1',
      devices: [{
        name: 'Known neighbor 192.168.1.25',
        kind: 'other',
        ipAddress: '192.168.1.25',
        status: 'unknown',
      }],
    });
    expect(snapshot.networks[0].devices[0]).not.toHaveProperty('macAddress');
    expect(snapshot.networks[1]).toMatchObject({ ssid: 'Guest Wi-Fi', security: 'Open', connected: false });
    expect(result.calls).toContain('--rescan yes');
    expect(result.calls).toContain('ip -j route show default dev wlan0');
    expect(result.calls).toContain('ip -j neigh show dev wlan0');
    expect(result.calls).not.toMatch(/ping|nmap|arp-scan/i);
  });

  it.skipIf(!canRunLinuxMock)('does not read local device neighbors unless that option is explicitly requested', () => {
    const result = runWithMockNetworkTools();
    expect(result.status).toBe(0);
    const snapshot = JSON.parse(result.stdout);
    expect(snapshot.networks[0].devices).toEqual([]);
    expect(result.calls).not.toContain('device status');
    expect(result.calls).not.toContain('ip ');
  });
});
