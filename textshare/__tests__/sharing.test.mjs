import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { File } from 'node:buffer';
import { JSDOM, VirtualConsole } from 'jsdom';
import WebSocket from 'ws';
import { attachLocalShareWebSocket } from '../../localshare/server.mjs';

const textHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const textScript = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const localHtml = readFileSync(new URL('../../localshare/index.html', import.meta.url), 'utf8');
const localScript = localHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
let server;
let base;
let networkSockets = new Set();
let clients = [];
let rawClients = [];
let sequence = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => res.end('test'));
  server.on('connection', socket => {
    networkSockets.add(socket);
    socket.on('close', () => networkSockets.delete(socket));
  });
  attachLocalShareWebSocket(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => {
  for (const client of rawClients) client.socket.close();
  rawClients = [];
  for (const client of clients) {
    for (const socket of client.sockets) socket.close();
    client.dom.window.close();
  }
  clients = [];
});

afterAll(async () => {
  for (const socket of networkSockets) socket.destroy();
  await new Promise(resolve => server.close(resolve));
});

function openClient(kind, name, room, deviceId) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(kind === 'text' ? textHtml : localHtml, {
    url: base + (kind === 'text' ? '/textshare/' : '/localshare/'),
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  const sockets = [];
  const OriginalWebSocket = window.WebSocket;
  window.WebSocket = class TrackingWebSocket extends OriginalWebSocket {
    constructor(...args) { super(...args); sockets.push(this); }
  };
  window.Blob = globalThis.Blob;
  window.File = File;
  let copied = '';
  Object.defineProperty(window.navigator, 'clipboard', {
    value: {
      async readText() { return copied; },
      async writeText(value) { copied = value; },
    },
    configurable: true,
  });
  const downloads = [];
  window.URL.createObjectURL = blob => { downloads.push(blob); return 'blob:share-test'; };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () {};
  window.localStorage.setItem('localshare_device_name', name);
  window.localStorage.setItem('localshare_custom_room', room);
  if (deviceId) window.localStorage.setItem('localshare_device_id', deviceId);
  window.eval(kind === 'text' ? textScript : localScript);
  const client = { dom, window, document: window.document, sockets, downloads, errors, copied: () => copied };
  clients.push(client);
  return client;
}

function roomName() { return 'sharing-test-' + ++sequence; }
function change(client, element, value) {
  element.value = value;
  element.dispatchEvent(new client.window.Event('input', { bubbles: true }));
  element.dispatchEvent(new client.window.Event('change', { bubbles: true }));
}
function tabFor(client, name) {
  const tabs = Array.from(client.document.querySelectorAll('#chatTabs .chat-tab'));
  return tabs.find(item => {
    const label = item.querySelector('span:not(.peer-dot):not(.chat-tab-typing)');
    if (label) return label.textContent === name;
    return item.textContent === name;
  });
}
function chooseTextRecipient(client, name) {
  const tab = tabFor(client, name);
  expect(tab).toBeDefined();
  tab.click();
}
function setFiles(client, input, files) {
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new client.window.Event('change', { bubbles: true }));
}
function pasteInto(client, element, text) {
  const event = new client.window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
  element.dispatchEvent(event);
}
async function ready(client, names) {
  await vi.waitFor(() => {
    const list = client.document.querySelector('#devicesList').textContent;
    for (const name of names) expect(list).toContain(name);
  }, { timeout: 5000, interval: 10 });
}
async function received(client, expected) {
  await vi.waitFor(() => {
    const texts = Array.from(client.document.querySelectorAll('#chatLog .chat-text'));
    expect(texts.some(text => text.textContent === expected)).toBe(true);
  }, { timeout: 5000, interval: 10 });
}
function messagesIn(client) {
  return Array.from(client.document.querySelectorAll('#chatLog .chat-message'));
}
function lastMessage(client) {
  const list = messagesIn(client);
  return list[list.length - 1];
}
function buttonByText(root, label) {
  return Array.from(root.querySelectorAll('button')).find(button => button.textContent === label);
}

async function openRaw(path, headers = {}) {
  const socket = new WebSocket(base.replace('http:', 'ws:') + path, { headers });
  const client = { socket, messages: [] };
  rawClients.push(client);
  socket.on('message', data => client.messages.push(JSON.parse(data.toString())));
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  await vi.waitFor(() => expect(client.messages.some(msg => msg.type === 'peers')).toBe(true));
  client.id = client.messages.find(msg => msg.type === 'peers').selfId;
  return client;
}
function latestPeers(client) {
  return client.messages.filter(msg => msg.type === 'peers').at(-1)?.peers || [];
}

describe('TextShare and LocalShare', () => {
  it('groups connections by the Cloudflare IP and keeps broadcasts inside their room', async () => {
    const first = await openRaw('/textshare/ws', {
      'CF-Connecting-IP': '203.0.113.10', 'X-Forwarded-For': '192.0.2.1',
    });
    const sameNetwork = await openRaw('/localshare/ws', {
      'CF-Connecting-IP': '203.0.113.10', 'X-Forwarded-For': '192.0.2.2',
    });
    const otherNetwork = await openRaw('/textshare/ws', {
      'CF-Connecting-IP': '203.0.113.11', 'X-Forwarded-For': '192.0.2.1',
    });
    first.socket.send(JSON.stringify({ type: 'hello', name: 'First PC' }));
    await vi.waitFor(() => {
      expect(latestPeers(sameNetwork).find(peer => peer.id === first.id)?.name).toBe('First PC');
    });
    expect(latestPeers(first).map(peer => peer.id)).toContain(sameNetwork.id);
    expect(latestPeers(first).map(peer => peer.id)).not.toContain(otherNetwork.id);

    first.socket.send(JSON.stringify({
      type: 'text-share', targetId: 'ALL', text: 'test', fromId: 'spoofed', fromName: 'spoofed',
    }));
    await vi.waitFor(() => expect(sameNetwork.messages.some(msg => msg.type === 'text-share')).toBe(true));
    const packet = sameNetwork.messages.find(msg => msg.type === 'text-share');
    expect(packet).toMatchObject({ text: 'test', fromId: first.id, fromName: 'First PC' });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(otherNetwork.messages.some(msg => msg.type === 'text-share')).toBe(false);

    const codedA = await openRaw('/textshare/ws?room=Same-Code', { 'CF-Connecting-IP': '203.0.113.10' });
    const codedB = await openRaw('/localshare/ws?room=same-code', { 'CF-Connecting-IP': '203.0.113.11' });
    await vi.waitFor(() => expect(latestPeers(codedA).map(peer => peer.id)).toContain(codedB.id));
  });

  it('reassembles fragmented messages and rejects oversized fragmented payloads', async () => {
    const room = roomName();
    const sender = await openRaw('/textshare/ws?room=' + room);
    const receiver = await openRaw('/localshare/ws?room=' + room);
    const text = 'Fragmented UTF-8: 🐙';
    const payload = Buffer.from(JSON.stringify({ type: 'text-share', targetId: receiver.id, text }));
    const split = payload.indexOf(Buffer.from('🐙')) + 2;
    sender.socket.send(payload.subarray(0, split), { binary: false, fin: false });
    sender.socket.ping('keepalive');
    sender.socket.send(payload.subarray(split), { binary: false, fin: true });
    await vi.waitFor(() => expect(receiver.messages.some(msg => msg.type === 'text-share' && msg.text === text)).toBe(true));

    const oversized = await openRaw('/textshare/ws?room=' + room);
    oversized.socket.on('error', () => {});
    oversized.socket.send(Buffer.alloc(200 * 1024, 65), { binary: false, fin: false });
    oversized.socket.send(Buffer.alloc(100 * 1024, 65), { binary: false, fin: true });
    await vi.waitFor(() => expect(oversized.socket.readyState).toBe(WebSocket.CLOSED), { timeout: 5000, interval: 10 });
  });

  it('discovers peers, sends exact text to one or all, and isolates other rooms', async () => {
    const room = roomName();
    const a = openClient('text', 'Alpha', room);
    const b = openClient('text', 'Beta', room);
    const c = openClient('text', 'Gamma', room);
    const other = openClient('text', 'Other', roomName());
    await ready(a, ['Beta', 'Gamma']);
    await ready(b, ['Alpha', 'Gamma']);
    expect(a.document.querySelector('#devicesList').textContent).not.toContain('Other');

    // Every device gets a tab, plus one tab for everybody in the room.
    expect(tabFor(a, 'Beta')).toBeDefined();
    expect(tabFor(a, 'Gamma')).toBeDefined();
    expect(a.document.querySelector('#chatTabs .chat-tab').textContent).toBe('All');

    chooseTextRecipient(a, 'Beta');
    const text = '  Hello čžš 😄\n\n<script>not executable</script>  ';
    change(a, a.document.querySelector('#textInput'), text);
    a.document.querySelector('#sendText').click();
    await received(b, text);
    expect(b.document.querySelector('#chatLog script')).toBeNull();
    expect(messagesIn(c)).toHaveLength(0);
    expect(messagesIn(other)).toHaveLength(0);

    chooseTextRecipient(a, 'All');
    change(a, a.document.querySelector('#textInput'), 'everyone');
    a.document.querySelector('#sendText').click();
    await Promise.all([received(b, 'everyone'), received(c, 'everyone')]);
    expect(messagesIn(other)).toHaveLength(0);

    const input = a.document.querySelector('#textInput');
    change(a, input, 'before after');
    input.setSelectionRange(7, 7);
    await a.window.navigator.clipboard.writeText('pasted ');
    a.document.querySelector('#pasteText').click();
    await vi.waitFor(() => expect(input.value).toBe('before pasted after'));

    // A selected peer leaving must not silently change the target to everyone.
    chooseTextRecipient(a, 'Beta');
    b.sockets[0].close();
    await vi.waitFor(() => expect(a.document.querySelector('#devicesList').textContent).not.toContain('Beta'));
    expect(tabFor(a, 'Beta')).toBeDefined();
    expect(a.document.querySelector('#sendText').disabled).toBe(true);
    expect([...a.errors, ...b.errors, ...c.errors, ...other.errors]).toEqual([]);
  });

  it('sends large pasted text in chunks and preserves downloaded file bytes', async () => {
    const room = roomName();
    const a = openClient('text', 'Alpha', room);
    const b = openClient('text', 'Beta', room);
    await ready(a, ['Beta']);
    chooseTextRecipient(a, 'Beta');

    const largeText = 'long text 🐙 '.repeat(12000);
    change(a, a.document.querySelector('#textInput'), largeText);
    a.document.querySelector('#sendText').click();
    await vi.waitFor(() => {
      expect(b.document.querySelector('#chatLog .chat-block-actions button')).not.toBeNull();
    }, { timeout: 10000, interval: 10 });
    expect(b.document.querySelector('#chatLog').textContent).toContain('Preview shortened');
    await vi.waitFor(() => expect(buttonByText(lastMessage(b), 'Copy')).toBeDefined(), { timeout: 5000, interval: 10 });
    buttonByText(lastMessage(b), 'Copy').click();
    await vi.waitFor(() => expect(b.copied()).toBe(largeText), { timeout: 5000, interval: 10 });

    const bytes = Buffer.from('First\r\nčžš\r\n\r\n', 'utf8');
    const file = new File([bytes], 'original.txt', { type: 'text/plain' });
    setFiles(a, a.document.querySelector('#fileInput'), [file]);
    await vi.waitFor(() => expect(a.document.querySelector('#pendingBlocks').textContent).toContain('original.txt'));
    a.document.querySelector('#sendText').click();
    await vi.waitFor(() => {
      expect(b.document.querySelector('#chatLog').textContent).toContain('original.txt');
      expect(buttonByText(lastMessage(b), 'Download')).toBeDefined();
    }, { timeout: 10000, interval: 10 });
    buttonByText(lastMessage(b), 'Download').click();
    expect(Buffer.from(await b.downloads.at(-1).arrayBuffer())).toEqual(bytes);

    setFiles(a, a.document.querySelector('#fileInput'), [new File([], 'empty.txt', { type: 'text/plain' })]);
    await vi.waitFor(() => expect(a.document.querySelector('#pendingBlocks').textContent).toContain('empty.txt'));
    a.document.querySelector('#sendText').click();
    await vi.waitFor(() => {
      const row = Array.from(b.document.querySelectorAll('#chatLog .chat-message')).find(item => item.textContent.includes('empty.txt'));
      expect(buttonByText(row, 'Download')).toBeDefined();
    }, { timeout: 10000, interval: 10 });
    buttonByText(lastMessage(b), 'Download').click();
    expect((await b.downloads.at(-1).arrayBuffer()).byteLength).toBe(0);
    expect([...a.errors, ...b.errors]).toEqual([]);
  }, 20000);

  it('exchanges text and files with LocalShare in both directions and rejects oversized files', async () => {
    const room = roomName();
    const text = openClient('text', 'Text PC', room);
    const local = openClient('local', 'Local PC', room);
    local.document.querySelector('#autoDownloadToggle').checked = false;
    await ready(text, ['Local PC']);
    await ready(local, ['Text PC']);

    chooseTextRecipient(text, 'Local PC');
    change(text, text.document.querySelector('#textInput'), 'From TextShare');
    text.document.querySelector('#sendText').click();
    await vi.waitFor(() => expect(local.document.querySelector('#transfersList').textContent).toContain('From TextShare'));

    const targetSelect = local.document.querySelector('#textTargetSelect');
    const option = Array.from(targetSelect.options).find(item => item.textContent.startsWith('Text PC ('));
    change(local, targetSelect, option.value);
    change(local, local.document.querySelector('#textShareInput'), 'From LocalShare');
    local.document.querySelector('#sendTextBtn').click();
    await received(text, 'From LocalShare');

    const toLocal = Buffer.from('TextShare bytes\r\n🦊');
    setFiles(text, text.document.querySelector('#fileInput'), [new File([toLocal], 'to-local.txt', { type: 'text/plain' })]);
    await vi.waitFor(() => expect(text.document.querySelector('#pendingBlocks').textContent).toContain('to-local.txt'));
    text.document.querySelector('#sendText').click();
    await vi.waitFor(() => expect(local.document.querySelector('a[download="to-local.txt"]')).not.toBeNull(), { timeout: 10000, interval: 10 });
    expect(Buffer.from(await local.downloads.at(-1).arrayBuffer())).toEqual(toLocal);

    const fromLocal = Buffer.from('LocalShare bytes\r\nč');
    const peerRow = Array.from(local.document.querySelectorAll('.device-row')).find(row => row.textContent.includes('Text PC'));
    peerRow.querySelector('button.primary').click();
    const fileInput = local.document.querySelector('#fileInputSingle');
    setFiles(local, fileInput, [new File([fromLocal], 'from-local.txt', { type: 'text/plain' })]);
    await vi.waitFor(() => {
      const row = Array.from(text.document.querySelectorAll('#chatLog .chat-message')).find(item => item.textContent.includes('from-local.txt'));
      expect(buttonByText(row, 'Download')).toBeDefined();
    }, { timeout: 10000, interval: 10 });
    buttonByText(lastMessage(text), 'Download').click();
    expect(Buffer.from(await text.downloads.at(-1).arrayBuffer())).toEqual(fromLocal);

    setFiles(local, fileInput, [new File([Buffer.alloc(10 * 1024 * 1024 + 1)], 'too-big.txt', { type: 'text/plain' })]);
    await vi.waitFor(() => {
      const row = Array.from(local.document.querySelectorAll('#transfersList .transfer-item')).find(item => item.textContent.includes('too-big.txt'));
      expect(row?.textContent).toContain('Failed');
      expect(row?.textContent).toMatch(/too large|maximum/i);
    }, { timeout: 10000, interval: 10 });
    expect([...text.errors, ...local.errors]).toEqual([]);
  }, 20000);

  it('shows one computer once, however many pages of it are open', async () => {
    const room = roomName();
    const phone = openClient('text', 'Phone', room);
    const local = openClient('local', 'My PC', room, 'dev-the-same-computer');
    await ready(phone, ['My PC']);

    // The same computer opens a second page of the site before the first
    // one has gone. It is still one computer, and it is shown once.
    const second = openClient('text', 'My PC', room, 'dev-the-same-computer');
    await vi.waitFor(() => {
      const rows = Array.from(phone.document.querySelectorAll('#devicesList .device'));
      expect(rows.filter(row => row.textContent.includes('My PC'))).toHaveLength(1);
    }, { timeout: 5000, interval: 10 });

    // And it is still one computer after the first page has gone.
    local.sockets[0].close();
    await vi.waitFor(() => {
      const rows = Array.from(phone.document.querySelectorAll('#devicesList .device'));
      expect(rows.filter(row => row.textContent.includes('My PC'))).toHaveLength(1);
    }, { timeout: 5000, interval: 10 });
    expect(second.document.querySelector('#devicesList').textContent).not.toContain('My PC');
    expect([...phone.errors, ...local.errors, ...second.errors]).toEqual([]);
  });

  it('gives the room the name of the browser it runs in', async () => {
    const client = openClient('text', 'Alpha', roomName(), 'dev-the-browser');
    await vi.waitFor(() => expect(client.sockets.length).toBeGreaterThan(0));
    // The name goes with the connection, so the room knows the computer
    // before the first message is sent.
    expect(client.sockets[0].url).toContain('device=dev-the-browser');
  });

  it('keeps the name of a device when it comes back, and tells the room', async () => {
    const room = roomName();
    const observer = await openRaw('/textshare/ws?room=' + room);
    const first = await openRaw('/textshare/ws?room=' + room + '&device=dev-the-computer');
    first.socket.send(JSON.stringify({ type: 'hello', name: 'My PC' }));
    await vi.waitFor(() => {
      expect(latestPeers(observer).map(peer => peer.id)).toContain('dev-the-computer');
    });
    expect(latestPeers(observer)).toHaveLength(1);
    expect(latestPeers(observer)[0].name).toBe('My PC');

    // The computer comes back before the old socket is closed.
    const second = await openRaw('/textshare/ws?room=' + room + '&device=dev-the-computer');
    second.socket.send(JSON.stringify({ type: 'hello', name: 'My PC' }));
    await vi.waitFor(() => expect(latestPeers(observer)).toHaveLength(1));
    expect(latestPeers(observer)[0].name).toBe('My PC');

    // And the old socket closes afterwards, which changes nothing.
    first.socket.close();
    await vi.waitFor(() => expect(latestPeers(observer)).toHaveLength(1));
    expect(latestPeers(observer)[0].id).toBe('dev-the-computer');
    expect(latestPeers(observer)[0].name).toBe('My PC');
  });

  it('tells the devices that are already there when a new device joins', async () => {
    const room = roomName();
    const observer = await openRaw('/textshare/ws?room=' + room);
    expect(latestPeers(observer)).toHaveLength(0);

    const joiner = await openRaw('/textshare/ws?room=' + room + '&device=dev-the-new-one');
    joiner.socket.send(JSON.stringify({ type: 'hello', name: 'New Device' }));
    await vi.waitFor(() => {
      expect(latestPeers(observer).map(peer => peer.name)).toEqual(['New Device']);
    });
    // The device that is new is told about the one that was there first.
    expect(latestPeers(joiner)).toHaveLength(1);
  });

  it('sends a message to the page of a computer that is open', async () => {
    const room = roomName();
    const sender = await openRaw('/textshare/ws?room=' + room);
    const computer = await openRaw('/textshare/ws?room=' + room + '&device=dev-the-computer');
    computer.socket.send(JSON.stringify({ type: 'hello', name: 'My PC' }));
    await vi.waitFor(() => {
      expect(latestPeers(sender).map(peer => peer.id)).toContain('dev-the-computer');
    });

    sender.socket.send(JSON.stringify({
      type: 'text-share', targetId: 'dev-the-computer', text: 'for the computer',
    }));
    await vi.waitFor(() => {
      expect(computer.messages.some(msg => msg.type === 'text-share' && msg.text === 'for the computer')).toBe(true);
    });
  });

  it('turns a large paste into its own scrollable block and copies it', async () => {
    const room = roomName();
    const a = openClient('text', 'Alpha', room);
    const b = openClient('text', 'Beta', room);
    await ready(a, ['Beta']);
    chooseTextRecipient(a, 'Beta');

    const code = 'function demo() {\n' + '  console.log("hello");\n'.repeat(40) + '}\n';
    const input = a.document.querySelector('#textInput');
    pasteInto(a, input, code);
    await vi.waitFor(() => expect(a.document.querySelector('#pendingBlocks').textContent).toContain('Pasted text'));

    // The bulk text never lands in the message box, so typing stays normal.
    expect(input.value).toBe('');
    change(a, input, 'look at this');
    expect(a.document.querySelector('#sendText').disabled).toBe(false);

    // The pending block can be copied before it is sent.
    a.document.querySelector('#pendingBlocks .chat-block-actions button').click();
    await vi.waitFor(() => expect(a.copied()).toBe(code), { timeout: 5000, interval: 10 });

    a.document.querySelector('#sendText').click();
    await received(b, 'look at this');
    await vi.waitFor(() => {
      const block = b.document.querySelector('#chatLog .chat-block-body');
      expect(block).not.toBeNull();
      expect(block.textContent).toContain('function demo()');
    }, { timeout: 10000, interval: 10 });
    expect(a.document.querySelector('#pendingBlocks').textContent).toBe('');
    expect([...a.errors, ...b.errors]).toEqual([]);
  });

  it('shows who is typing and keeps the room colours warm', async () => {
    const room = roomName();
    const a = openClient('text', 'Alpha', room);
    const b = openClient('text', 'Beta', room);
    await ready(a, ['Beta']);
    await ready(b, ['Alpha']);

    change(a, a.document.querySelector('#textInput'), 'typing something');
    await vi.waitFor(() => expect(b.document.querySelector('#typingLine').textContent).toContain('Alpha'), { timeout: 5000, interval: 10 });
    expect(b.document.querySelector('#typingLine').textContent).toContain('is typing');

    // The room colours are warm earth tones, not the usual neon on black.
    const tab = tabFor(b, 'Alpha');
    const dot = tab.querySelector('.peer-dot');
    const color = dot.style.getPropertyValue('--peer-color');
    const warmPalette = [
      '#e3a44a', '#c96a4b', '#a8b054', '#d4726f', '#c9a03f',
      '#b5763f', '#87a05c', '#cf8f6a', '#d99a4a', '#b8894a',
    ];
    expect(warmPalette).toContain(color);
    const red = parseInt(color.slice(1, 3), 16);
    const blue = parseInt(color.slice(5, 7), 16);
    expect(red).toBeGreaterThan(blue);
    expect([...a.errors, ...b.errors]).toEqual([]);
  });

  it('shares an image and shows it inline in the chat', async () => {
    const room = roomName();
    const a = openClient('text', 'Alpha', room);
    const b = openClient('text', 'Beta', room);
    await ready(a, ['Beta']);
    chooseTextRecipient(a, 'Beta');

    const bytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const image = new File([bytes], 'picture.png', { type: 'image/png' });
    setFiles(a, a.document.querySelector('#fileInput'), [image]);
    await vi.waitFor(() => expect(a.document.querySelector('#pendingBlocks').textContent).toContain('picture.png'));
    a.document.querySelector('#sendText').click();

    await vi.waitFor(() => {
      const picture = b.document.querySelector('#chatLog .chat-block-media');
      expect(picture).not.toBeNull();
      expect(picture.tagName).toBe('IMG');
    }, { timeout: 10000, interval: 10 });
    expect(b.document.querySelector('#chatLog').textContent).toContain('picture.png');
    expect([...a.errors, ...b.errors]).toEqual([]);
  });

  it('groups the conversation per participant and keeps every block of a message', async () => {
    const room = roomName();
    const a = openClient('text', 'Alpha', room);
    const b = openClient('text', 'Beta', room);
    const c = openClient('text', 'Gamma', room);
    await ready(a, ['Beta', 'Gamma']);
    await ready(b, ['Alpha', 'Gamma']);
    await ready(c, ['Alpha', 'Beta']);

    // A message for Beta only shows in the Beta tab.
    chooseTextRecipient(a, 'Beta');
    change(a, a.document.querySelector('#textInput'), 'just for beta');
    a.document.querySelector('#sendText').click();
    await received(b, 'just for beta');
    chooseTextRecipient(b, 'Alpha');
    expect(b.document.querySelector('#chatLog').textContent).toContain('just for beta');
    chooseTextRecipient(b, 'Gamma');
    expect(b.document.querySelector('#chatLog').textContent).not.toContain('just for beta');

    // A pasted block and a file travel together in one message.
    chooseTextRecipient(a, 'All');
    const code = 'const value = 1;\n'.repeat(40);
    pasteInto(a, a.document.querySelector('#textInput'), code);
    await vi.waitFor(() => expect(a.document.querySelector('#pendingBlocks').textContent).toContain('Pasted text'));
    setFiles(a, a.document.querySelector('#fileInput'), [new File([Buffer.from('payload')], 'note.bin', { type: 'application/octet-stream' })]);
    await vi.waitFor(() => expect(a.document.querySelector('#pendingBlocks').textContent).toContain('note.bin'));
    change(a, a.document.querySelector('#textInput'), 'two blocks');
    a.document.querySelector('#sendText').click();

    await vi.waitFor(() => {
      const row = Array.from(c.document.querySelectorAll('#chatLog .chat-message')).find(item => item.textContent.includes('two blocks'));
      expect(row?.querySelectorAll('.chat-block')).toHaveLength(2);
    }, { timeout: 10000, interval: 10 });
    await vi.waitFor(() => {
      const row = Array.from(c.document.querySelectorAll('#chatLog .chat-message')).find(item => item.textContent.includes('two blocks'));
      expect(buttonByText(row, 'Download')).toBeDefined();
      expect(row.textContent).toContain('const value = 1;');
    }, { timeout: 10000, interval: 10 });
    expect([...a.errors, ...b.errors, ...c.errors]).toEqual([]);
  }, 20000);
});
