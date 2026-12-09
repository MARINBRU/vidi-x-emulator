const EDITING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

type KeyboardTargetElement = {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selectors: string) => unknown;
};

function isEditingTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const element = target as KeyboardTargetElement;
  const tagName = element.tagName?.toUpperCase();

  if (tagName && EDITING_TAGS.has(tagName)) return true;
  if (element.isContentEditable) return true;

  // Monaco renders an editor widget with a hidden input area. Keyboard events
  // can originate from another child in the editor, so also check its parent.
  return Boolean(element.closest?.('.monaco-editor, [contenteditable="true"]'));
}

/** Keep board hotkeys from eating text or commands while an editor has focus. */
export function isTypingSurface(
  target: EventTarget | null,
  activeElement: Element | null = null
): boolean {
  return isEditingTarget(target) || isEditingTarget(activeElement);
}

/** Keep board shortcuts available outside home/network, unless focus is for typing. */
export function shouldRouteHardwareKeyboard(
  activeTab: string,
  target: EventTarget | null,
  activeElement: Element | null = null
): boolean {
  return activeTab !== 'home' &&
    activeTab !== 'network' &&
    !isTypingSurface(target, activeElement);
}
