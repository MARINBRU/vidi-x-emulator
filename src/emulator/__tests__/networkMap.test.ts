// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearNetworkMapSnapshot,
  loadNetworkMapSnapshot,
  NETWORK_MAP_STORAGE_KEY,
  parseNetworkMapSnapshot,
  saveNetworkMapSnapshot,
} from '../networkMap';

const snapshot = {
  version: 1,
  capturedAt: '2026-10-28T12:00:00.000Z',
  networks: [
    {
      ssid: 'Home Wi-Fi',
      security: 'WPA2',
      signalDbm: -52,
      routerIp: '192.168.1.1',
      devices: [
        { name: 'Desktop', kind: 'pc', ipAddress: '192.168.1.25', status: 'online' },
      ],
    },
    { ssid: 'Guest Wi-Fi', devices: [] },
  ],
};

beforeEach(() => {
  window.localStorage.clear();
});

describe('local network-map snapshots', () => {
  it('normalizes every imported Wi-Fi network and its device records', () => {
    const parsed = parseNetworkMapSnapshot(snapshot);
    expect(parsed.networks).toHaveLength(2);
    expect(parsed.networks[0]).toMatchObject({
      id: 'wifi-0',
      ssid: 'Home Wi-Fi',
      security: 'WPA2',
      signalDbm: -52,
      routerIp: '192.168.1.1',
      devices: [{
        id: 'wifi-0-device-0',
        name: 'Desktop',
        kind: 'pc',
        ipAddress: '192.168.1.25',
        status: 'online',
      }],
    });
    expect(parsed.networks[1].devices).toEqual([]);
  });

  it('preserves local scanner signal strength and connected status', () => {
    const parsed = parseNetworkMapSnapshot({
      version: 1,
      networks: [{ ssid: 'Current Wi-Fi', signalPercent: 78, connected: true }],
    });
    expect(parsed.networks[0]).toMatchObject({ signalPercent: 78, connected: true });
  });

  it('limits labels and drops invalid optional signal/status details', () => {
    const parsed = parseNetworkMapSnapshot({
      version: 1,
      networks: [{
        ssid: `  ${'A'.repeat(120)}\n  `,
        signalDbm: 24,
        devices: [{ name: 'PC', kind: 'unknown', status: 'maybe', ip: `10.0.0.1${'x'.repeat(100)}` }],
      }],
    });
    expect(parsed.networks[0].ssid).toBe('A'.repeat(96));
    expect(parsed.networks[0].signalDbm).toBeUndefined();
    expect(parsed.networks[0].devices[0]).toMatchObject({ kind: 'other', status: 'unknown' });
    expect(parsed.networks[0].devices[0].ipAddress).toHaveLength(64);
  });

  it('rejects unsupported, empty, malformed, or oversized snapshots', () => {
    expect(() => parseNetworkMapSnapshot({ version: 2, networks: [] })).toThrow(/version 1/i);
    expect(() => parseNetworkMapSnapshot({ version: 1, networks: [] })).toThrow(/at least one/i);
    expect(() => parseNetworkMapSnapshot({ version: 1, networks: [{ devices: [] }] })).toThrow(/SSID/i);
    expect(() => parseNetworkMapSnapshot({
      version: 1,
      networks: Array.from({ length: 257 }, (_, index) => ({ ssid: `wifi-${index}` })),
    })).toThrow(/at most 256/i);
  });

  it('stores only normalized user-imported snapshots in browser local storage', () => {
    const parsed = parseNetworkMapSnapshot(snapshot);
    expect(saveNetworkMapSnapshot(parsed)).toBe(true);
    expect(window.localStorage.getItem(NETWORK_MAP_STORAGE_KEY)).toContain('Home Wi-Fi');
    expect(loadNetworkMapSnapshot()).toEqual(parsed);
    clearNetworkMapSnapshot();
    expect(window.localStorage.getItem(NETWORK_MAP_STORAGE_KEY)).toBeNull();
    expect(loadNetworkMapSnapshot()).toBeNull();
  });

  it('ignores corrupt stored data instead of breaking the page', () => {
    window.localStorage.setItem(NETWORK_MAP_STORAGE_KEY, '{not-json');
    expect(loadNetworkMapSnapshot()).toBeNull();
  });
});
