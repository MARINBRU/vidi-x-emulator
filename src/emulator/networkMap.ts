export const NETWORK_MAP_STORAGE_KEY = 'vidix.network-map.v1';
export const NETWORK_MAP_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const NETWORK_MAP_MAX_NETWORKS = 256;
export const NETWORK_MAP_MAX_DEVICES = 512;

export type NetworkDeviceKind = 'pc' | 'phone' | 'server' | 'other';
export type NetworkDeviceStatus = 'online' | 'offline' | 'unknown';

export interface NetworkMapDevice {
  id: string;
  name: string;
  kind: NetworkDeviceKind;
  ipAddress?: string;
  status: NetworkDeviceStatus;
}

export interface NetworkMapWifi {
  id: string;
  ssid: string;
  security?: string;
  signalDbm?: number;
  signalPercent?: number;
  connected?: boolean;
  routerName?: string;
  routerIp?: string;
  devices: NetworkMapDevice[];
}

export interface NetworkMapSnapshot {
  version: 1;
  capturedAt?: string;
  networks: NetworkMapWifi[];
}

export const NETWORK_MAP_TEMPLATE = {
  version: 1,
  networks: [
    {
      ssid: 'Example Wi-Fi (replace this)',
      security: 'WPA2 (example)',
      signalDbm: -52,
      routerName: 'Example router',
      routerIp: '192.0.2.1',
      devices: [
        { name: 'Example PC (replace this)', kind: 'pc', ipAddress: '192.0.2.20', status: 'online' },
        { name: 'Example server (replace this)', kind: 'server', ipAddress: '192.0.2.30', status: 'unknown' },
      ],
    },
    {
      ssid: 'Example Guest Wi-Fi (replace this)',
      security: 'WPA2 (example)',
      signalDbm: -68,
      devices: [],
    },
  ],
} as const;

const MAX_LABEL_LENGTH = 96;
const MAX_IP_LENGTH = 64;
const MAX_DEVICES_PER_NETWORK = 128;

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function cleanText(value: unknown, maxLength = MAX_LABEL_LENGTH): string | undefined {
  if (typeof value !== 'string') return undefined;
  const result = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength);
  return result || undefined;
}

function readDeviceKind(value: unknown): NetworkDeviceKind {
  switch (value) {
    case 'pc':
    case 'computer':
    case 'laptop':
      return 'pc';
    case 'phone':
    case 'mobile':
      return 'phone';
    case 'server':
      return 'server';
    default:
      return 'other';
  }
}

function readDeviceStatus(value: unknown): NetworkDeviceStatus {
  return value === 'online' || value === 'offline' ? value : 'unknown';
}

/**
 * Validates and limits an imported, user-provided network snapshot. This only
 * parses data; it does not probe or connect to any network.
 */
export function parseNetworkMapSnapshot(value: unknown): NetworkMapSnapshot {
  const root = asRecord(value, 'Snapshot');
  if (root.version !== 1) {
    throw new Error('Unsupported snapshot version. The JSON template uses version 1.');
  }
  if (!Array.isArray(root.networks) || root.networks.length === 0) {
    throw new Error('Snapshot must contain at least one Wi-Fi network.');
  }
  if (root.networks.length > NETWORK_MAP_MAX_NETWORKS) {
    throw new Error(`Snapshot can contain at most ${NETWORK_MAP_MAX_NETWORKS} Wi-Fi networks.`);
  }

  let totalDevices = 0;
  const networks = root.networks.map((value, networkIndex): NetworkMapWifi => {
    const network = asRecord(value, `Network ${networkIndex + 1}`);
    const ssid = cleanText(network.ssid);
    if (!ssid) throw new Error(`Network ${networkIndex + 1} is missing an SSID.`);

    const rawDevices = network.devices === undefined ? [] : network.devices;
    if (!Array.isArray(rawDevices)) {
      throw new Error(`Devices for “${ssid}” must be an array.`);
    }
    if (rawDevices.length > MAX_DEVICES_PER_NETWORK) {
      throw new Error(`“${ssid}” can contain at most ${MAX_DEVICES_PER_NETWORK} device records.`);
    }
    totalDevices += rawDevices.length;
    if (totalDevices > NETWORK_MAP_MAX_DEVICES) {
      throw new Error(`Snapshot can contain at most ${NETWORK_MAP_MAX_DEVICES} device records.`);
    }

    const devices = rawDevices.map((rawDevice, deviceIndex): NetworkMapDevice => {
      const device = asRecord(rawDevice, `Device ${deviceIndex + 1} on “${ssid}”`);
      const name = cleanText(device.name);
      if (!name) throw new Error(`Device ${deviceIndex + 1} on “${ssid}” is missing a name.`);
      const ipAddress = cleanText(device.ipAddress ?? device.ip, MAX_IP_LENGTH);
      return {
        id: `wifi-${networkIndex}-device-${deviceIndex}`,
        name,
        kind: readDeviceKind(device.kind ?? device.type),
        ...(ipAddress ? { ipAddress } : {}),
        status: readDeviceStatus(device.status),
      };
    });

    const security = cleanText(network.security, 48);
    const routerName = cleanText(network.routerName, 64);
    const routerIp = cleanText(network.routerIp, MAX_IP_LENGTH);
    const signalDbm = typeof network.signalDbm === 'number' &&
      Number.isFinite(network.signalDbm) && network.signalDbm >= -120 && network.signalDbm <= 0
      ? network.signalDbm
      : undefined;
    const signalPercent = typeof network.signalPercent === 'number' &&
      Number.isFinite(network.signalPercent) && network.signalPercent >= 0 && network.signalPercent <= 100
      ? network.signalPercent
      : undefined;

    return {
      id: `wifi-${networkIndex}`,
      ssid,
      ...(security ? { security } : {}),
      ...(signalDbm !== undefined ? { signalDbm } : {}),
      ...(signalPercent !== undefined ? { signalPercent } : {}),
      ...(network.connected === true ? { connected: true } : {}),
      ...(routerName ? { routerName } : {}),
      ...(routerIp ? { routerIp } : {}),
      devices,
    };
  });

  const capturedAt = cleanText(root.capturedAt, 64);
  return {
    version: 1,
    ...(capturedAt ? { capturedAt } : {}),
    networks,
  };
}

export function loadNetworkMapSnapshot(): NetworkMapSnapshot | null {
  try {
    if (typeof window === 'undefined') return null;
    const stored = window.localStorage.getItem(NETWORK_MAP_STORAGE_KEY);
    return stored ? parseNetworkMapSnapshot(JSON.parse(stored)) : null;
  } catch {
    return null;
  }
}

export function saveNetworkMapSnapshot(snapshot: NetworkMapSnapshot): boolean {
  try {
    if (typeof window === 'undefined') return false;
    window.localStorage.setItem(NETWORK_MAP_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function clearNetworkMapSnapshot(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(NETWORK_MAP_STORAGE_KEY);
    }
  } catch {
    // Clearing the in-memory view still works if browser storage is unavailable.
  }
}

export function createDemoNetworkMapSnapshot(): NetworkMapSnapshot {
  return parseNetworkMapSnapshot({
    version: 1,
    networks: [
      {
        ssid: 'Studio-WiFi (example)',
        security: 'WPA2/WPA3 (example)',
        signalDbm: -43,
        routerName: 'Main router',
        routerIp: '192.0.2.1',
        devices: [
          { name: 'Editing PC', kind: 'pc', ipAddress: '192.0.2.20', status: 'online' },
          { name: 'Workshop laptop', kind: 'pc', ipAddress: '192.0.2.21', status: 'unknown' },
          { name: 'Media server', kind: 'server', ipAddress: '192.0.2.30', status: 'online' },
        ],
      },
      {
        ssid: 'Guest-WiFi (example)',
        security: 'WPA2 (example)',
        signalDbm: -67,
        routerName: 'Guest access point',
        routerIp: '192.0.2.129',
        devices: [],
      },
      {
        ssid: 'IoT-WiFi (example)',
        security: 'WPA2 (example)',
        signalDbm: -79,
        routerName: 'IoT access point',
        routerIp: '192.0.2.193',
        devices: [
          { name: 'Sensor hub', kind: 'other', ipAddress: '192.0.2.200', status: 'unknown' },
        ],
      },
    ],
  });
}
