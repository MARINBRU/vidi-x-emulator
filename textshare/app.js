(function () {
  'use strict';

  // Small WebSocket frames keep the shared relay's memory usage bounded.
  const MAX_BYTES = 10 * 1024 * 1024;
  const CHUNK_BYTES = 32 * 1024;
  const MAX_CHUNKS = 1024;
  const MAX_INLINE_BYTES = 128 * 1024;
  const PREVIEW_CHARS = 100000;
  const ACK_TIMEOUT_MS = 15000;
  const INCOMING_TIMEOUT_MS = 60000;
  const INLINE_BLOCK_CHARS = 48000;
  const MAX_MESSAGE_CHARS = 2000000;

  // A paste this big becomes its own scrollable block instead of a message.
  const PASTE_BLOCK_MIN_CHARS = 320;
  const PASTE_BLOCK_MIN_LINES = 8;
  const PASTE_BLOCK_MIN_LINE_CHARS = 120;

  const TYPING_THROTTLE_MS = 700;
  const TYPING_IDLE_MS = 2500;
  const TYPING_EXPIRE_MS = 6000;

  // Warm, earthy room colours. Nothing here is a neon gradient.
  const PEER_COLORS = [
    '#e3a44a', '#c96a4b', '#a8b054', '#d4726f', '#c9a03f',
    '#b5763f', '#87a05c', '#cf8f6a', '#d99a4a', '#b8894a',
  ];

  const $ = (id) => document.getElementById(id);
  const ui = {
    connection: $('connectionStatus'),
    roomStatus: $('roomStatus'),
    deviceName: $('deviceName'),
    saveName: $('saveName'),
    roomCode: $('roomCode'),
    joinRoom: $('joinRoom'),
    peerCount: $('peerCount'),
    devicesList: $('devicesList'),
    chatTabs: $('chatTabs'),
    chatLog: $('chatLog'),
    typingLine: $('typingLine'),
    composer: $('composer'),
    textInput: $('textInput'),
    pasteText: $('pasteText'),
    sendText: $('sendText'),
    fileInput: $('fileInput'),
    pendingBlocks: $('pendingBlocks'),
    notice: $('notice'),
    clearChat: $('clearChat'),
  };

  function readSetting(key) {
    try { return localStorage.getItem(key) || ''; } catch { return ''; }
  }
  function writeSetting(key, value) {
    try { localStorage.setItem(key, value); } catch { /* Settings are optional. */ }
  }
  function cleanDeviceName(value) {
    const name = String(value || '').trim().slice(0, 40);
    if (!name || name === 'undefined' || name === 'null') return '';
    return name;
  }
  function deviceType() {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return 'Android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
    if (/Mac/i.test(ua)) return 'Mac';
    if (/Win/i.test(ua)) return 'Windows';
    if (/Linux/i.test(ua)) return 'Linux';
    return 'Device';
  }
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MiB';
  }
  function safeFileName(value) {
    const name = String(value || 'shared-file.bin').replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0, 180);
    return name && name !== '.' && name !== '..' ? name : 'shared-file.bin';
  }
  function makeId() {
    return 'ts-' + (typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
  }
  // The identity of this browser. It is kept in the browser and given to
  // the room when the connection is opened, so the same computer is the
  // same device however many pages of it are open, and however fast it
  // comes and goes. Without it the room would show one computer twice.
  function readDeviceId() {
    let id = readSetting('localshare_device_id');
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) {
      id = 'dev-' + (typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
      writeSetting('localshare_device_id', id);
    }
    return id;
  }
  function showNotice(text, isError = false) {
    ui.notice.textContent = text;
    ui.notice.classList.toggle('error', isError);
  }
  function peerColor(id) {
    const key = String(id || '');
    let hash = 0;
    for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
    return PEER_COLORS[hash % PEER_COLORS.length];
  }
  function initials(name) {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2);
    return parts[0][0] + parts[parts.length - 1][0];
  }
  function isImageType(mime, name) {
    if (typeof mime === 'string' && mime.startsWith('image/')) return true;
    return /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(String(name || ''));
  }
  function isVideoType(mime, name) {
    if (typeof mime === 'string' && mime.startsWith('video/')) return true;
    return /\.(mp4|webm|ogv|mov|mkv|m4v)$/i.test(String(name || ''));
  }
  function isTextType(mime, name) {
    const type = typeof mime === 'string' ? mime : '';
    if (type.startsWith('text/') || type === 'application/json') return true;
    if (type.includes('javascript') || type.includes('xml') || type.includes('x-sh')) return true;
    return /\.(txt|md|csv|tsv|log|json|xml|ya?ml|ini|html?|css|js|ts|py|ino|cpp|c|h|hpp|sh|rs|go|java|kt|sql)$/i.test(String(name || ''));
  }

  const myDeviceType = deviceType();
  const deviceId = readDeviceId();
  let myName = cleanDeviceName(readSetting('localshare_device_name')) ||
    myDeviceType + ' #' + Math.floor(100 + Math.random() * 900);
  let room = readSetting('localshare_custom_room').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24);
  let socket = null;
  let connected = false;
  let peers = [];
  let sending = false;
  let reconnectTimer = null;
  let activeTab = 'ALL';
  let myPeerId = '';
  let typingSentAt = 0;
  let typingTarget = '';
  let typingIdleTimer = null;
  const pendingAcks = new Map();
  const incoming = new Map();
  const activeOutgoing = new Set();
  const rejectedOutgoing = new Set();
  const messages = [];
  const pendingBlocks = [];
  const chatTransfers = new Map();
  const typingPeers = new Map();
  const knownPeers = new Map();

  ui.deviceName.value = myName;
  ui.roomCode.value = room;

  function isPeerOnline(id) {
    return peers.some((peer) => peer.id === id);
  }
  function peerById(id) {
    return peers.find((peer) => peer.id === id) || null;
  }
  function knownPeer(id) {
    return knownPeers.get(id) || null;
  }
  function activeTargetId() {
    return activeTab === 'ALL' ? 'ALL' : activeTab;
  }
  function selectedTargets() {
    if (!connected) return [];
    if (activeTab === 'ALL') return peers.slice();
    const peer = peerById(activeTab);
    return peer ? [peer] : [];
  }
  function refreshActions() {
    const canSend = !sending && selectedTargets().length > 0;
    const hasContent = ui.textInput.value.trim().length > 0 || pendingBlocks.length > 0;
    ui.sendText.disabled = !canSend || !hasContent;
    ui.fileInput.disabled = sending;
    ui.joinRoom.disabled = sending;
    ui.roomCode.disabled = sending;
  }

  /* ------------------------------------------------------------------ *
   * Room list, tabs and typing indicators
   * ------------------------------------------------------------------ */

  function renderPeers() {
    ui.peerCount.textContent = '(' + peers.length + ')';

    ui.devicesList.replaceChildren();
    if (!peers.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = connected
        ? 'No other devices yet. Open TextShare or LocalShare on another device.'
        : 'Waiting for a connection…';
      ui.devicesList.appendChild(empty);
    } else {
      for (const peer of peers) {
        const row = document.createElement('div');
        row.className = 'device';
        row.dataset.peerId = peer.id;
        const name = document.createElement('div');
        name.className = 'device-name';
        const dot = document.createElement('span');
        dot.className = 'peer-dot';
        dot.style.setProperty('--peer-color', peerColor(peer.id));
        const label = document.createElement('strong');
        label.textContent = (peer.name || 'Device') + ' (' + (peer.deviceType || 'Device') + ')';
        name.append(dot, label);
        const typing = document.createElement('span');
        typing.className = 'peer-typing';
        const state = typingPeers.get(peer.id);
        typing.textContent = state ? 'typing…' : '';
        const choose = document.createElement('button');
        choose.type = 'button';
        choose.textContent = 'Chat';
        choose.disabled = sending;
        choose.addEventListener('click', () => {
          activeTab = peer.id;
          renderTabs();
          renderMessages();
          renderTyping();
          ui.textInput.focus();
        });
        row.append(name, typing, choose);
        ui.devicesList.appendChild(row);
      }
    }
    renderTabs();
    renderMessages();
    refreshActions();
    if (activeTab !== 'ALL') {
      const peer = knownPeer(activeTab);
      if (peer && !peer.online) {
        showNotice((peer.name || 'That device') + ' left the room. Pick another tab to keep sending privately.');
      }
    }
  }

  function renderTabs() {
    const fragment = document.createDocumentFragment();
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'chat-tab';
    all.setAttribute('role', 'tab');
    all.setAttribute('aria-selected', String(activeTab === 'ALL'));
    all.textContent = 'All';
    all.title = 'Send to every device in the room';
    all.addEventListener('click', () => {
      activeTab = 'ALL';
      renderTabs();
      renderMessages();
      renderTyping();
      ui.textInput.focus();
    });
    fragment.appendChild(all);

    for (const peer of knownPeers.values()) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'chat-tab' + (peer.online ? '' : ' offline');
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(activeTab === peer.id));
      const dot = document.createElement('span');
      dot.className = 'peer-dot';
      dot.style.setProperty('--peer-color', peerColor(peer.id));
      const label = document.createElement('span');
      label.textContent = peer.name || 'Device';
      tab.append(dot, label);
      if (typingPeers.has(peer.id)) {
        const typing = document.createElement('span');
        typing.className = 'chat-tab-typing';
        typing.textContent = '…';
        tab.appendChild(typing);
      }
      tab.addEventListener('click', () => {
        activeTab = peer.id;
        renderTabs();
        renderMessages();
        renderTyping();
        ui.textInput.focus();
      });
      fragment.appendChild(tab);
    }
    ui.chatTabs.replaceChildren(fragment);
  }

  function renderTyping() {
    const now = Date.now();
    for (const [id, state] of Array.from(typingPeers.entries())) {
      if (state.until < now) typingPeers.delete(id);
    }
    const rows = ui.devicesList.querySelectorAll('.device');
    rows.forEach((row) => {
      const label = row.querySelector('.peer-typing');
      if (!label) return;
      const id = row.dataset.peerId || '';
      label.textContent = typingPeers.has(id) ? 'typing…' : '';
    });
    // The line follows the open conversation, so a private chat is not disturbed.
    const names = [];
    for (const [id, state] of typingPeers) {
      if (activeTab !== 'ALL' && id !== activeTab) continue;
      names.push(state.name);
    }
    if (!names.length) {
      ui.typingLine.textContent = '';
      return;
    }
    ui.typingLine.textContent = names.length === 1
      ? names[0] + ' is typing…'
      : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] + ' are typing…';
  }

  function noteTyping() {
    renderTyping();
    if (!connected || sending) return;
    const now = Date.now();
    if (now - typingSentAt > TYPING_THROTTLE_MS) {
      typingSentAt = now;
      typingTarget = activeTargetId();
      tryPacket({ type: 'chat-typing', targetId: typingTarget, typing: true });
    }
    clearTimeout(typingIdleTimer);
    typingIdleTimer = setTimeout(stopTyping, TYPING_IDLE_MS);
  }
  function stopTyping() {
    clearTimeout(typingIdleTimer);
    if (!typingSentAt) return;
    typingSentAt = 0;
    // Tell the same device we announced, even if the tab changed meanwhile.
    tryPacket({ type: 'chat-typing', targetId: typingTarget || activeTargetId(), typing: false });
    typingTarget = '';
  }
  setInterval(renderTyping, 1000);

  /* ------------------------------------------------------------------ *
   * Connection
   * ------------------------------------------------------------------ */

  function wsUrl() {
    const url = new URL('/textshare/ws', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('device', deviceId);
    if (room) url.searchParams.set('room', room);
    return url.toString();
  }
  function sendPacket(packet) {
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error('Connection lost');
    socket.send(JSON.stringify(packet));
  }
  function tryPacket(packet) {
    try { sendPacket(packet); return true; } catch { return false; }
  }
  function sendHello() {
    tryPacket({ type: 'hello', name: myName, deviceType: myDeviceType, room });
  }
  function setConnection(text, online) {
    ui.connection.textContent = text;
    ui.connection.classList.toggle('online', online);
  }
  function rejectAllAcks(reason) {
    for (const [key, pending] of pendingAcks) {
      clearTimeout(pending.timer);
      pendingAcks.delete(key);
      pending.reject(new Error(reason));
    }
  }
  function connect() {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    setConnection('Connecting…', false);
    let current;
    try {
      current = new WebSocket(wsUrl());
    } catch {
      setConnection('Reconnecting…', false);
      reconnectTimer = setTimeout(connect, 2000);
      return;
    }
    socket = current;
    current.addEventListener('open', () => {
      if (socket !== current) return;
      connected = true;
      setConnection('Connected', true);
      sendHello();
      refreshActions();
    });
    current.addEventListener('message', (event) => {
      if (socket !== current) return;
      try { handleMessage(JSON.parse(event.data)); } catch { /* Ignore invalid packets. */ }
    });
    current.addEventListener('close', () => {
      if (socket !== current) return;
      socket = null;
      connected = false;
      setConnection('Reconnecting…', false);
      ui.roomStatus.textContent = 'Connection lost';
      peers = [];
      typingPeers.clear();
      renderTyping();
      rejectAllAcks('Connection lost');
      for (const state of Array.from(incoming.values())) failIncoming(state, 'Connection lost');
      renderPeers();
      reconnectTimer = setTimeout(connect, 2000);
    });
  }
  setInterval(() => tryPacket({ type: 'ping' }), 25000);

  function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'peers': {
        if (typeof msg.selfId === 'string') myPeerId = msg.selfId;
        peers = Array.isArray(msg.peers) ? msg.peers.filter((peer) =>
          peer && typeof peer.id === 'string' && typeof peer.name === 'string') : [];
        for (const peer of knownPeers.values()) {
          if (!isPeerOnline(peer.id)) peer.online = false;
        }
        for (const peer of peers) {
          // A device keeps its name when it comes back, so it is the same
          // entry and not a new one.
          knownPeers.set(peer.id, { ...peer, online: true });
        }
        ui.roomStatus.textContent = (msg.roomMode === 'custom' ? 'Room: ' : 'Automatic room: ') + (msg.roomId || '—');
        for (const [key, pending] of pendingAcks) {
          if (!isPeerOnline(pending.peerId)) {
            clearTimeout(pending.timer);
            pendingAcks.delete(key);
            pending.reject(new Error('Device disconnected'));
          }
        }
        for (const state of Array.from(incoming.values())) {
          if (!isPeerOnline(state.fromId)) failIncoming(state, 'Device disconnected');
        }
        renderPeers();
        break;
      }
      case 'text-share': receiveMessage(msg); break;
      case 'chat-typing': {
        if (typeof msg.fromId !== 'string') break;
        if (msg.typing) {
          typingPeers.set(msg.fromId, { name: msg.fromName || 'Device', until: Date.now() + TYPING_EXPIRE_MS });
        } else {
          typingPeers.delete(msg.fromId);
        }
        renderTyping();
        renderTabs();
        break;
      }
      case 'relay-meta': receiveMeta(msg); break;
      case 'relay-chunk': receiveChunk(msg); break;
      case 'relay-end': receiveEnd(msg); break;
      case 'relay-cancel': receiveCancel(msg); break;
      case 'relay-ack': {
        const key = String(msg.transferId) + ':' + String(msg.chunkIndex);
        const pending = pendingAcks.get(key);
        if (pending && pending.peerId === msg.fromId) {
          clearTimeout(pending.timer);
          pendingAcks.delete(key);
          pending.resolve();
        }
        break;
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * Messages
   * ------------------------------------------------------------------ */

  function visibleMessages() {
    if (activeTab === 'ALL') return messages;
    // A participant tab shows that participant's messages plus the room talk
    // that everybody saw, so the conversation still reads in order.
    return messages.filter((message) =>
      message.fromId === activeTab ||
      message.targetId === 'ALL' ||
      (message.mine && message.targetId === activeTab));
  }

  function renderMessages() {
    const list = visibleMessages();
    const fragment = document.createDocumentFragment();
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'empty chat-empty';
      empty.textContent = 'No messages yet. Say hello.';
      fragment.appendChild(empty);
    } else {
      for (const message of list) fragment.appendChild(renderMessage(message));
    }
    ui.chatLog.replaceChildren(fragment);
    ui.chatLog.scrollTop = ui.chatLog.scrollHeight;
  }

  function renderMessage(message) {
    const article = document.createElement('article');
    article.className = 'chat-message' + (message.mine ? ' mine' : '');
    article.dataset.chatId = message.id;
    const color = message.mine ? peerColor(myPeerId) : peerColor(message.fromId);
    article.style.setProperty('--peer-color', color);

    const avatar = document.createElement('div');
    avatar.className = 'chat-avatar';
    avatar.textContent = initials(message.mine ? myName : message.fromName);

    const body = document.createElement('div');
    body.className = 'chat-body';
    const meta = document.createElement('div');
    meta.className = 'chat-meta';
    const name = document.createElement('span');
    name.className = 'chat-name';
    name.textContent = message.mine ? 'You' : (message.fromName || 'Device');
    const time = document.createElement('time');
    time.textContent = formatTime(message.ts);
    meta.append(name, time);

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    if (message.text) {
      const text = document.createElement('p');
      text.className = 'chat-text';
      text.textContent = message.text;
      bubble.appendChild(text);
    }
    for (const block of message.blocks || []) bubble.appendChild(renderBlock(block));

    body.append(meta, bubble);
    article.append(avatar, body);
    return article;
  }

  function formatTime(ts) {
    const date = new Date(ts);
    const pad = (value) => String(value).padStart(2, '0');
    return pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function blockTitle(block) {
    if (block.kind === 'pasted') {
      const lines = block.lines || (block.text ? block.text.split('\n').length : 0);
      return 'Pasted text · ' + (lines || 1) + (lines === 1 ? ' line' : ' lines');
    }
    return block.name || 'Shared file';
  }

  function renderBlock(block) {
    const wrap = document.createElement('div');
    wrap.className = 'chat-block';
    const transfer = block.chatId ? chatTransfers.get(block.chatId) : null;

    const head = document.createElement('div');
    head.className = 'chat-block-head';
    const title = document.createElement('span');
    title.className = 'chat-block-title';
    title.textContent = blockTitle(block);
    head.appendChild(title);

    const actions = document.createElement('div');
    actions.className = 'chat-block-actions';
    const copyText = block.kind === 'pasted'
      ? (block.text || (transfer && transfer.text) || '')
      : (transfer && isTextType(transfer.type, transfer.name) ? transfer.text : '');
    if (copyText) {
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'ghost';
      copy.textContent = 'Copy';
      copy.addEventListener('click', async () => {
        try {
          await copyTextToClipboard(copyText);
          showNotice('Copied to the clipboard.');
        } catch {
          showNotice('Could not copy automatically. Select the text and copy it by hand.', true);
        }
      });
      actions.appendChild(copy);
    }
    if (transfer && transfer.blob) {
      const download = document.createElement('button');
      download.type = 'button';
      download.className = 'ghost';
      download.textContent = 'Download';
      download.addEventListener('click', () => {
        try { downloadBlob(transfer.blob, transfer.name); }
        catch { showNotice('Could not download this file in your browser.', true); }
      });
      actions.appendChild(download);
    }
    head.appendChild(actions);
    wrap.appendChild(head);

    if (block.kind === 'pasted' && block.text) {
      const body = document.createElement('pre');
      body.className = 'chat-block-body';
      body.textContent = block.text.slice(0, PREVIEW_CHARS);
      wrap.appendChild(body);
      if (block.text.length > PREVIEW_CHARS) {
        const hint = document.createElement('div');
        hint.className = 'chat-block-status';
        hint.textContent = 'Preview shortened. Copy or download contains the complete text.';
        wrap.appendChild(hint);
      }
      return wrap;
    }

    if (!transfer) {
      const status = document.createElement('div');
      status.className = 'chat-block-status';
      status.textContent = block.kind === 'pasted'
        ? 'Receiving pasted text…'
        : 'Receiving ' + (block.name || 'file') + '…';
      wrap.appendChild(status);
      return wrap;
    }

    if (isImageType(transfer.type, transfer.name)) {
      const image = document.createElement('img');
      image.className = 'chat-block-media';
      image.alt = transfer.name;
      image.src = transfer.url;
      wrap.appendChild(image);
    } else if (isVideoType(transfer.type, transfer.name)) {
      const video = document.createElement('video');
      video.className = 'chat-block-media';
      video.controls = true;
      video.preload = 'metadata';
      video.src = transfer.url;
      wrap.appendChild(video);
    } else if (isTextType(transfer.type, transfer.name)) {
      const body = document.createElement('pre');
      body.className = 'chat-block-body';
      body.textContent = (transfer.text || '').slice(0, PREVIEW_CHARS);
      wrap.appendChild(body);
      if ((transfer.text || '').length > PREVIEW_CHARS) {
        const hint = document.createElement('div');
        hint.className = 'chat-block-status';
        hint.textContent = 'Preview shortened. Copy or download contains the complete text.';
        wrap.appendChild(hint);
      }
    } else {
      const status = document.createElement('div');
      status.className = 'chat-block-status';
      status.textContent = formatBytes(transfer.blob.size) + ' · ' + (transfer.type || 'unknown type');
      wrap.appendChild(status);
    }
    return wrap;
  }

  function receiveMessage(msg) {
    if (typeof msg.text !== 'string' && !Array.isArray(msg.blocks)) return;
    if (typeof msg.text === 'string' && msg.text.length > MAX_MESSAGE_CHARS) return;
    const blocks = Array.isArray(msg.blocks) ? msg.blocks.filter((block) =>
      block && typeof block === 'object' && (block.kind === 'pasted' || block.kind === 'file')) : [];
    const chatId = typeof msg.chatId === 'string' ? msg.chatId : makeId();
    messages.push({
      id: chatId,
      fromId: typeof msg.fromId === 'string' ? msg.fromId : 'unknown',
      fromName: typeof msg.fromName === 'string' ? msg.fromName : 'Device',
      mine: false,
      targetId: typeof msg.targetId === 'string' ? msg.targetId : 'ALL',
      text: typeof msg.text === 'string' ? msg.text : '',
      blocks: blocks.map((block) => ({
        kind: block.kind,
        name: typeof block.name === 'string' ? block.name : '',
        mime: typeof block.mime === 'string' ? block.mime : '',
        size: Number.isSafeInteger(block.size) ? block.size : 0,
        text: typeof block.text === 'string' ? block.text : '',
        lines: Number.isSafeInteger(block.lines) ? block.lines : 0,
        chatId: typeof block.chatId === 'string' ? block.chatId : chatId,
        transferId: typeof block.transferId === 'string' ? block.transferId : '',
      })),
      ts: Date.now(),
    });
    renderMessages();
  }

  /* ------------------------------------------------------------------ *
   * Composer: pasted blocks and attachments
   * ------------------------------------------------------------------ */

  function looksLikeBulkText(text) {
    if (typeof text !== 'string' || !text.length) return false;
    if (text.length >= PASTE_BLOCK_MIN_CHARS) return true;
    const lines = text.split('\n').length;
    return lines >= PASTE_BLOCK_MIN_LINES && text.length >= PASTE_BLOCK_MIN_LINE_CHARS;
  }

  function addPendingBlock(block) {
    pendingBlocks.push(block);
    renderPendingBlocks();
    refreshActions();
  }
  function removePendingBlock(index) {
    const block = pendingBlocks[index];
    if (block && block.previewUrl) {
      try { URL.revokeObjectURL(block.previewUrl); } catch { /* The browser frees it anyway. */ }
    }
    pendingBlocks.splice(index, 1);
    renderPendingBlocks();
    refreshActions();
  }

  function renderPendingBlocks() {
    const fragment = document.createDocumentFragment();
    pendingBlocks.forEach((block, index) => {
      const card = document.createElement('div');
      card.className = 'pending-block chat-block';

      const head = document.createElement('div');
      head.className = 'chat-block-head';
      const title = document.createElement('span');
      title.className = 'chat-block-title';
      if (block.kind === 'pasted') {
        const lines = block.text.split('\n').length;
        title.textContent = 'Pasted text · ' + lines + (lines === 1 ? ' line' : ' lines') + ' · ' + formatBytes(block.text.length);
      } else {
        title.textContent = (block.name || 'File') + ' · ' + formatBytes(block.size || 0);
      }
      const actions = document.createElement('div');
      actions.className = 'chat-block-actions';
      if (block.kind === 'pasted') {
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'ghost';
        copy.textContent = 'Copy';
        copy.addEventListener('click', async () => {
          try {
            await copyTextToClipboard(block.text);
            showNotice('Copied to the clipboard.');
          } catch {
            showNotice('Could not copy automatically. Select the text and copy it by hand.', true);
          }
        });
        actions.appendChild(copy);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ghost';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => removePendingBlock(index));
      actions.appendChild(remove);
      head.append(title, actions);
      card.appendChild(head);

      if (block.kind === 'pasted') {
        const body = document.createElement('pre');
        body.className = 'chat-block-body';
        body.textContent = block.text.slice(0, PREVIEW_CHARS);
        card.appendChild(body);
      } else if (block.previewUrl && isImageType(block.mime, block.name)) {
        const image = document.createElement('img');
        image.className = 'chat-block-media';
        image.alt = block.name;
        image.src = block.previewUrl;
        card.appendChild(image);
      }
      fragment.appendChild(card);
    });
    ui.pendingBlocks.replaceChildren(fragment);
  }

  function handlePastedText(text) {
    if (!looksLikeBulkText(text)) {
      const start = ui.textInput.selectionStart;
      const end = ui.textInput.selectionEnd;
      ui.textInput.setRangeText(text, start, end, 'end');
      ui.textInput.focus();
      autoGrow();
      refreshActions();
      showNotice('Text pasted.');
      return;
    }
    addPendingBlock({ kind: 'pasted', name: 'pasted-text.txt', text, size: text.length });
    ui.textInput.focus();
    showNotice('Large paste added as a block. Write your message and send it together.');
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return;
    }
    const temp = document.createElement('textarea');
    temp.value = text;
    temp.style.position = 'fixed';
    temp.style.opacity = '0';
    document.body.appendChild(temp);
    temp.select();
    try {
      if (!document.execCommand('copy')) throw new Error('Copy unavailable');
    } finally {
      temp.remove();
    }
  }
  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeFileName(name);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function autoGrow() {
    const height = ui.textInput.scrollHeight;
    if (!height) return;
    ui.textInput.style.height = 'auto';
    ui.textInput.style.height = Math.min(height, 220) + 'px';
  }

  /* ------------------------------------------------------------------ *
   * Sending
   * ------------------------------------------------------------------ */

  function buildWireBlocks(messageId, blocks) {
    const wireBlocks = [];
    const transfers = [];
    for (const block of blocks) {
      // Every block gets its own id so several blocks can travel in one message.
      const chatId = makeId();
      if (block.kind === 'pasted') {
        if (block.text.length <= INLINE_BLOCK_CHARS) {
          wireBlocks.push({
            kind: 'pasted', name: block.name, mime: 'text/plain', size: block.text.length,
            text: block.text, lines: block.text.split('\n').length, chatId,
          });
        } else {
          const transferId = makeId();
          const blob = new Blob([block.text], { type: 'text/plain;charset=utf-8' });
          wireBlocks.push({
            kind: 'pasted', name: block.name, mime: 'text/plain', size: block.text.length,
            lines: block.text.split('\n').length, chatId, transferId,
          });
          transfers.push({ blob, name: block.name, transferId, chatId, type: blob.type, text: block.text });
        }
      } else {
        const transferId = makeId();
        wireBlocks.push({
          kind: 'file', name: block.name, mime: block.mime || '', size: block.size || 0,
          chatId, transferId,
        });
        transfers.push({
          blob: block.blob,
          name: block.name,
          transferId,
          chatId,
          type: block.blob.type || block.mime || 'application/octet-stream',
        });
      }
    }
    return { wireBlocks, transfers };
  }

  async function sendCurrentMessage() {
    const text = ui.textInput.value;
    const blocks = pendingBlocks.slice();
    if ((!text.length && !blocks.length) || sending) return;
    const targets = selectedTargets();
    if (!targets.length) {
      const offline = activeTab !== 'ALL' ? knownPeer(activeTab) : null;
      showNotice(offline && !offline.online
        ? (offline.name || 'That device') + ' is no longer in the room. Pick another tab to keep sending.'
        : 'No device to send to. Wait for a device to join the room.', true);
      return;
    }
    const targetId = activeTargetId();
    const messageId = makeId();
    const built = buildWireBlocks(messageId, blocks);
    let wireBlocks = built.wireBlocks;
    let transfers = built.transfers;
    let body = text;

    // Keep one packet small enough for the relay; anything larger travels as a file.
    let packet = { type: 'text-share', targetId, text: body, chatId: messageId, blocks: wireBlocks };
    if (new Blob([JSON.stringify(packet)]).size > MAX_INLINE_BYTES) {
      for (const block of wireBlocks) {
        if (block.kind === 'pasted' && block.text) {
          const transferId = makeId();
          const blob = new Blob([block.text], { type: 'text/plain;charset=utf-8' });
          transfers.push({
            blob, name: block.name, transferId, chatId: block.chatId,
            type: blob.type, text: block.text,
          });
          block.transferId = transferId;
          delete block.text;
        }
      }
      packet = { type: 'text-share', targetId, text: body, chatId: messageId, blocks: wireBlocks };
      if (new Blob([JSON.stringify(packet)]).size > MAX_INLINE_BYTES) {
        const transferId = makeId();
        const chatId = makeId();
        const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
        transfers.push({ blob, name: 'message.txt', transferId, chatId, type: blob.type, text: body });
        wireBlocks = wireBlocks.concat([{
          kind: 'pasted', name: 'message.txt', mime: 'text/plain', size: body.length,
          lines: body.split('\n').length, chatId, transferId,
        }]);
        body = '';
        packet = { type: 'text-share', targetId, text: body, chatId: messageId, blocks: wireBlocks };
      }
    }

    const message = {
      id: messageId,
      fromId: myPeerId,
      fromName: myName,
      mine: true,
      targetId,
      text: body,
      blocks: wireBlocks,
      ts: Date.now(),
    };

    sending = true;
    renderPeers();
    try {
      sendPacket(packet);
      messages.push(message);
      // Keep a local copy so the sender sees the same preview, copy and download.
      for (const transfer of transfers) {
        if (transfer.chatId) applyChatTransfer(transfer.chatId, transfer.blob, transfer.name, transfer.type, transfer.text);
      }
      renderMessages();

      for (const block of pendingBlocks) {
        if (block.previewUrl) {
          try { URL.revokeObjectURL(block.previewUrl); } catch { /* The browser frees it anyway. */ }
        }
      }
      pendingBlocks.length = 0;
      renderPendingBlocks();
      ui.textInput.value = '';
      autoGrow();
      stopTyping();
      showNotice(targetId === 'ALL'
        ? 'Sent to every device in the room.'
        : 'Sent to ' + (peerById(targetId) ? peerById(targetId).name : 'the device') + '.');

      for (const transfer of transfers) {
        for (const peer of targets) {
          await transferBlob(transfer.blob, transfer.name, peer, {
            transferId: transfer.transferId,
            chatId: transfer.chatId || messageId,
          });
        }
      }
    } catch (error) {
      showNotice('Could not send: ' + (error instanceof Error ? error.message : 'connection lost'), true);
    } finally {
      sending = false;
      renderPeers();
    }
  }

  /* ------------------------------------------------------------------ *
   * File relay
   * ------------------------------------------------------------------ */

  function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }
  function fromBase64(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  function transferKey(fromId, transferId) { return fromId + '\u0000' + transferId; }
  function refreshIncomingTimer(state) {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => failIncoming(state, 'Transfer timed out'), INCOMING_TIMEOUT_MS);
  }
  function failIncoming(state, reason) {
    clearTimeout(state.timer);
    incoming.delete(state.key);
    const transfer = state.chatId ? chatTransfers.get(state.chatId) : null;
    if (transfer) transfer.error = reason;
    else if (state.entry) state.entry.finish(reason);
    renderMessages();
  }
  function rejectIncoming(msg, reason) {
    tryPacket({ type: 'relay-cancel', targetId: msg.fromId, transferId: msg.transferId, reason });
    if (msg.chatId) return;
    showNotice('A shared file was rejected: ' + reason, true);
  }
  function receiveMeta(msg) {
    if (typeof msg.fromId !== 'string' || typeof msg.transferId !== 'string' || msg.transferId.length > 128) return;
    const key = transferKey(msg.fromId, msg.transferId);
    if (incoming.has(key)) return;
    if (!Number.isSafeInteger(msg.fileSize) || msg.fileSize < 0 || msg.fileSize > MAX_BYTES ||
        !Number.isSafeInteger(msg.totalChunks) || msg.totalChunks < 1 || msg.totalChunks > MAX_CHUNKS) {
      rejectIncoming(msg, 'File is too large or invalid (maximum 10 MiB)');
      return;
    }
    if (incoming.size >= 5) {
      rejectIncoming(msg, 'Too many transfers at once');
      return;
    }
    const name = safeFileName(msg.fileName);
    const chatId = typeof msg.chatId === 'string' ? msg.chatId : '';
    const state = {
      key, fromId: msg.fromId, transferId: msg.transferId,
      fileName: name, fileSize: msg.fileSize,
      fileType: typeof msg.fileType === 'string' ? msg.fileType.slice(0, 120) : 'application/octet-stream',
      totalChunks: msg.totalChunks, chunks: [], bytes: 0, timer: null, chatId, entry: null,
    };
    incoming.set(key, state);
    refreshIncomingTimer(state);
  }
  function receiveChunk(msg) {
    const state = incoming.get(transferKey(msg.fromId, msg.transferId));
    if (!state) return;
    if (!Number.isSafeInteger(msg.chunkIndex) || msg.chunkIndex !== state.chunks.length ||
        typeof msg.data !== 'string' || msg.data.length > 90000) {
      failIncoming(state, 'Invalid file data');
      tryPacket({ type: 'relay-cancel', targetId: state.fromId, transferId: state.transferId, reason: 'Invalid file data' });
      return;
    }
    let bytes;
    try { bytes = fromBase64(msg.data); } catch {
      failIncoming(state, 'Invalid file data');
      tryPacket({ type: 'relay-cancel', targetId: state.fromId, transferId: state.transferId, reason: 'Invalid file data' });
      return;
    }
    if (bytes.length > 65536 || state.bytes + bytes.length > state.fileSize || state.chunks.length >= state.totalChunks) {
      failIncoming(state, 'Invalid file data');
      tryPacket({ type: 'relay-cancel', targetId: state.fromId, transferId: state.transferId, reason: 'Invalid file data' });
      return;
    }
    state.bytes += bytes.length;
    state.chunks.push(bytes);
    refreshIncomingTimer(state);
    if (msg.chunkIndex % 4 === 3 || msg.chunkIndex === state.totalChunks - 1) {
      tryPacket({ type: 'relay-ack', targetId: state.fromId, transferId: state.transferId, chunkIndex: msg.chunkIndex });
    }
  }
  function receiveEnd(msg) {
    const state = incoming.get(transferKey(msg.fromId, msg.transferId));
    if (!state) return;
    clearTimeout(state.timer);
    incoming.delete(state.key);
    if (state.chunks.length !== state.totalChunks || state.bytes !== state.fileSize) {
      failIncoming(state, 'Incomplete transfer');
      return;
    }
    const blob = new Blob(state.chunks, { type: state.fileType });
    if (state.chatId) {
      applyChatTransfer(state.chatId, blob, state.fileName, state.fileType);
      return;
    }
    // A file that arrives outside a chat message still belongs in the room.
    const messageId = makeId();
    const message = {
      id: messageId,
      fromId: msg.fromId || '',
      fromName: msg.fromName || 'Device',
      mine: false,
      targetId: 'ALL',
      text: 'Shared a file: ' + state.fileName,
      blocks: [{ kind: 'file', name: state.fileName, mime: state.fileType, size: state.fileSize, chatId: messageId }],
      ts: Date.now(),
    };
    messages.push(message);
    applyChatTransfer(messageId, blob, state.fileName, state.fileType);
    renderMessages();
  }
  function applyChatTransfer(chatId, blob, name, type, knownText) {
    const previous = chatTransfers.get(chatId);
    if (previous && previous.url) {
      try { URL.revokeObjectURL(previous.url); } catch { /* The browser frees it anyway. */ }
    }
    const transfer = { blob, name, type, url: URL.createObjectURL(blob), text: knownText || '' };
    chatTransfers.set(chatId, transfer);
    if (!knownText && isTextType(type, name)) {
      blob.text().then((text) => {
        transfer.text = text;
        renderMessages();
      }).catch(() => {});
    }
    renderMessages();
  }
  function receiveCancel(msg) {
    const state = incoming.get(transferKey(msg.fromId, msg.transferId));
    if (state) failIncoming(state, 'Transfer cancelled');
    const key = transferKey(msg.fromId, msg.transferId);
    if (!activeOutgoing.has(key)) return;
    rejectedOutgoing.add(key);
    for (const [ackKey, pending] of pendingAcks) {
      if (pending.peerId === msg.fromId && pending.transferId === msg.transferId) {
        clearTimeout(pending.timer);
        pendingAcks.delete(ackKey);
        pending.reject(new Error('The other device declined the transfer'));
      }
    }
  }
  function sendChunkAndWait(packet, peerId) {
    return new Promise((resolve, reject) => {
      const key = packet.transferId + ':' + packet.chunkIndex;
      const timer = setTimeout(() => {
        pendingAcks.delete(key);
        reject(new Error('The other device did not confirm the transfer'));
      }, ACK_TIMEOUT_MS);
      pendingAcks.set(key, { resolve, reject, timer, peerId, transferId: packet.transferId });
      try { sendPacket(packet); } catch (error) {
        clearTimeout(timer);
        pendingAcks.delete(key);
        reject(error);
      }
    });
  }
  async function transferBlob(blob, name, peer, options) {
    const transferId = options.transferId || makeId();
    const key = transferKey(peer.id, transferId);
    const totalChunks = Math.max(1, Math.ceil(blob.size / CHUNK_BYTES));
    activeOutgoing.add(key);
    try {
      if (!isPeerOnline(peer.id)) throw new Error('Device disconnected');
      sendPacket({
        type: 'relay-meta', targetId: peer.id, transferId,
        fileName: safeFileName(name), fileSize: blob.size,
        fileType: blob.type || 'application/octet-stream', totalChunks,
        transport: 'LAN Relay', chatId: options.chatId || '',
      });
      for (let i = 0; i < totalChunks; i++) {
        const buffer = await blob.slice(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES).arrayBuffer();
        if (!isPeerOnline(peer.id)) throw new Error('Device disconnected');
        if (rejectedOutgoing.has(key)) throw new Error('The other device declined the transfer');
        const packet = { type: 'relay-chunk', targetId: peer.id, transferId, chunkIndex: i, data: toBase64(buffer) };
        if (i % 4 === 3 || i === totalChunks - 1) await sendChunkAndWait(packet, peer.id);
        else sendPacket(packet);
      }
      sendPacket({ type: 'relay-end', targetId: peer.id, transferId });
      return true;
    } catch (error) {
      tryPacket({ type: 'relay-cancel', targetId: peer.id, transferId });
      return false;
    } finally {
      activeOutgoing.delete(key);
      rejectedOutgoing.delete(key);
    }
  }

  /* ------------------------------------------------------------------ *
   * Wiring
   * ------------------------------------------------------------------ */

  ui.saveName.addEventListener('click', () => {
    const value = cleanDeviceName(ui.deviceName.value);
    if (!value) { showNotice('Enter a device name.', true); return; }
    myName = value;
    ui.deviceName.value = myName;
    writeSetting('localshare_device_name', myName);
    sendHello();
    showNotice('Device name saved.');
  });
  ui.joinRoom.addEventListener('click', () => {
    const value = ui.roomCode.value.trim();
    if (value && !/^[a-z0-9_-]{1,24}$/i.test(value)) {
      showNotice('Room codes can contain letters, numbers, hyphens and underscores only.', true);
      return;
    }
    room = value.toLowerCase();
    ui.roomCode.value = room;
    writeSetting('localshare_custom_room', room);
    peers = [];
    activeTab = 'ALL';
    renderPeers();
    ui.roomStatus.textContent = connected ? 'Joining…' : 'Waiting for connection…';
    sendHello();
    showNotice(room ? 'Joining room ' + room + '.' : 'Returning to automatic discovery.');
  });
  ui.textInput.addEventListener('input', () => {
    autoGrow();
    refreshActions();
    noteTyping();
  });
  ui.textInput.addEventListener('paste', (event) => {
    const data = event.clipboardData;
    const text = data ? data.getData('text/plain') : '';
    if (!looksLikeBulkText(text)) return;
    event.preventDefault();
    addPendingBlock({ kind: 'pasted', name: 'pasted-text.txt', text, size: text.length });
    showNotice('Large paste added as a block. Write your message and send it together.');
  });
  ui.textInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    sendCurrentMessage();
  });
  ui.composer.addEventListener('submit', (event) => {
    event.preventDefault();
    sendCurrentMessage();
  });
  ui.pasteText.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) throw new Error('Clipboard unavailable');
      const text = await navigator.clipboard.readText();
      handlePastedText(text);
    } catch {
      ui.textInput.focus();
      showNotice('Click the text box and paste with Ctrl+V or Cmd+V.', true);
    }
  });
  ui.fileInput.addEventListener('change', () => {
    const files = Array.from(ui.fileInput.files || []);
    ui.fileInput.value = '';
    if (!files.length) return;
    const tooLarge = files.find((file) => file.size > MAX_BYTES);
    if (tooLarge) { showNotice(tooLarge.name + ' exceeds the 10 MiB limit.', true); return; }
    for (const file of files) {
      const block = {
        kind: 'file',
        name: safeFileName(file.name),
        mime: file.type || '',
        size: file.size,
        blob: file,
      };
      if (isImageType(block.mime, block.name)) {
        try { block.previewUrl = URL.createObjectURL(file); } catch { /* A preview is optional. */ }
      }
      addPendingBlock(block);
    }
    showNotice(files.length === 1
      ? 'Attached ' + files[0].name + '. Send the message to share it.'
      : 'Attached ' + files.length + ' files. Send the message to share them.');
    ui.textInput.focus();
  });
  ui.sendText.addEventListener('click', sendCurrentMessage);
  if (ui.clearChat) {
    ui.clearChat.addEventListener('click', () => {
      messages.length = 0;
      for (const transfer of chatTransfers.values()) {
        if (transfer.url) {
          try { URL.revokeObjectURL(transfer.url); } catch { /* The browser frees it anyway. */ }
        }
      }
      chatTransfers.clear();
      renderMessages();
      showNotice('Chat cleared.');
    });
  }

  renderPeers();
  renderMessages();
  connect();
})();
