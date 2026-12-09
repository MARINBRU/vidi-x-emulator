// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NetworkMapStudio } from '../NetworkMapStudio';

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<NetworkMapStudio />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.localStorage.clear();
});

function button(text: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll('button')).find((item) => item.textContent?.trim() === text);
  if (!found) throw new Error(`Button not found: ${text}`);
  return found;
}

describe('2D network map page', () => {
  it('explains browser scanning limits and keeps the initial map empty', () => {
    expect(container.textContent).toContain('The web page itself cannot access Wi-Fi scan APIs.');
    expect(container.textContent).toContain('No network snapshot loaded');
    expect(container.querySelectorAll('article[aria-label^="Wi-Fi network "]')).toHaveLength(0);
  });

  it('shows a clearly labelled example with router and PC nodes for multiple Wi-Fi networks', async () => {
    await act(async () => button('Load example layout').click());
    expect(container.querySelectorAll('article[aria-label^="Wi-Fi network "]')).toHaveLength(3);
    expect(container.textContent).toContain('Example data — not live');
    expect(container.textContent).toContain('Studio-WiFi (example)');
    expect(container.textContent).toContain('Guest-WiFi (example)');
    expect(container.textContent).toContain('Editing PC');
    expect(container.textContent).toContain('Router / access point');
    expect(container.textContent).toContain('No device records were included for this Wi-Fi network.');
    expect(window.localStorage.length).toBe(0);
  });

  it('imports, validates, and locally persists all networks in a JSON snapshot', async () => {
    const file = {
      size: 160,
      text: async () => JSON.stringify({
        version: 1,
        networks: [
          { ssid: 'Imported home', devices: [{ name: 'Desktop', kind: 'pc', ipAddress: '192.168.1.10' }] },
          { ssid: 'Imported guest', devices: [] },
        ],
      }),
    } as File;
    const input = container.querySelector('input[aria-label="Import network snapshot JSON"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelectorAll('article[aria-label^="Wi-Fi network "]')).toHaveLength(2);
    expect(container.textContent).toContain('Imported 2 Wi-Fi networks and 1 device record.');
    expect(window.localStorage.getItem('vidix.network-map.v1')).toContain('Imported home');
  });

  it('filters the imported-layout view without hiding the totals for the full snapshot', async () => {
    await act(async () => button('Load example layout').click());
    const search = container.querySelector('input[aria-label="Filter networks and devices"]') as HTMLInputElement;
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      valueSetter?.call(search, 'IoT');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelectorAll('article[aria-label^="Wi-Fi network "]')).toHaveLength(1);
    expect(container.textContent).toContain('Wi-Fi networks');
    expect(container.textContent).toContain('3');
  });
});
