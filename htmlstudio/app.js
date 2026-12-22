(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Storage. The workspace lives in cookies so it survives a reload without a
  // server. Cookies hold roughly four kilobytes each, so the payload is split
  // into chunks. The cookies are scoped to /htmlstudio so they never bloat the
  // request headers of the other pages, and the total is capped well below the
  // header limits that Nginx and Cloudflare enforce. Anything bigger spills
  // into localStorage, and the badge in the header says which one is in use.
  // ---------------------------------------------------------------------------
  const META_COOKIE = 'htmleditor_meta';
  const CHUNK_PREFIX = 'htmleditor_c';
  const ACTIVE_COOKIE = 'htmleditor_active';
  const BACKUP_KEY = 'htmleditor_backup';
  const COOKIE_PATH = '/htmlstudio';
  const CHUNK_SIZE = 3000;
  const MAX_CHUNKS = 5; // about 15 KB of cookies, safe for the header limits
  const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // one year

  const SAVE_DEBOUNCE_MS = 500;
  const PREVIEW_DEBOUNCE_MS = 250;

  const $ = (id) => document.getElementById(id);
  const ui = {
    tabBar: $('tabBar'),
    newTab: $('newTab'),
    docName: $('docName'),
    copyCode: $('copyCode'),
    downloadFile: $('downloadFile'),
    clearDoc: $('clearDoc'),
    openFile: $('openFile'),
    lineNumbers: $('lineNumbers'),
    codeEditor: $('codeEditor'),
    saveState: $('saveState'),
    docStats: $('docStats'),
    storageMode: $('storageMode'),
    preview: $('preview'),
    previewStage: $('previewStage'),
    refreshPreview: $('refreshPreview'),
    studio: $('studio'),
    splitter: $('splitter'),
    suggestToggle: $('suggestToggle'),
    suggestList: $('suggestList'),
    editorPane: document.querySelector('.editor-pane'),
    codeArea: document.querySelector('.code-area'),
  };

  function readCookies() {
    const map = {};
    if (!document.cookie) return map;
    for (const part of document.cookie.split(';')) {
      const index = part.indexOf('=');
      if (index === -1) continue;
      const key = part.slice(0, index).trim();
      const value = part.slice(index + 1).trim();
      if (key) map[key] = value;
    }
    return map;
  }
  function setCookie(name, value, maxAge) {
    document.cookie = name + '=' + value + '; path=' + COOKIE_PATH + '; max-age=' +
      (maxAge || COOKIE_MAX_AGE) + '; SameSite=Lax';
  }
  function deleteCookie(name) {
    document.cookie = name + '=; path=' + COOKIE_PATH + '; max-age=0; SameSite=Lax';
    document.cookie = name + '=; path=/; max-age=0; SameSite=Lax';
  }
  function purgeChunkCookies() {
    const cookies = readCookies();
    for (const key of Object.keys(cookies)) {
      if (key.startsWith(CHUNK_PREFIX)) deleteCookie(key);
    }
  }

  function makeId() {
    return 'doc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  const STARTER_HTML = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <title>Untitled</title>',
    '  <style>',
    '    body { font-family: system-ui, sans-serif; margin: 0; padding: 32px; }',
    '    h1 { color: #b5763f; }',
    '  </style>',
    '</head>',
    '<body>',
    '  <h1>Hello from HTML Studio</h1>',
    '  <p>Edit the code on the left and watch the preview on the right.</p>',
    '</body>',
    '</html>',
  ].join('\n');

  function makeDocument(name, html) {
    return { id: makeId(), name: name || 'Untitled', html: html === undefined ? STARTER_HTML : html, savedAt: Date.now() };
  }

  // The live workspace in memory. Cookies are only the persistence layer.
  let docs = [];
  let activeId = '';
  let saveTimer = null;
  let previewTimer = null;
  let lastSavedAt = 0;
  let storageMode = 'cookies';
  // Only write to the browser when something actually changed, so a second
  // studio tab cannot overwrite the workspace with its own default page.
  let dirty = false;

  function activeDoc() {
    return docs.find((doc) => doc.id === activeId) || docs[0] || null;
  }

  // ---------------------------------------------------------------------------
  // Persistence
  // ---------------------------------------------------------------------------
  function workspacePayload() {
    return JSON.stringify({
      version: 1,
      docs: docs.map((doc) => ({ id: doc.id, name: doc.name, html: doc.html, savedAt: doc.savedAt })),
      activeId: activeId,
    });
  }

  function saveNow(force) {
    if (!dirty && !force) return;
    const payload = encodeURIComponent(workspacePayload());
    const chunkCount = Math.ceil(payload.length / CHUNK_SIZE);

    if (chunkCount <= MAX_CHUNKS) {
      // Cookies can hold it, so the workspace lives in cookies.
      for (let index = 0; index < chunkCount; index += 1) {
        setCookie(CHUNK_PREFIX + index, payload.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE));
      }
      const cookies = readCookies();
      for (const key of Object.keys(cookies)) {
        if (key.startsWith(CHUNK_PREFIX)) {
          const index = Number(key.slice(CHUNK_PREFIX.length));
          if (!Number.isInteger(index) || index >= chunkCount) deleteCookie(key);
        }
      }
      try { localStorage.removeItem(BACKUP_KEY); } catch { /* Storage may be blocked. */ }
      storageMode = 'cookies';
    } else {
      // Too big for the cookie budget, so keep it in local storage instead.
      purgeChunkCookies();
      try {
        localStorage.setItem(BACKUP_KEY, payload);
        storageMode = 'local';
      } catch {
        // Neither store can take it. Keep the oldest cookies and warn.
        showSaveState('Too large to save', 'error');
        return;
      }
    }

    lastSavedAt = Date.now();
    dirty = false;
    setCookie(META_COOKIE, encodeURIComponent(JSON.stringify({
      chunks: storageMode === 'cookies' ? chunkCount : 0,
      savedAt: lastSavedAt,
      mode: storageMode,
    })));
    setCookie(ACTIVE_COOKIE, encodeURIComponent(activeId));
    renderStorageBadge();
    showSaveState('Saved ' + formatTime(lastSavedAt), 'saved');
  }

  function scheduleSave() {
    dirty = true;
    showSaveState('Saving…', 'saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, SAVE_DEBOUNCE_MS);
  }

  function loadWorkspace() {
    const cookies = readCookies();
    let raw = null;
    let meta = null;

    if (cookies[META_COOKIE]) {
      try {
        meta = JSON.parse(decodeURIComponent(cookies[META_COOKIE]));
        if (meta.savedAt) lastSavedAt = meta.savedAt;
        storageMode = meta.mode === 'local' ? 'local' : 'cookies';
      } catch {
        meta = null;
      }
    }

    // The meta cookie says which store holds the workspace, so read that one.
    if (storageMode === 'local') {
      try { raw = localStorage.getItem(BACKUP_KEY); } catch { /* Storage may be blocked. */ }
    } else if (meta && meta.chunks > 0) {
      try {
        let combined = '';
        for (let index = 0; index < meta.chunks; index += 1) {
          const part = cookies[CHUNK_PREFIX + index];
          if (part === undefined) throw new Error('Missing cookie chunk ' + index);
          combined += part;
        }
        raw = combined;
      } catch {
        purgeChunkCookies();
      }
    }

    if (raw) {
      try {
        const parsed = JSON.parse(decodeURIComponent(raw));
        if (Array.isArray(parsed.docs) && parsed.docs.length) {
          docs = parsed.docs
            .filter((doc) => doc && typeof doc.id === 'string')
            .map((doc) => ({
              id: doc.id,
              name: typeof doc.name === 'string' && doc.name ? doc.name : 'Untitled',
              html: typeof doc.html === 'string' ? doc.html : '',
              savedAt: Number.isFinite(doc.savedAt) ? doc.savedAt : Date.now(),
            }));
          const wanted = parsed.activeId || cookies[ACTIVE_COOKIE];
          activeId = docs.some((doc) => doc.id === wanted) ? wanted : docs[0].id;
          return;
        }
      } catch { /* Fall through to a fresh workspace. */ }
    }

    const starter = makeDocument('Untitled');
    docs = [starter];
    activeId = starter.id;
  }

  function renderStorageBadge() {
    ui.storageMode.textContent = storageMode === 'cookies' ? 'Cookies' : 'Cookies + local';
    ui.storageMode.classList.toggle('local', storageMode !== 'cookies');
    ui.storageMode.title = storageMode === 'cookies'
      ? 'This workspace is saved in browser cookies.'
      : 'This workspace is too large for cookies, so it is kept in local storage.';
  }

  function formatTime(ts) {
    const date = new Date(ts);
    const pad = (value) => String(value).padStart(2, '0');
    return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
  }

  function showSaveState(text, kind) {
    ui.saveState.textContent = text;
    ui.saveState.className = kind || '';
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------
  function renderTabs() {
    const fragment = document.createDocumentFragment();
    for (const doc of docs) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'doc-tab';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(doc.id === activeId));
      tab.dataset.docId = doc.id;
      tab.title = doc.name;

      const name = document.createElement('span');
      name.className = 'tab-name';
      name.textContent = doc.name;

      const close = document.createElement('span');
      close.className = 'tab-close';
      close.setAttribute('role', 'button');
      close.setAttribute('aria-label', 'Close ' + doc.name);
      close.textContent = '×';
      close.addEventListener('click', (event) => {
        event.stopPropagation();
        closeDoc(doc.id);
      });

      tab.append(name, close);
      tab.addEventListener('click', () => selectDoc(doc.id));
      fragment.appendChild(tab);
    }
    ui.tabBar.replaceChildren(fragment);
  }

  function renderDoc() {
    const doc = activeDoc();
    if (!doc) return;
    ui.docName.value = doc.name;
    ui.codeEditor.value = doc.html;
    renderTabs();
    updateLineNumbers();
    updateStats();
    hideSuggestions();
    schedulePreview();
  }

  function updateStats() {
    const doc = activeDoc();
    if (!doc) return;
    const lines = doc.html ? doc.html.split('\n').length : 0;
    const bytes = new Blob([doc.html]).size;
    ui.docStats.textContent = lines + (lines === 1 ? ' line' : ' lines') + ' · ' + formatBytes(bytes) +
      ' · ' + docs.length + (docs.length === 1 ? ' tab' : ' tabs');
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MiB';
  }

  function updateLineNumbers() {
    const count = ui.codeEditor.value.split('\n').length;
    const lines = [];
    for (let index = 1; index <= count; index += 1) lines.push(String(index));
    ui.lineNumbers.textContent = lines.join('\n');
    ui.lineNumbers.scrollTop = ui.codeEditor.scrollTop;
  }

  function updatePreview() {
    const doc = activeDoc();
    if (!doc) return;
    ui.preview.srcdoc = doc.html || '<!DOCTYPE html><html><body></body></html>';
  }

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(updatePreview, PREVIEW_DEBOUNCE_MS);
  }

  // ---------------------------------------------------------------------------
  // Tab actions
  // ---------------------------------------------------------------------------
  function selectDoc(id) {
    if (id === activeId) return;
    activeId = id;
    renderDoc();
    // Remember which tab was open without rewriting the whole workspace.
    setCookie(ACTIVE_COOKIE, encodeURIComponent(activeId));
  }

  function addDoc(name, html) {
    const doc = makeDocument(name, html);
    docs.push(doc);
    activeId = doc.id;
    renderDoc();
    scheduleSave();
    ui.codeEditor.focus();
    return doc;
  }

  function closeDoc(id) {
    const index = docs.findIndex((doc) => doc.id === id);
    if (index === -1) return;
    docs.splice(index, 1);
    if (!docs.length) docs.push(makeDocument('Untitled'));
    if (activeId === id) {
      const next = docs[Math.min(index, docs.length - 1)];
      activeId = next.id;
      renderDoc();
    } else {
      renderTabs();
    }
    scheduleSave();
  }

  function renameActiveDoc(name) {
    const doc = activeDoc();
    if (!doc) return;
    const clean = String(name || '').trim().slice(0, 60);
    if (!clean) { ui.docName.value = doc.name; return; }
    doc.name = clean;
    renderTabs();
    scheduleSave();
  }

  // ---------------------------------------------------------------------------
  // Editing helpers
  // ---------------------------------------------------------------------------
  const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
  const CLOSERS = { '(': ')', '[': ']', '{': '}' };
  const VOID_TAGS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr',
  ]);

  function indentOf(text) {
    const match = text.match(/^[ \t]*/);
    return match ? match[0] : '';
  }

  // Does the line that was just finished open a block? That is either an
  // opening bracket or an opening HTML tag.
  function opensBlock(line) {
    const trimmed = line.trim();
    if (!trimmed) return false;
    const bracket = trimmed[trimmed.length - 1];
    if (CLOSERS[bracket]) return true;
    if (!trimmed.endsWith('>')) return false;
    if (/<\/\s*\w[^>]*>$/.test(trimmed)) return false; // a closing tag
    if (/\/>$/.test(trimmed)) return false;             // a self closing tag
    return /^<\s*[a-zA-Z]/.test(trimmed);              // an opening tag
  }

  // If the caret just closed an opening tag, work out which tag it was so the
  // matching closing tag can be added.
  function tagJustClosed(value, caret) {
    const lineStart = value.lastIndexOf('\n', caret - 1) + 1;
    const line = value.slice(lineStart, caret);
    const open = line.lastIndexOf('<');
    if (open === -1) return '';
    const candidate = line.slice(open);
    const match = candidate.match(/^<\s*([a-zA-Z][\w:-]*)([^<>]*)$/);
    if (!match) return '';
    const name = match[1].toLowerCase();
    if (VOID_TAGS.has(name)) return '';
    const attributes = match[2];
    if (/\/$/.test(attributes)) return '';
    // A ">" inside a quoted attribute value means the tag is not really closed.
    const doubleQuotes = (attributes.match(/"/g) || []).length;
    const singleQuotes = (attributes.match(/'/g) || []).length;
    if (doubleQuotes % 2 === 1 || singleQuotes % 2 === 1) return '';
    return name;
  }

  function handleEditorKeydown(event) {
    const editor = ui.codeEditor;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const value = editor.value;

    // The list of suggestions speaks first: it takes the keys that move
    // through it and the keys that take a word from it.
    if (suggestOn && suggestions && ui.suggestList) {
      const open = !ui.suggestList.hidden;
      if ((event.ctrlKey || event.metaKey) && event.key === ' ') {
        event.preventDefault();
        if (open) hideSuggestions();
        else refreshSuggestions();
        return;
      }
      if (open) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          moveSuggestion(1);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          moveSuggestion(-1);
          return;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          acceptSuggestion();
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          hideSuggestions();
          return;
        }
      }
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      if (event.shiftKey) {
        // Outdent every selected line.
        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
        const block = value.slice(lineStart, end);
        const outdented = block.replace(/^[ \t]{1,2}/gm, '');
        editor.setRangeText(outdented, lineStart, end, 'select');
        editor.selectionStart = lineStart;
        editor.selectionEnd = lineStart + outdented.length;
      } else if (start !== end) {
        // Indent every selected line.
        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
        const block = value.slice(lineStart, end);
        const indented = block.replace(/^/gm, '  ');
        editor.setRangeText(indented, lineStart, end, 'select');
        editor.selectionStart = lineStart;
        editor.selectionEnd = lineStart + indented.length;
      } else {
        editor.setRangeText('  ', start, end, 'end');
      }
      onEditorInput();
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const currentLine = value.slice(lineStart, start);
      const indent = indentOf(currentLine);
      const block = opensBlock(currentLine);
      const closer = CLOSERS[currentLine.trim().slice(-1)] || '';
      // A closing tag that sits right after the caret moves onto its own line.
      const after = value.slice(end);
      const trailing = after.match(/^[ \t]*<\/\s*\w[^>]*>/);

      if (block) {
        const insert = '\n' + indent + '  ';
        editor.setRangeText(insert, start, end, 'end');
        const caret = editor.selectionStart;
        if (closer) {
          // The bracket has no closing partner yet, so add one below.
          const rest = editor.value.slice(0, caret) + '\n' + indent + closer + editor.value.slice(caret);
          editor.value = rest;
          editor.setSelectionRange(caret, caret);
        } else if (trailing) {
          // The closing tag is already there; just push it onto the next line.
          const tagStart = caret + trailing[0].length - trailing[0].trimStart().length;
          const rest = editor.value.slice(0, tagStart) + '\n' + indent + editor.value.slice(tagStart);
          editor.value = rest;
          editor.setSelectionRange(caret, caret);
        }
      } else {
        editor.setRangeText('\n' + indent, start, end, 'end');
      }
      onEditorInput();
      return;
    }

    if (event.key === '>' && start === end) {
      // Close the tag that was just opened.
      const name = tagJustClosed(value, start);
      if (name) {
        event.preventDefault();
        editor.setRangeText('></' + name + '>', start, end, 'end');
        editor.setSelectionRange(start + 1, start + 1);
        onEditorInput();
      }
      return;
    }

    if (PAIRS[event.key] && start === end) {
      const next = value[start] || '';
      if (/[\w"'`]/.test(next)) return;
      event.preventDefault();
      const closing = PAIRS[event.key];
      editor.setRangeText(event.key + closing, start, end, 'end');
      editor.setSelectionRange(start + 1, start + 1);
      onEditorInput();
      return;
    }

    // Typing a closing bracket that is already there just steps over it.
    if (')]}"\'`'.includes(event.key) && start === end && value[start] === event.key) {
      event.preventDefault();
      editor.setSelectionRange(start + 1, start + 1);
    }
  }

  // The list of suggestions is left alone when the word was taken from it,
  // because it is not the writing of a word that brought it back.
  function onEditorInput(quiet) {
    const doc = activeDoc();
    if (!doc) return;
    doc.html = ui.codeEditor.value;
    doc.savedAt = Date.now();
    updateLineNumbers();
    updateStats();
    schedulePreview();
    scheduleSave();
    if (!quiet) refreshSuggestions();
  }

  // ---------------------------------------------------------------------------
  // Suggestions
  // ---------------------------------------------------------------------------
  // A list of the words that may come next where the caret is: the tags of
  // HTML, the attributes of the tag that is being written, the values of an
  // attribute, the properties of CSS and the words of JavaScript. It is the
  // list a script editor of a game engine offers while you type, and it is
  // turned on and off with the checkbox in the toolbar.
  //
  // The choice is remembered, so that the list is there again on the next
  // visit once it has been asked for.
  const SUGGEST_COOKIE = 'htmleditor_suggest';
  const SUGGEST_LIMIT = 20;
  // The properties of the editor that the copy of its text has to match.
  const MIRROR_PROPERTIES = [
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'letterSpacing',
    'lineHeight', 'textTransform', 'textIndent', 'wordSpacing', 'tabSize', 'boxSizing',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  ];

  const suggestions = window.HtmlStudioSuggestions || null;
  let suggestOn = false;
  let suggestItems = [];
  let suggestIndex = 0;
  let suggestContext = null;

  function readSuggestFlag() {
    return readCookies()[SUGGEST_COOKIE] === '1';
  }

  function hideSuggestions() {
    suggestItems = [];
    suggestContext = null;
    suggestIndex = 0;
    if (ui.suggestList) {
      ui.suggestList.hidden = true;
      ui.suggestList.replaceChildren();
      ui.codeEditor.setAttribute('aria-expanded', 'false');
    }
  }

  // Work out what is being written and list the words that may follow it.
  function refreshSuggestions() {
    if (!suggestOn || !suggestions || !ui.suggestList) {
      hideSuggestions();
      return;
    }
    const editor = ui.codeEditor;
    const caret = editor.selectionStart;
    // A word that is selected is a word that is being replaced, not written.
    if (caret !== editor.selectionEnd) {
      hideSuggestions();
      return;
    }
    const context = suggestions.contextAt(editor.value, caret);
    if (!context) {
      hideSuggestions();
      return;
    }
    const items = suggestions
      .filter(suggestions.list(context, editor.value), context.prefix)
      .slice(0, SUGGEST_LIMIT);
    if (!items.length) {
      hideSuggestions();
      return;
    }
    suggestContext = context;
    suggestItems = items;
    suggestIndex = 0;
    renderSuggestions();
  }

  function renderSuggestions() {
    const prefix = (suggestContext && suggestContext.prefix) || '';
    const fragment = document.createDocumentFragment();
    suggestItems.forEach((item, index) => {
      const row = document.createElement('li');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === suggestIndex));
      row.dataset.value = item.value;
      row.title = item.value;

      // The part of the word that was written is shown in another colour.
      const word = document.createElement('span');
      word.className = 'word';
      const at = prefix ? item.value.toLowerCase().indexOf(prefix.toLowerCase()) : -1;
      if (at !== -1) {
        word.append(document.createTextNode(item.value.slice(0, at)));
        const mark = document.createElement('mark');
        mark.textContent = item.value.slice(at, at + prefix.length);
        word.append(mark, document.createTextNode(item.value.slice(at + prefix.length)));
      } else {
        word.textContent = item.value;
      }
      row.append(word);
      if (item.hint) {
        const hint = document.createElement('span');
        hint.className = 'hint';
        hint.textContent = item.hint;
        row.append(hint);
      }

      // The editor keeps the focus, so that the word can still be written.
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', () => acceptSuggestion(index));
      fragment.appendChild(row);
    });
    ui.suggestList.replaceChildren(fragment);
    ui.suggestList.hidden = false;
    ui.codeEditor.setAttribute('aria-expanded', 'true');
    placeSuggestions();
  }

  // Put the list under the caret. The place of the caret is measured with a
  // copy of the text of the editor, the way a copy of it is made to find out
  // where a word stands on the screen.
  function placeSuggestions() {
    const editor = ui.codeEditor;
    const pane = ui.editorPane;
    const area = ui.codeArea;
    if (!editor || !pane || !area) return;

    const mirror = document.createElement('div');
    const style = window.getComputedStyle(editor);
    for (const property of MIRROR_PROPERTIES) mirror.style[property] = style[property];
    mirror.style.position = 'absolute';
    mirror.style.visibility = 'hidden';
    mirror.style.pointerEvents = 'none';
    mirror.style.whiteSpace = 'pre';
    mirror.style.overflow = 'hidden';
    mirror.style.width = Math.max(editor.clientWidth, 1) + 'px';
    mirror.textContent = editor.value.slice(0, editor.selectionStart);
    const mark = document.createElement('span');
    mark.textContent = '\u200b';
    mirror.appendChild(mark);
    area.appendChild(mirror);

    const paneRect = pane.getBoundingClientRect();
    const editorRect = editor.getBoundingClientRect();
    const line = parseFloat(style.lineHeight) || 18;
    const left = editorRect.left - paneRect.left + mark.offsetLeft - editor.scrollLeft;
    const top = editorRect.top - paneRect.top + mark.offsetTop - editor.scrollTop + line;
    area.removeChild(mirror);

    ui.suggestList.style.left = Math.max(left, 0) + 'px';
    ui.suggestList.style.top = Math.max(top, 0) + 'px';

    // The list goes above the caret when there is no room for it below.
    const height = ui.suggestList.offsetHeight;
    if (height && top + height > paneRect.height - 8) {
      ui.suggestList.style.top = Math.max(top - line - height, 0) + 'px';
    }
  }

  // Take the word that is chosen and put it in the place of the word that is
  // being written.
  function acceptSuggestion(index) {
    const item = suggestItems[index === undefined ? suggestIndex : index];
    const context = suggestContext;
    if (!item || !context) {
      hideSuggestions();
      return;
    }
    const editor = ui.codeEditor;
    editor.setRangeText(item.value, Math.max(context.prefixStart, 0), editor.selectionStart, 'end');
    hideSuggestions();
    onEditorInput(true);
  }

  function moveSuggestion(step) {
    if (!suggestItems.length) return;
    suggestIndex = (suggestIndex + step + suggestItems.length) % suggestItems.length;
    const rows = ui.suggestList.querySelectorAll('li');
    rows.forEach((row, index) => row.setAttribute('aria-selected', String(index === suggestIndex)));
    const row = rows[suggestIndex];
    try {
      if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    } catch { /* The list may not be on the screen yet. */ }
  }

  // ---------------------------------------------------------------------------
  // Files
  // ---------------------------------------------------------------------------
  function downloadDoc() {
    const doc = activeDoc();
    if (!doc) return;
    const blob = new Blob([doc.html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = (doc.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'untitled') + '.html';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function copyDoc() {
    const doc = activeDoc();
    if (!doc) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(doc.html);
        showSaveState('Copied to the clipboard', 'saved');
      } else {
        ui.codeEditor.select();
        showSaveState('Press Ctrl+C to copy the selection', '');
      }
    } catch {
      showSaveState('Could not copy automatically', 'error');
    }
  }

  function clearDoc() {
    const doc = activeDoc();
    if (!doc) return;
    if (doc.html.trim() && !window.confirm('Clear the code in "' + doc.name + '"?')) return;
    doc.html = '';
    ui.codeEditor.value = '';
    onEditorInput();
  }

  function openFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      addDoc(file.name.replace(/\.html?$/i, '') || 'Opened file', String(reader.result || ''));
    };
    reader.onerror = () => showSaveState('Could not read that file', 'error');
    reader.readAsText(file);
  }

  // ---------------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------------
  ui.newTab.addEventListener('click', () => addDoc('Untitled ' + (docs.length + 1)));
  ui.copyCode.addEventListener('click', copyDoc);
  ui.downloadFile.addEventListener('click', downloadDoc);
  ui.clearDoc.addEventListener('click', clearDoc);
  if (ui.openFile) {
    ui.openFile.addEventListener('change', () => {
      const file = ui.openFile.files && ui.openFile.files[0];
      if (file) openFile(file);
      ui.openFile.value = '';
    });
  }
  ui.docName.addEventListener('input', () => renameActiveDoc(ui.docName.value));
  ui.codeEditor.addEventListener('input', () => onEditorInput());
  ui.codeEditor.addEventListener('keydown', handleEditorKeydown);
  ui.codeEditor.addEventListener('blur', hideSuggestions);
  ui.codeEditor.addEventListener('scroll', () => {
    ui.lineNumbers.scrollTop = ui.codeEditor.scrollTop;
    if (ui.suggestList && !ui.suggestList.hidden) placeSuggestions();
  });
  ui.refreshPreview.addEventListener('click', updatePreview);

  // The checkbox in the toolbar turns the suggestions on and off, and the
  // choice is remembered for the next visit.
  if (ui.suggestToggle) {
    suggestOn = readSuggestFlag();
    ui.suggestToggle.checked = suggestOn;
    ui.suggestToggle.addEventListener('change', () => {
      suggestOn = ui.suggestToggle.checked;
      setCookie(SUGGEST_COOKIE, suggestOn ? '1' : '0');
      if (!suggestOn) hideSuggestions();
      else refreshSuggestions();
    });
  }

  for (const button of document.querySelectorAll('.viewport-buttons button')) {
    button.addEventListener('click', () => {
      for (const other of document.querySelectorAll('.viewport-buttons button')) {
        other.classList.toggle('active', other === button);
      }
      const width = button.dataset.width;
      if (width === 'full') {
        ui.previewStage.classList.remove('framed');
        ui.preview.style.width = '100%';
      } else {
        ui.previewStage.classList.add('framed');
        ui.preview.style.width = width + 'px';
      }
    });
  }

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      clearTimeout(saveTimer);
      saveNow(true);
    } else if ((event.ctrlKey || event.metaKey) && event.altKey && event.key.toLowerCase() === 't') {
      event.preventDefault();
      addDoc('Untitled ' + (docs.length + 1));
    }
  });

  window.addEventListener('beforeunload', () => {
    clearTimeout(saveTimer);
    // Only writes when something changed, so an untouched second tab of the
    // studio cannot replace the workspace of the first one.
    try { saveNow(); } catch { /* The page is going away anyway. */ }
  });

  // Drag the divider to give the editor or the preview more room.
  let dragging = false;
  ui.splitter.addEventListener('pointerdown', (event) => {
    dragging = true;
    ui.splitter.setPointerCapture(event.pointerId);
  });
  ui.splitter.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const rect = ui.studio.getBoundingClientRect();
    const left = Math.min(Math.max(event.clientX - rect.left, 220), rect.width - 240);
    ui.studio.style.gridTemplateColumns = left + 'px 8px minmax(280px, 1fr)';
  });
  ui.splitter.addEventListener('pointerup', (event) => {
    dragging = false;
    if (ui.splitter.hasPointerCapture(event.pointerId)) ui.splitter.releasePointerCapture(event.pointerId);
  });
  ui.splitter.addEventListener('keydown', (event) => {
    const rect = ui.studio.getBoundingClientRect();
    const current = ui.studio.style.gridTemplateColumns;
    const first = current ? parseInt(current, 10) : Math.round(rect.width / 2);
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const left = Math.max(first - 40, 220);
      ui.studio.style.gridTemplateColumns = left + 'px 8px minmax(280px, 1fr)';
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      const left = Math.min(first + 40, rect.width - 240);
      ui.studio.style.gridTemplateColumns = left + 'px 8px minmax(280px, 1fr)';
    }
  });

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------
  loadWorkspace();
  renderStorageBadge();
  renderDoc();
  if (lastSavedAt) showSaveState('Restored from ' + formatTime(lastSavedAt), '');
  else showSaveState('Ready', '');
})();
