// The suggestions of HTML Studio: what can come next where the caret is.
//
// The lists live here, away from the editor, so that the page that shows
// them stays small. The functions are pure: they are given the text of
// the document and the place of the caret, and they answer with the word
// that is being written and the list of the words that may follow it.
//
// A suggestion is a word and a hint. The hint says what the word is, and
// it is only there to be read.
(function (global) {
  'use strict';

  // Every tag of HTML.
  const TAGS = [
    'a', 'abbr', 'address', 'area', 'article', 'aside', 'audio', 'b', 'base', 'bdi', 'bdo',
    'blockquote', 'body', 'br', 'button', 'canvas', 'caption', 'cite', 'code', 'col',
    'colgroup', 'data', 'datalist', 'dd', 'del', 'details', 'dfn', 'dialog', 'div', 'dl',
    'dt', 'em', 'embed', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2',
    'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'hr', 'html', 'i', 'iframe', 'img',
    'input', 'ins', 'kbd', 'label', 'legend', 'li', 'link', 'main', 'map', 'mark', 'menu',
    'meta', 'meter', 'nav', 'noscript', 'object', 'ol', 'optgroup', 'option', 'output', 'p',
    'param', 'picture', 'pre', 'progress', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'script',
    'search', 'section', 'select', 'slot', 'small', 'source', 'span', 'strong', 'style',
    'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'template', 'textarea', 'tfoot', 'th',
    'thead', 'time', 'title', 'tr', 'track', 'u', 'ul', 'var', 'video', 'wbr',
  ];

  // The tags that have no closing partner of their own.
  const VOID_TAGS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr',
  ]);

  // The attributes that every tag may carry.
  const GLOBAL_ATTRIBUTES = [
    'accesskey', 'aria-label', 'autocapitalize', 'autofocus', 'class', 'contenteditable',
    'dir', 'draggable', 'enterkeyhint', 'hidden', 'id', 'inert', 'inputmode', 'lang',
    'nonce', 'part', 'popover', 'role', 'spellcheck', 'style', 'tabindex', 'title',
    'translate',
  ];

  // The attributes that belong to a tag of their own.
  const TAG_ATTRIBUTES = {
    a: ['href', 'target', 'rel', 'download', 'hreflang', 'type', 'referrerpolicy', 'ping'],
    area: ['alt', 'coords', 'shape', 'href', 'target', 'download', 'rel'],
    audio: ['src', 'controls', 'autoplay', 'loop', 'muted', 'preload', 'poster', 'playsinline'],
    button: ['type', 'name', 'value', 'disabled', 'form', 'formaction', 'formmethod'],
    canvas: ['width', 'height'],
    data: ['value'],
    datalist: ['id'],
    del: ['cite', 'datetime'],
    details: ['open'],
    dialog: ['open'],
    form: ['action', 'method', 'enctype', 'name', 'target', 'autocomplete', 'novalidate', 'accept-charset'],
    iframe: ['src', 'srcdoc', 'width', 'height', 'sandbox', 'allow', 'allowfullscreen', 'loading', 'referrerpolicy', 'name'],
    img: ['src', 'alt', 'width', 'height', 'loading', 'decoding', 'srcset', 'sizes', 'referrerpolicy', 'crossorigin', 'usemap'],
    input: ['type', 'name', 'value', 'placeholder', 'required', 'disabled', 'readonly', 'checked', 'min', 'max', 'step', 'pattern', 'multiple', 'accept', 'list', 'size', 'maxlength', 'minlength', 'autocomplete', 'autofocus', 'form', 'height', 'width', 'src', 'alt', 'capture'],
    ins: ['cite', 'datetime'],
    label: ['for'],
    legend: ['align'],
    li: ['value'],
    link: ['rel', 'href', 'type', 'media', 'sizes', 'as', 'crossorigin', 'hreflang', 'referrerpolicy', 'integrity'],
    map: ['name'],
    meta: ['name', 'content', 'charset', 'http-equiv', 'property'],
    meter: ['value', 'min', 'max', 'low', 'high', 'optimum'],
    object: ['data', 'type', 'width', 'height', 'name'],
    ol: ['start', 'reversed', 'type'],
    optgroup: ['label', 'disabled'],
    option: ['value', 'selected', 'label', 'disabled'],
    output: ['for', 'name'],
    param: ['name', 'value'],
    progress: ['value', 'max'],
    q: ['cite'],
    script: ['src', 'type', 'async', 'defer', 'crossorigin', 'integrity', 'referrerpolicy', 'nomodule'],
    select: ['multiple', 'size', 'name', 'required', 'disabled', 'autocomplete'],
    slot: ['name'],
    source: ['src', 'srcset', 'type', 'media', 'sizes'],
    style: ['type', 'media', 'nonce'],
    table: ['border', 'cellpadding', 'cellspacing', 'summary'],
    td: ['colspan', 'rowspan', 'headers'],
    textarea: ['name', 'rows', 'cols', 'placeholder', 'required', 'disabled', 'readonly', 'maxlength', 'minlength', 'wrap', 'autofocus', 'form', 'spellcheck'],
    th: ['colspan', 'rowspan', 'headers', 'scope', 'abbr'],
    time: ['datetime'],
    track: ['src', 'kind', 'srclang', 'label', 'default'],
    video: ['src', 'controls', 'autoplay', 'loop', 'muted', 'preload', 'poster', 'playsinline', 'width', 'height'],
  };

  // The values that an attribute may take.
  const ATTRIBUTE_VALUES = {
    accept: ['image/*', 'video/*', 'audio/*', 'text/html', '.pdf', '.png'],
    autocomplete: ['on', 'off', 'name', 'email', 'tel', 'url', 'current-password', 'new-password', 'one-time-code', 'organization', 'street-address', 'city', 'postal-code', 'country'],
    charset: ['utf-8', 'iso-8859-1', 'windows-1252'],
    crossorigin: ['anonymous', 'use-credentials'],
    decoding: ['sync', 'async', 'auto'],
    dir: ['ltr', 'rtl', 'auto'],
    enctype: ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'],
    fetchpriority: ['high', 'low', 'auto'],
    formmethod: ['get', 'post'],
    'http-equiv': ['content-type', 'default-style', 'refresh', 'x-ua-compatible'],
    inputmode: ['none', 'text', 'decimal', 'numeric', 'tel', 'search', 'email', 'url'],
    lang: ['en', 'hr', 'de', 'es', 'fr', 'it', 'pt', 'nl', 'sr', 'ru', 'zh', 'ja'],
    loading: ['lazy', 'eager'],
    method: ['get', 'post', 'dialog'],
    preload: ['none', 'metadata', 'auto'],
    referrerpolicy: ['no-referrer', 'no-referrer-when-downgrade', 'origin', 'origin-when-cross-origin', 'same-origin', 'strict-origin', 'strict-origin-when-cross-origin', 'unsafe-url'],
    rel: ['stylesheet', 'icon', 'shortcut icon', 'alternate', 'canonical', 'preload', 'prefetch', 'preconnect', 'dns-prefetch', 'manifest', 'next', 'prev', 'author', 'license', 'noopener', 'noreferrer'],
    sandbox: ['allow-forms', 'allow-modals', 'allow-popups', 'allow-popups-to-escape-sandbox', 'allow-same-origin', 'allow-scripts', 'allow-top-navigation'],
    scope: ['row', 'col', 'rowgroup', 'colgroup'],
    shape: ['rect', 'circle', 'poly', 'default'],
    spellcheck: ['true', 'false'],
    target: ['_blank', '_self', '_parent', '_top'],
    translate: ['yes', 'no'],
    wrap: ['soft', 'hard', 'off'],
    content: ['width=device-width, initial-scale=1', 'text/html; charset=utf-8'],
  };

  // The kinds of input that an input may be.
  const INPUT_TYPES = [
    'text', 'email', 'password', 'number', 'tel', 'url', 'search', 'date', 'time',
    'datetime-local', 'month', 'week', 'color', 'range', 'file', 'checkbox', 'radio',
    'submit', 'reset', 'button', 'hidden', 'image',
  ];

  // The properties of CSS.
  const CSS_PROPERTIES = [
    'align-content', 'align-items', 'align-self', 'all', 'animation', 'animation-delay',
    'animation-direction', 'animation-duration', 'animation-fill-mode', 'animation-iteration-count',
    'animation-name', 'animation-play-state', 'animation-timing-function', 'aspect-ratio',
    'backdrop-filter', 'backface-visibility', 'background', 'background-attachment',
    'background-blend-mode', 'background-clip', 'background-color', 'background-image',
    'background-origin', 'background-position', 'background-repeat', 'background-size',
    'border', 'border-block', 'border-bottom', 'border-bottom-color', 'border-bottom-left-radius',
    'border-bottom-right-radius', 'border-bottom-style', 'border-bottom-width', 'border-collapse',
    'border-color', 'border-image', 'border-inline', 'border-left', 'border-left-color',
    'border-left-style', 'border-left-width', 'border-radius', 'border-right', 'border-right-color',
    'border-right-style', 'border-right-width', 'border-spacing', 'border-style', 'border-top',
    'border-top-color', 'border-top-left-radius', 'border-top-right-radius', 'border-top-style',
    'border-top-width', 'border-width', 'bottom', 'box-shadow', 'box-sizing', 'caption-side',
    'clear', 'clip-path', 'color', 'color-scheme', 'column-gap', 'column-rule', 'columns',
    'contain', 'content', 'cursor', 'direction', 'display', 'filter', 'flex', 'flex-basis',
    'flex-direction', 'flex-flow', 'flex-grow', 'flex-shrink', 'flex-wrap', 'float', 'font',
    'font-family', 'font-feature-settings', 'font-size', 'font-size-adjust', 'font-style',
    'font-variant', 'font-weight', 'gap', 'grid', 'grid-area', 'grid-auto-columns',
    'grid-auto-flow', 'grid-auto-rows', 'grid-column', 'grid-column-end', 'grid-column-gap',
    'grid-column-start', 'grid-gap', 'grid-row', 'grid-row-end', 'grid-row-gap', 'grid-row-start',
    'grid-template', 'grid-template-areas', 'grid-template-columns', 'grid-template-rows',
    'height', 'hyphens', 'inset', 'isolation', 'justify-content', 'justify-items',
    'justify-self', 'left', 'letter-spacing', 'line-break', 'line-height', 'list-style',
    'list-style-image', 'list-style-position', 'list-style-type', 'margin', 'margin-block',
    'margin-bottom', 'margin-inline', 'margin-left', 'margin-right', 'margin-top', 'mask',
    'max-height', 'max-width', 'min-height', 'min-width', 'mix-blend-mode', 'object-fit',
    'object-position', 'opacity', 'order', 'outline', 'outline-color', 'outline-offset',
    'outline-style', 'outline-width', 'overflow', 'overflow-wrap', 'overflow-x', 'overflow-y',
    'padding', 'padding-block', 'padding-bottom', 'padding-inline', 'padding-left',
    'padding-right', 'padding-top', 'page-break-after', 'page-break-before', 'perspective',
    'place-content', 'place-items', 'place-self', 'pointer-events', 'position', 'resize',
    'right', 'row-gap', 'scroll-behavior', 'scroll-margin', 'scroll-padding', 'scroll-snap-align',
    'scroll-snap-type', 'shape-outside', 'tab-size', 'table-layout', 'text-align',
    'text-align-last', 'text-decoration', 'text-decoration-color', 'text-indent',
    'text-overflow', 'text-shadow', 'text-transform', 'top', 'touch-action', 'transform',
    'transform-origin', 'transform-style', 'transition', 'transition-delay',
    'transition-duration', 'transition-property', 'transition-timing-function', 'unicode-bidi',
    'user-select', 'vertical-align', 'visibility', 'white-space', 'widows', 'width',
    'will-change', 'word-break', 'word-spacing', 'word-wrap', 'writing-mode', 'z-index',
  ];

  // The values that a CSS property often takes.
  const CSS_VALUES = {
    'align-content': ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'stretch'],
    'align-items': ['flex-start', 'center', 'flex-end', 'baseline', 'stretch'],
    'align-self': ['auto', 'flex-start', 'center', 'flex-end', 'stretch'],
    'background-position': ['center', 'top', 'bottom', 'left', 'right', 'cover', 'contain'],
    'background-repeat': ['repeat', 'no-repeat', 'repeat-x', 'repeat-y'],
    'background-size': ['auto', 'cover', 'contain'],
    'border-style': ['none', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge'],
    'border-width': ['thin', 'medium', 'thick'],
    'box-sizing': ['content-box', 'border-box'],
    'cursor': ['auto', 'default', 'pointer', 'text', 'move', 'grab', 'not-allowed', 'wait'],
    'display': ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'none', 'contents', 'table', 'table-cell'],
    'flex-direction': ['row', 'row-reverse', 'column', 'column-reverse'],
    'flex-wrap': ['nowrap', 'wrap', 'wrap-reverse'],
    'font-style': ['normal', 'italic', 'oblique'],
    'font-weight': ['normal', 'bold', 'lighter', 'bolder', '100', '200', '300', '400', '500', '600', '700', '800', '900'],
    'justify-content': ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly', 'start', 'end'],
    'justify-items': ['flex-start', 'center', 'flex-end', 'stretch'],
    'list-style-type': ['none', 'disc', 'circle', 'square', 'decimal', 'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman'],
    'object-fit': ['contain', 'cover', 'fill', 'none', 'scale-down'],
    'overflow': ['visible', 'hidden', 'clip', 'scroll', 'auto'],
    'position': ['static', 'relative', 'absolute', 'fixed', 'sticky'],
    'text-align': ['left', 'right', 'center', 'justify', 'start', 'end'],
    'text-decoration': ['none', 'underline', 'overline', 'line-through'],
    'text-transform': ['none', 'capitalize', 'uppercase', 'lowercase'],
    'vertical-align': ['baseline', 'top', 'middle', 'bottom', 'text-top', 'text-bottom'],
    'visibility': ['visible', 'hidden', 'collapse'],
    'white-space': ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line', 'break-spaces'],
    'word-break': ['normal', 'break-all', 'keep-all', 'break-word'],
  };

  // The words of JavaScript that are worth suggesting.
  const JS_KEYWORDS = [
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
    'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally', 'for',
    'from', 'function', 'get', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null',
    'of', 'return', 'set', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try',
    'typeof', 'undefined', 'var', 'void', 'while', 'with', 'yield',
  ];

  // The last word of a text, the one that is being written.
  function lastWord(text) {
    const match = /[A-Za-z0-9_-]*$/.exec(text);
    return match ? match[0] : '';
  }

  // The first word of a text, the name of a tag.
  function firstWord(text) {
    const match = /^([A-Za-z][\w:-]*)/.exec(text);
    return match ? match[1].toLowerCase() : '';
  }

  // The last block of a kind that is open, the CSS in a style tag or the
  // JavaScript in a script tag.
  function openBlock(text, tag) {
    const open = new RegExp('<' + tag + '\\b[^>]*>', 'gi');
    const close = new RegExp('</' + tag + '\\s*>', 'gi');
    let lastOpen = null;
    let lastClose = null;
    let match;
    while ((match = open.exec(text))) lastOpen = match;
    while ((match = close.exec(text))) lastClose = match;
    if (!lastOpen) return null;
    if (lastClose && lastClose.index > lastOpen.index) return null;
    return { start: lastOpen.index, end: lastOpen.index + lastOpen[0].length };
  }

  // The tags that are still open in a text, the innermost one first.
  function openTags(text) {
    const stack = [];
    const pattern = /<(\/?)([a-zA-Z][\w:-]*)([^<>]*)>/g;
    let match;
    while ((match = pattern.exec(text))) {
      const name = match[2].toLowerCase();
      if (VOID_TAGS.has(name)) continue;
      if (match[1]) {
        const at = stack.lastIndexOf(name);
        if (at !== -1) stack.length = at;
      } else {
        stack.push(name);
      }
    }
    return stack.slice().reverse().filter((name, index, all) => all.indexOf(name) === index);
  }

  // The class names that are used in a text.
  function classNames(text) {
    const found = new Set();
    const pattern = /class\s*=\s*["']([^"']*)["']/gi;
    let match;
    while ((match = pattern.exec(text))) {
      for (const name of match[1].split(/\s+/)) {
        if (name) found.add(name);
      }
    }
    return Array.from(found);
  }

  // The ids that are used in a text.
  function ids(text) {
    const found = new Set();
    const pattern = /\bid\s*=\s*["']([^"']*)["']/gi;
    let match;
    while ((match = pattern.exec(text))) {
      if (match[1]) found.add(match[1]);
    }
    return Array.from(found);
  }

  // The attributes that a tag may carry. The ones that belong to the tag
  // come first, because they are the ones that are wanted most of the time.
  function attributesFor(tag) {
    const names = (TAG_ATTRIBUTES[tag] || []).slice();
    for (const name of GLOBAL_ATTRIBUTES) {
      if (!names.includes(name)) names.push(name);
    }
    return names.map((value) => ({ value, hint: 'attribute' }));
  }

  // The values that an attribute may take.
  function valuesFor(attribute, tag, whole) {
    if (attribute === 'class') return classNames(whole).map((value) => ({ value, hint: 'class' }));
    if (attribute === 'id') return ids(whole).map((value) => ({ value, hint: 'id' }));
    if (attribute === 'type') {
      if (tag === 'button') return ['button', 'submit', 'reset'].map(pick);
      if (tag === 'ol') return ['1', 'a', 'A', 'i', 'I'].map(pick);
      if (tag === 'a') return ['text/html', 'text/plain', 'application/pdf', 'mailto'].map(pick);
      if (tag === 'link') {
        return ['text/css', 'text/javascript', 'application/json', 'image/svg+xml', 'font/woff2'].map(pick);
      }
      if (tag === 'script') {
        return ['module', 'text/javascript', 'application/json', 'importmap', 'text/template'].map(pick);
      }
      if (tag === 'style') return ['text/css'].map(pick);
      return INPUT_TYPES.map(pick);
    }
    return (ATTRIBUTE_VALUES[attribute] || []).map(pick);
  }

  function pick(value) {
    return { value };
  }

  // What is being written where the caret is.
  function contextAt(value, caret) {
    const before = value.slice(0, caret);

    // A block of CSS or of JavaScript.
    const style = openBlock(before, 'style');
    if (style && style.end <= caret) {
      const css = before.slice(style.end, caret);
      const word = lastWord(css);
      const head = css.slice(Math.max(css.lastIndexOf('{'), css.lastIndexOf(';')) + 1);
      if (head.includes(':')) {
        const property = head.slice(0, head.indexOf(':')).trim().toLowerCase();
        return { kind: 'css-value', property, prefix: word, prefixStart: caret - word.length };
      }
      return { kind: 'css', prefix: word, prefixStart: caret - word.length };
    }
    const script = openBlock(before, 'script');
    if (script && script.end <= caret) {
      const word = lastWord(before.slice(script.end, caret));
      return { kind: 'javascript', prefix: word, prefixStart: caret - word.length };
    }

    // A tag that is not closed yet.
    const lastLt = before.lastIndexOf('<');
    const lastGt = before.lastIndexOf('>');
    if (lastLt <= lastGt) return null;

    const tagText = before.slice(lastLt + 1, caret);
    if (tagText[0] === '/') {
      const word = /[\w:-]*$/.exec(tagText.slice(1))[0];
      return { kind: 'closing-tag', prefix: word, prefixStart: caret - word.length, tagStart: lastLt };
    }
    if (tagText[0] === '!' || tagText[0] === '?') {
      const word = /[\w-]*$/.exec(tagText.slice(1))[0];
      return { kind: 'doctype', prefix: word, prefixStart: caret - word.length, tagStart: lastLt };
    }

    // The value of an attribute.
    const quoted = /([A-Za-z_:][\w:.-]*)\s*=\s*(["'])([^"']*)$/.exec(tagText);
    if (quoted) {
      return {
        kind: 'value',
        tag: firstWord(tagText),
        attribute: quoted[1].toLowerCase(),
        prefix: quoted[3],
        prefixStart: caret - quoted[3].length,
        tagStart: lastLt,
      };
    }

    // The name of a tag.
    if (!/\s/.test(tagText)) {
      const word = /[\w:-]*$/.exec(tagText)[0];
      return { kind: 'tag', prefix: word, prefixStart: caret - word.length, tagStart: lastLt };
    }

    // The name of an attribute.
    const word = /([A-Za-z_:][\w:.-]*)$/.exec(tagText);
    if (word) {
      return {
        kind: 'attribute',
        tag: firstWord(tagText),
        prefix: word[1],
        prefixStart: caret - word[1].length,
        tagStart: lastLt,
      };
    }
    if (/\s$/.test(tagText)) {
      return { kind: 'attribute', tag: firstWord(tagText), prefix: '', prefixStart: caret, tagStart: lastLt };
    }
    return null;
  }

  // The words that may come next in a context.
  function list(context, whole) {
    if (!context) return [];
    switch (context.kind) {
      case 'tag':
        return TAGS.map((value) => ({ value, hint: 'tag' }));
      case 'closing-tag':
        return openTags(whole.slice(0, context.tagStart || 0)).map((value) => ({ value, hint: 'open' }));
      case 'attribute':
        return attributesFor(context.tag);
      case 'value':
        return valuesFor(context.attribute, context.tag, whole);
      case 'css':
        return CSS_PROPERTIES.map((value) => ({ value, hint: 'property' }));
      case 'css-value':
        return (CSS_VALUES[context.property] || []).map(pick);
      case 'javascript':
        return JS_KEYWORDS.map((value) => ({ value, hint: 'keyword' }));
      case 'doctype':
        return [{ value: 'DOCTYPE html', hint: 'doctype' }];
      default:
        return [];
    }
  }

  // The words of a list that begin with a prefix, the ones that begin
  // with it first and the ones that hold it after them. The word that is
  // the closest to the prefix comes first, so that the one that was meant
  // is the one that is taken.
  function filter(items, prefix) {
    const wanted = String(prefix || '').toLowerCase();
    const first = [];
    const rest = [];
    for (const item of items) {
      const value = item.value.toLowerCase();
      if (!wanted) first.push(item);
      else if (value.startsWith(wanted)) first.push(item);
      else if (value.includes(wanted)) rest.push(item);
    }
    const byCloseness = (a, b) => (
      a.value.length - b.value.length || a.value.localeCompare(b.value)
    );
    // Nothing has been written yet, so the list keeps the order it was made
    // in and the whole of it is offered.
    if (!wanted) return first;
    return first.sort(byCloseness).concat(rest);
  }

  global.HtmlStudioSuggestions = {
    TAGS,
    contextAt,
    list,
    filter,
  };
})(typeof window !== 'undefined' ? window : globalThis);
