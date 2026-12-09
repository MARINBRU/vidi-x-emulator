// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isTypingSurface, shouldRouteHardwareKeyboard } from '../keyboardInput';

describe('editor keyboard routing', () => {
  it('recognizes typing inputs and Monaco descendants', () => {
    const input = document.createElement('input');
    const editor = document.createElement('div');
    editor.className = 'monaco-editor';
    const editorLine = document.createElement('div');
    editor.append(editorLine);

    expect(isTypingSurface(input)).toBe(true);
    expect(isTypingSurface(editorLine)).toBe(true);
    expect(isTypingSurface(document.body, editorLine)).toBe(true);
  });

  it('preserves board controls but never steals keys while editing', () => {
    const boardButton = document.createElement('button');
    boardButton.textContent = 'Board controls';
    const editor = document.createElement('div');
    editor.className = 'monaco-editor';
    const editorInput = document.createElement('textarea');
    editor.append(editorInput);

    expect(shouldRouteHardwareKeyboard('bench', boardButton, document.body)).toBe(true);
    expect(shouldRouteHardwareKeyboard('bench', editorInput, editorInput)).toBe(false);
    expect(shouldRouteHardwareKeyboard('code', editorInput, editorInput)).toBe(false);
    expect(shouldRouteHardwareKeyboard('code', boardButton, document.body)).toBe(true);
    expect(shouldRouteHardwareKeyboard('blocks', boardButton, document.body)).toBe(true);
    expect(shouldRouteHardwareKeyboard('home', boardButton, document.body)).toBe(false);
    expect(shouldRouteHardwareKeyboard('network', boardButton, document.body)).toBe(false);
  });
});
