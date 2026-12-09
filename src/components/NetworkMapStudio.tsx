import React, { ChangeEvent, useMemo, useRef, useState } from 'react';
import networkMapLinuxHelper from '../../scripts/network_map_snapshot.py?raw';
import {
  Box,
  Download,
  Info,
  Monitor,
  Router,
  Search,
  Server,
  Smartphone,
  Trash2,
  Upload,
  Wifi,
} from 'lucide-react';
import {
  clearNetworkMapSnapshot,
  createDemoNetworkMapSnapshot,
  loadNetworkMapSnapshot,
  NETWORK_MAP_MAX_FILE_BYTES,
  NETWORK_MAP_TEMPLATE,
  NetworkDeviceKind,
  NetworkMapDevice,
  NetworkMapSnapshot,
  NetworkMapWifi,
  parseNetworkMapSnapshot,
  saveNetworkMapSnapshot,
} from '../emulator/networkMap';

function formatSignal(network: NetworkMapWifi): string {
  if (network.signalDbm !== undefined) return `${network.signalDbm} dBm`;
  if (network.signalPercent !== undefined) return `Signal ${network.signalPercent}%`;
  return 'Signal not reported';
}

function deviceIcon(kind: NetworkDeviceKind) {
  switch (kind) {
    case 'pc': return Monitor;
    case 'phone': return Smartphone;
    case 'server': return Server;
    default: return Box;
  }
}

function downloadText(filename: string, contents: string, type: string): void {
  const blob = new Blob([contents], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadJson(filename: string, contents: unknown): void {
  downloadText(filename, JSON.stringify(contents, null, 2), 'application/json;charset=utf-8');
}

function DeviceNode({ device }: { device: NetworkMapDevice }) {
  const Icon = deviceIcon(device.kind);
  const statusLabel = device.status === 'online'
    ? 'Reported online'
    : device.status === 'offline'
      ? 'Reported offline'
      : 'Status unknown';

  return (
    <li className="network-map-device">
      <div className="flex items-start gap-3 min-w-0">
        <div className="w-9 h-9 shrink-0 flex items-center justify-center border border-zinc-700 bg-[#171719] text-zinc-300">
          <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-2 h-2 rounded-full shrink-0 ${device.status === 'online' ? 'bg-emerald-500' : device.status === 'offline' ? 'bg-zinc-600' : 'bg-amber-500'}`} aria-hidden="true" />
            <p className="text-sm font-medium text-zinc-100 truncate" title={device.name}>{device.name}</p>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">
            {device.ipAddress ? <code>{device.ipAddress}</code> : 'IP not reported'}
            <span className="mx-1.5">·</span>{statusLabel}
          </p>
        </div>
      </div>
    </li>
  );
}

function WifiNetworkCard({ network }: { network: NetworkMapSnapshot['networks'][number] }) {
  return (
    <article className="border border-zinc-800 bg-[#1c1c1f] min-w-0" aria-label={`Wi-Fi network ${network.ssid}`}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 shrink-0 flex items-center justify-center border border-zinc-700 bg-[#171719] text-zinc-300">
            <Wifi size={18} strokeWidth={1.7} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-zinc-100 break-words">{network.ssid}</h2>
            <p className="mt-1 text-[11px] text-zinc-500">
              {network.security || 'Security not reported'}
              <span className="mx-1.5">·</span>{formatSignal(network)}
              {network.connected && <span className="ml-2 border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-300">Connected</span>}
            </p>
          </div>
        </div>
      </header>

      <div className="p-4 sm:p-5">
        <div className="network-map-router-node mx-auto w-full max-w-sm border border-zinc-700 bg-[#171719] p-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 shrink-0 flex items-center justify-center border border-zinc-700 bg-[#202024] text-zinc-200">
              <Router size={20} strokeWidth={1.7} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-zinc-500">Router / access point</p>
              <p className="mt-0.5 text-sm font-medium text-zinc-100 truncate">
                {network.routerName || 'Wi-Fi router'}
              </p>
              {network.routerIp && <p className="text-[11px] font-mono text-zinc-500">{network.routerIp}</p>}
            </div>
          </div>
        </div>

        {network.devices.length > 0 ? (
          <>
            <div className="network-map-trunk mx-auto" aria-hidden="true" />
            <ul className={`network-map-device-grid list-none p-0 m-0${network.devices.length === 1 ? ' is-single' : ''}`} aria-label={`Devices listed for ${network.ssid}`}>
              {network.devices.map((device) => <DeviceNode key={device.id} device={device} />)}
            </ul>
          </>
        ) : (
          <p className="mt-4 border-t border-dashed border-zinc-800 pt-3 text-center text-xs text-zinc-500">
            No device records were included for this Wi-Fi network.
          </p>
        )}
      </div>
    </article>
  );
}

export const NetworkMapStudio: React.FC = () => {
  const fileInput = useRef<HTMLInputElement>(null);
  const [snapshot, setSnapshot] = useState<NetworkMapSnapshot | null>(() => loadNetworkMapSnapshot());
  const [isDemo, setIsDemo] = useState(false);
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const matchingNetworks = useMemo(() => {
    if (!snapshot) return [];
    const term = filter.trim().toLocaleLowerCase();
    if (!term) return snapshot.networks;
    return snapshot.networks.filter((network) =>
      [
        network.ssid,
        network.security,
        network.routerName,
        network.routerIp,
        ...network.devices.flatMap((device) => [device.name, device.ipAddress]),
      ].some((value) => value?.toLocaleLowerCase().includes(term))
    );
  }, [snapshot, filter]);

  const totalDevices = snapshot?.networks.reduce((sum, network) => sum + network.devices.length, 0) ?? 0;
  const capturedAt = snapshot?.capturedAt && Number.isFinite(Date.parse(snapshot.capturedAt))
    ? new Date(snapshot.capturedAt).toLocaleString()
    : null;

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setMessage('');
    setError('');

    if (file.size > NETWORK_MAP_MAX_FILE_BYTES) {
      setError('Snapshot is too large. Choose a JSON file smaller than 2 MiB.');
      return;
    }

    try {
      const parsed = parseNetworkMapSnapshot(JSON.parse(await file.text()));
      const nextSnapshot = {
        ...parsed,
        capturedAt: parsed.capturedAt || new Date().toISOString(),
      };
      setSnapshot(nextSnapshot);
      setIsDemo(false);
      setFilter('');
      const deviceCount = parsed.networks.reduce((sum, network) => sum + network.devices.length, 0);
      const saved = saveNetworkMapSnapshot(nextSnapshot);
      setMessage(saved
        ? `Imported ${parsed.networks.length} Wi-Fi network${parsed.networks.length === 1 ? '' : 's'} and ${deviceCount} device record${deviceCount === 1 ? '' : 's'}. Saved in this browser only.`
        : 'Snapshot loaded for this page, but browser storage is unavailable.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not read that network snapshot.');
    }
  };

  const handleLoadDemo = () => {
    setSnapshot(createDemoNetworkMapSnapshot());
    setIsDemo(true);
    setFilter('');
    setError('');
    setMessage('Example layout loaded. This is not a scan of your Wi-Fi.');
  };

  const handleClear = () => {
    clearNetworkMapSnapshot();
    setSnapshot(null);
    setIsDemo(false);
    setFilter('');
    setError('');
    setMessage('Network map data cleared from this browser.');
  };

  return (
    <div className="flex-1 min-h-full bg-[#161618] text-zinc-200 font-sans">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 pb-4">
          <div>
            <h1 className="text-lg font-semibold text-zinc-100">Network Map</h1>
            <p className="mt-1 text-xs text-zinc-400">2D view of Wi-Fi networks, routers, and listed devices</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              onChange={handleImport}
              className="hidden"
              aria-label="Import network snapshot JSON"
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="inline-flex items-center gap-2 px-3 py-2 border border-zinc-600 bg-zinc-200 text-zinc-900 hover:bg-white text-xs font-medium cursor-pointer"
            >
              <Upload size={15} aria-hidden="true" /> Import snapshot
            </button>
            <button
              type="button"
              onClick={() => downloadJson('network-map-template.json', NETWORK_MAP_TEMPLATE)}
              className="inline-flex items-center gap-2 px-3 py-2 border border-zinc-700 bg-[#222226] hover:bg-[#2c2c32] text-zinc-200 text-xs cursor-pointer"
            >
              <Download size={15} aria-hidden="true" /> JSON template
            </button>
            <button
              type="button"
              onClick={() => downloadText('network_map_snapshot.py', networkMapLinuxHelper, 'text/x-python;charset=utf-8')}
              className="inline-flex items-center gap-2 px-3 py-2 border border-zinc-700 bg-[#222226] hover:bg-[#2c2c32] text-zinc-200 text-xs cursor-pointer"
              title="For a Linux PC with NetworkManager and a Wi-Fi adapter"
            >
              <Download size={15} aria-hidden="true" /> Download Linux helper
            </button>
            <button
              type="button"
              onClick={handleLoadDemo}
              className="px-3 py-2 border border-zinc-700 bg-[#222226] hover:bg-[#2c2c32] text-zinc-200 text-xs cursor-pointer"
            >
              Load example
            </button>
            {snapshot && (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center gap-2 px-3 py-2 border border-zinc-800 bg-[#1c1c1f] hover:bg-[#29292d] text-zinc-400 hover:text-zinc-200 text-xs cursor-pointer"
              >
                <Trash2 size={14} aria-hidden="true" /> Clear map
              </button>
            )}
          </div>
        </header>

        <section className="flex items-start gap-3 border border-zinc-800 bg-[#1c1c1f] p-3.5" aria-label="Network map data limitations">
          <Info size={16} className="mt-0.5 shrink-0 text-zinc-400" aria-hidden="true" />
          <div className="text-xs leading-relaxed text-zinc-400">
            <p className="font-medium text-zinc-200">The web page itself cannot access Wi-Fi scan APIs.</p>
            <ul className="mt-1 ml-4 list-disc space-y-1">
              <li>On Linux with NetworkManager, download the helper and run <code>python3 network_map_snapshot.py --output network-map.json</code> on a PC with a Wi-Fi adapter. A VM's virtual adapter may not see nearby SSIDs.</li>
              <li>To add IPs already in the connected Wi-Fi's neighbor cache, explicitly add <code>--include-neighbors</code>. It does not probe devices or ports; use it only on a network you administer.</li>
              <li>For a fuller client list, convert your own router's client list to the JSON template. Nearby Wi-Fi names do not reveal devices connected to those networks.</li>
            </ul>
            <p className="mt-2">Imported data stays in this browser; this page does not upload it.</p>
          </div>
        </section>

        {(message || error) && (
          <p role={error ? 'alert' : 'status'} className={`text-xs ${error ? 'text-rose-300' : 'text-zinc-400'}`}>
            {error || message}
          </p>
        )}

        {snapshot ? (
          <>
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-3" aria-label="Snapshot summary">
              <div className="border border-zinc-800 bg-[#1c1c1f] px-4 py-3">
                <p className="text-[11px] uppercase tracking-wide text-zinc-500">Wi-Fi networks</p>
                <p className="mt-1 text-xl font-semibold text-zinc-100">{snapshot.networks.length}</p>
              </div>
              <div className="border border-zinc-800 bg-[#1c1c1f] px-4 py-3">
                <p className="text-[11px] uppercase tracking-wide text-zinc-500">Router icons in map</p>
                <p className="mt-1 text-xl font-semibold text-zinc-100">{snapshot.networks.length}</p>
              </div>
              <div className="border border-zinc-800 bg-[#1c1c1f] px-4 py-3">
                <p className="text-[11px] uppercase tracking-wide text-zinc-500">Listed device records</p>
                <p className="mt-1 text-xl font-semibold text-zinc-100">{totalDevices}</p>
              </div>
            </section>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`px-2 py-1 border text-[11px] ${isDemo ? 'border-amber-700 text-amber-300 bg-amber-950/30' : 'border-zinc-700 text-zinc-300 bg-[#1c1c1f]'}`}>
                  {isDemo ? 'Example data — not live' : 'Imported snapshot'}
                </span>
                {capturedAt && !isDemo && <span className="text-[11px] text-zinc-500">Captured {capturedAt}</span>}
              </div>
              <label className="relative w-full sm:w-72">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
                <input
                  type="search"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="Filter networks and devices"
                  className="w-full border border-zinc-700 bg-[#111113] py-2 pl-8 pr-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500"
                  aria-label="Filter networks and devices"
                />
              </label>
            </div>

            {matchingNetworks.length > 0 ? (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {matchingNetworks.map((network) => <WifiNetworkCard key={network.id} network={network} />)}
              </div>
            ) : (
              <div className="border border-zinc-800 bg-[#1c1c1f] px-4 py-10 text-center">
                <p className="text-sm text-zinc-300">No networks match “{filter}”.</p>
                <button type="button" onClick={() => setFilter('')} className="mt-3 text-xs text-zinc-400 underline underline-offset-2 cursor-pointer">Clear filter</button>
              </div>
            )}
          </>
        ) : (
          <section className="border border-zinc-800 bg-[#1c1c1f] px-5 py-12 text-center">
            <div className="mx-auto w-12 h-12 flex items-center justify-center border border-zinc-700 bg-[#171719] text-zinc-400">
              <Router size={23} strokeWidth={1.6} aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-sm font-semibold text-zinc-100">No network snapshot loaded</h2>
            <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-zinc-500">
              Import a snapshot to display all Wi-Fi networks it contains. The example layout lets you inspect the map without presenting sample devices as real ones.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="inline-flex items-center gap-2 px-3 py-2 border border-zinc-600 bg-zinc-200 text-zinc-900 hover:bg-white text-xs font-medium cursor-pointer"
              >
                <Upload size={14} aria-hidden="true" /> Import snapshot
              </button>
              <button
                type="button"
                onClick={handleLoadDemo}
                className="px-3 py-2 border border-zinc-700 bg-[#222226] hover:bg-[#2c2c32] text-zinc-200 text-xs cursor-pointer"
              >
                Load example layout
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
