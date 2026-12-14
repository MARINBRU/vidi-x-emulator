#!/usr/bin/env node
/**
 * LocalShare — Zero-Dependency Local Network Signaling & In-Memory Relay Server
 * Uses only built-in Node.js modules (http, crypto). Never writes to disk.
 * Groups devices on the same local internet via CF-Connecting-IP / X-Forwarded-For.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.LOCALSHARE_PORT || 3080);
const HOST = process.env.LOCALSHARE_HOST || '127.0.0.1';
const MAX_PAYLOAD_BYTES = 256 * 1024; // 256 KB max per signaling/chunk frame

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * A device is one browser, and it keeps the same identity for as long as
 * it stays the same browser. Every page of the site sends the identity it
 * has when it opens the connection, so a device that opens a second page,
 * or that comes back before the old socket is closed, is still one device
 * and is shown once and not twice.
 */
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;

function readDeviceId(url) {
  const given = url.searchParams.get('device');
  if (typeof given === 'string' && DEVICE_ID_PATTERN.test(given)) {
    return given;
  }
  // A page that does not say who it is gets an identity of its own for now.
  return 'dev-' + crypto.randomBytes(5).toString('hex');
}

/**
 * Determine the caller's network room from Cloudflare / Nginx headers.
 * Devices behind the same home/office router share the same public IP.
 */
function getClientNetworkIp(req) {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return cfIp.trim();
  }
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  const xReal = req.headers['x-real-ip'];
  if (typeof xReal === 'string' && xReal.trim()) {
    return xReal.trim();
  }
  const raw = req.socket?.remoteAddress || '127.0.0.1';
  // Normalize IPv4-mapped IPv6 addresses and localhost into a single local group
  if (raw === '::1' || raw === '127.0.0.1' || raw.startsWith('::ffff:127.')) {
    return 'local-network';
  }
  return raw.replace(/^::ffff:/, '');
}

function hashNetworkRoom(ip, customRoom = '') {
  const cleanRoom = String(customRoom || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
  if (cleanRoom) {
    return `room:${cleanRoom}`;
  }
  const hash = crypto
    .createHash('sha256')
    .update(`localshare-lan:${ip}`)
    .digest('hex')
    .slice(0, 10);
  return `lan:${hash}`;
}

/**
 * Encode a UTF-8 JSON string into an RFC 6455 WebSocket text frame.
 */
function encodeWsTextFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text frame
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function encodeWsPongFrame(payload = Buffer.alloc(0)) {
  const len = Math.min(payload.length, 125);
  const header = Buffer.from([0x8a, len]);
  return Buffer.concat([header, payload.subarray(0, len)]);
}

/**
 * Active rooms: Map<roomKey, Map<deviceId, DeviceEntry>>
 *
 * A device entry holds every connection that device has in the room. A
 * device that opens a second page, or that comes back before the old
 * socket is closed, therefore stays one device and is shown once.
 */
const rooms = new Map();

function roomDeviceList(roomKey) {
  const room = rooms.get(roomKey);
  if (!room) return [];
  return Array.from(room.values()).map((device) => ({
    id: device.id,
    name: device.name,
    deviceType: device.deviceType,
    joinedAt: device.joinedAt,
  }));
}

/**
 * Tells every device in the room how the room looks now. A device that
 * joins, leaves or changes its name makes the room look different, and
 * every device that is already there is told about it, so that the list
 * of devices is never old.
 */
function broadcastRoomPeers(roomKey) {
  const room = rooms.get(roomKey);
  if (!room) return;
  const devices = roomDeviceList(roomKey);
  const roomId = roomKey.replace(/^(lan|room):/, '').toUpperCase();
  const roomMode = roomKey.startsWith('room:') ? 'custom' : 'lan';

  for (const device of room.values()) {
    for (const client of device.clients.values()) {
      sendJson(client.socket, {
        type: 'peers',
        roomId,
        roomMode,
        selfId: client.deviceId,
        peers: devices.filter((peer) => peer.id !== client.deviceId),
      });
    }
  }
}

function sendJson(socket, obj) {
  if (!socket || socket.destroyed || !socket.writable) return;
  try {
    socket.write(encodeWsTextFrame(JSON.stringify(obj)));
  } catch {
    // Ignore socket write errors
  }
}

function removeClientFromRoom(client, roomKey) {
  const room = rooms.get(roomKey);
  if (!room) return;
  const device = room.get(client.deviceId);
  if (!device) return;
  device.clients.delete(client.id);
  if (device.clients.size === 0) {
    room.delete(client.deviceId);
  } else if (device.activeId === client.id) {
    // Another page of the same device takes over the answering.
    const rest = Array.from(device.clients.values());
    device.activeId = rest[rest.length - 1].id;
  }
  if (room.size === 0) rooms.delete(roomKey);
}

/**
 * Puts a connection into a room, and tells the room that it is there.
 */
function joinRoom(client, nextRoomKey) {
  const previousRoomKey = client.roomKey;
  if (previousRoomKey) removeClientFromRoom(client, previousRoomKey);
  client.roomKey = nextRoomKey;

  let room = rooms.get(nextRoomKey);
  if (!room) {
    room = new Map();
    rooms.set(nextRoomKey, room);
  }
  let device = room.get(client.deviceId);
  if (!device) {
    device = {
      id: client.deviceId,
      name: client.name,
      deviceType: client.deviceType,
      joinedAt: Date.now(),
      clients: new Map(),
      activeId: client.id,
    };
    room.set(client.deviceId, device);
  }
  device.clients.set(client.id, client);
  // The page that came last is the one that answers for the device.
  device.activeId = client.id;
  // The room it left is told that it is one device less, and the room it
  // joined is told that it is one device more.
  if (previousRoomKey) broadcastRoomPeers(previousRoomKey);
  broadcastRoomPeers(nextRoomKey);
}

function removeClient(client) {
  if (client.removed) return;
  client.removed = true;
  const roomKey = client.roomKey;
  if (!roomKey) return;
  removeClientFromRoom(client, roomKey);
  broadcastRoomPeers(roomKey);
}

/**
 * The connection that answers for a device. A device with two pages open
 * is one device, and the page that came last is the one that answers.
 */
function activeClientFor(room, deviceId) {
  const device = room.get(deviceId);
  if (!device) return null;
  const active = device.clients.get(device.activeId);
  if (active) return active;
  const rest = Array.from(device.clients.values());
  return rest.length ? rest[rest.length - 1] : null;
}

export function attachLocalShareWebSocket(server) {
  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (
      url.pathname !== '/localshare/ws' &&
      url.pathname !== '/textshare/ws' &&
      url.pathname !== '/ws'
    ) {
      return;
    }

    const key = req.headers['sec-websocket-key'];
    if (!key || typeof key !== 'string') {
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n')
    );

    socket.setNoDelay(true);

    const netIp = getClientNetworkIp(req);
    const initialRoom = url.searchParams.get('room') || '';
    const deviceId = readDeviceId(url);
    const defaultNum = Math.floor(100 + Math.random() * 900);

    const client = {
      id: 'conn-' + crypto.randomBytes(5).toString('hex'),
      deviceId,
      name: `Device #${defaultNum}`,
      deviceType: 'Desktop',
      netIp,
      roomKey: null,
      joinedAt: Date.now(),
      removed: false,
      socket,
    };

    joinRoom(client, hashNetworkRoom(netIp, initialRoom));

    let buffer = Buffer.alloc(0);
    let fragmentedText = null;
    let fragmentedTextBytes = 0;

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > MAX_PAYLOAD_BYTES * 2) {
        socket.destroy();
        return;
      }

      while (buffer.length >= 2) {
        const firstByte = buffer[0];
        const secondByte = buffer[1];
        const isFinal = (firstByte & 0x80) !== 0;
        const opcode = firstByte & 0x0f;
        const isMasked = (secondByte & 0x80) !== 0;
        let payloadLen = secondByte & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (buffer.length < 4) return;
          payloadLen = buffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buffer.length < 10) return;
          const bigLen = buffer.readBigUInt64BE(2);
          if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
            socket.destroy();
            return;
          }
          payloadLen = Number(bigLen);
          offset = 10;
        }

        if (payloadLen > MAX_PAYLOAD_BYTES) {
          socket.destroy();
          return;
        }

        const maskLen = isMasked ? 4 : 0;
        const totalFrameLen = offset + maskLen + payloadLen;
        if (buffer.length < totalFrameLen) return;

        const mask = isMasked ? buffer.subarray(offset, offset + 4) : null;
        const payload = Buffer.from(
          buffer.subarray(offset + maskLen, totalFrameLen)
        );
        buffer = buffer.subarray(totalFrameLen);

        if (isMasked && mask) {
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= mask[i & 3];
          }
        }

        if (opcode === 0x08) {
          // Close frame
          socket.end();
          return;
        }
        if (opcode === 0x09) {
          // Ping -> Pong
          socket.write(encodeWsPongFrame(payload));
          continue;
        }
        if (opcode === 0x01) {
          // A WebSocket message can be fragmented, including across UTF-8 characters.
          if (fragmentedText !== null) {
            socket.destroy();
            return;
          }
          if (isFinal) {
            handleClientMessage(client, payload.toString('utf8'));
          } else {
            fragmentedText = [payload];
            fragmentedTextBytes = payload.length;
          }
        } else if (opcode === 0x00) {
          if (fragmentedText === null) {
            socket.destroy();
            return;
          }
          fragmentedTextBytes += payload.length;
          if (fragmentedTextBytes > MAX_PAYLOAD_BYTES || fragmentedText.length >= 2048) {
            socket.destroy();
            return;
          }
          fragmentedText.push(payload);
          if (isFinal) {
            const text = Buffer.concat(fragmentedText, fragmentedTextBytes).toString('utf8');
            fragmentedText = null;
            fragmentedTextBytes = 0;
            handleClientMessage(client, text);
          }
        }
      }
    });

    const cleanup = () => removeClient(client);
    socket.on('close', cleanup);
    socket.on('error', cleanup);
    socket.on('end', cleanup);
  });
}

function handleClientMessage(client, rawText) {
  let msg;
  try {
    msg = JSON.parse(rawText);
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'hello': {
      if (typeof msg.name === 'string' && msg.name.trim()) {
        client.name = msg.name.trim().slice(0, 40);
      }
      if (typeof msg.deviceType === 'string' && msg.deviceType.trim()) {
        client.deviceType = msg.deviceType.trim().slice(0, 24);
      }
      if (typeof msg.room === 'string') {
        const nextKey = hashNetworkRoom(client.netIp, msg.room);
        if (nextKey !== client.roomKey) {
          joinRoom(client, nextKey);
        }
      }
      // The device now has the name it will be shown under, and every
      // device that is already in the room is told about it.
      const room = rooms.get(client.roomKey);
      const device = room && room.get(client.deviceId);
      if (device) {
        device.name = client.name;
        device.deviceType = client.deviceType;
        broadcastRoomPeers(client.roomKey);
      }
      break;
    }

    case 'signal':
    case 'relay-meta':
    case 'relay-chunk':
    case 'relay-ack':
    case 'relay-end':
    case 'relay-cancel':
    case 'text-share':
    case 'chat-typing': {
      const room = rooms.get(client.roomKey);
      if (!room) return;
      const targetId = msg.targetId;
      const outPayload = {
        ...msg,
        fromId: client.deviceId,
        fromName: client.name,
        fromDeviceType: client.deviceType,
      };

      if (targetId === '*' || targetId === 'ALL') {
        // Every device in the room, and never the device that sends.
        for (const device of room.values()) {
          for (const peer of device.clients.values()) {
            if (peer.deviceId !== client.deviceId) {
              sendJson(peer.socket, outPayload);
            }
          }
        }
      } else if (typeof targetId === 'string') {
        const peer = activeClientFor(room, targetId);
        if (peer) {
          sendJson(peer.socket, outPayload);
        }
      }
      break;
    }

    case 'ping': {
      sendJson(client.socket, { type: 'pong', ts: Date.now() });
      break;
    }
  }
}

// Run standalone HTTP + WebSocket server if executed directly
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const indexHtmlPath = path.join(__dirname, 'index.html');
  const httpServer = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    try {
      const html = fs.readFileSync(indexHtmlPath, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(html);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
    }
  });

  attachLocalShareWebSocket(httpServer);

  httpServer.listen(PORT, HOST, () => {
    console.log(`LocalShare signaling server listening on http://${HOST}:${PORT}`);
  });
}
