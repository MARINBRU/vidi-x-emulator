import React, { useCallback, useEffect, useRef } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import type { Monaco, OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/languages/definitions/cpp/register.js';
import 'monaco-editor/languages/definitions/python/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import { getVidiXCompletions } from './vidiXCompletions';
import type { VidiXLanguage } from './vidiXCompletions';

// Bundle Monaco and its editor worker with this site instead of loading an
// editor runtime from a third-party CDN. The Code Studio is lazy-loaded from
// App, so this larger editor chunk is fetched only when the user opens it.
loader.config({ monaco });
if (typeof globalThis !== 'undefined' && typeof window !== 'undefined') {
  const monacoGlobal = globalThis as typeof globalThis & {
    MonacoEnvironment?: { getWorker: () => Worker };
  };
  monacoGlobal.MonacoEnvironment = {
    getWorker: () => new EditorWorker(),
  };
}

let completionProviderMonaco: Monaco | null = null;

function registerVidiXLanguageFeatures(instance: Monaco) {
  if (completionProviderMonaco === instance) return;
  completionProviderMonaco = instance;

  instance.editor.defineTheme('vidix-vscode-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#0b0f14',
      'editor.foreground': '#d7dde7',
      'editorLineNumber.foreground': '#596579',
      'editorLineNumber.activeForeground': '#cbd5e1',
      'editorGutter.background': '#0b0f14',
      'editor.selectionBackground': '#264f78',
      'editor.inactiveSelectionBackground': '#1e3a56',
      'editorCursor.foreground': '#f8fafc',
      'editorIndentGuide.background1': '#1f2937',
      'editorIndentGuide.activeBackground1': '#475569',
      'editorWidget.background': '#111722',
      'editorWidget.border': '#2b3647',
      'editorSuggestWidget.background': '#111722',
      'editorSuggestWidget.border': '#2b3647',
      'editorSuggestWidget.selectedBackground': '#263447',
      'editorHoverWidget.background': '#111722',
      'editorHoverWidget.border': '#2b3647',
      'editorOverviewRuler.border': '#0b0f14',
      'scrollbarSlider.background': '#33415588',
      'scrollbarSlider.hoverBackground': '#475569aa',
      'scrollbarSlider.activeBackground': '#64748baa',
    },
  });

  for (const language of ['cpp', 'python'] as const) {
    instance.languages.registerCompletionItemProvider(language, {
      triggerCharacters: ['.'],
      provideCompletionItems(model: monaco.editor.ITextModel, position: monaco.Position) {
        const word = model.getWordUntilPosition(position);
        const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
        const memberPrefix = language === 'cpp' && /\blcd\.\w*$/.test(linePrefix)
          ? 'lcd.'
          : language === 'python' && /\bboard\.\w*$/.test(linePrefix)
            ? 'board.'
            : null;
        if (linePrefix.endsWith('.') && !memberPrefix) return { suggestions: [] };

        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const completions = getVidiXCompletions(language).filter((item) =>
          !memberPrefix || item.label.startsWith(memberPrefix)
        );
        const suggestions = completions.map((item, index) => ({
          label: memberPrefix ? item.label.slice(memberPrefix.length) : item.label,
          kind: item.kind === 'snippet'
            ? instance.languages.CompletionItemKind.Snippet
            : item.kind === 'function'
              ? instance.languages.CompletionItemKind.Function
              : item.kind === 'module'
                ? instance.languages.CompletionItemKind.Module
                : instance.languages.CompletionItemKind.Constant,
          detail: item.detail,
          documentation: item.documentation,
          insertText: memberPrefix ? item.insertText.replace(memberPrefix, '') : item.insertText,
          insertTextRules: item.kind === 'snippet'
            ? instance.languages.CompletionItemInsertTextRule.InsertAsSnippet
            : undefined,
          sortText: String(index).padStart(3, '0'),
          range,
        }));
        return { suggestions };
      },
    });
  }
}

export interface VidiXMonacoEditorProps {
  language: VidiXLanguage;
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onCompile: () => void;
  onCompileAndRun: () => void;
  onCursorChange?: (line: number, column: number) => void;
}

export const VidiXMonacoEditor: React.FC<VidiXMonacoEditorProps> = ({
  language,
  value,
  onChange,
  onSave,
  onCompile,
  onCompileAndRun,
  onCursorChange,
}) => {
  const actionsRef = useRef({ onSave, onCompile, onCompileAndRun, onCursorChange });
  useEffect(() => {
    actionsRef.current = { onSave, onCompile, onCompileAndRun, onCursorChange };
  }, [onSave, onCompile, onCompileAndRun, onCursorChange]);

  const handleBeforeMount = useCallback((instance: Monaco) => {
    registerVidiXLanguageFeatures(instance);
    instance.editor.setTheme('vidix-vscode-dark');
  }, []);

  const handleMount: OnMount = useCallback((editor, instance) => {
    registerVidiXLanguageFeatures(instance);
    editor.addCommand(instance.KeyMod.CtrlCmd | instance.KeyCode.KeyS, () => actionsRef.current.onSave());
    editor.addCommand(instance.KeyMod.CtrlCmd | instance.KeyMod.Shift | instance.KeyCode.KeyB, () => actionsRef.current.onCompile());
    editor.addCommand(instance.KeyMod.CtrlCmd | instance.KeyCode.Enter, () => actionsRef.current.onCompileAndRun());
    editor.onDidChangeCursorPosition(({ position }) => {
      actionsRef.current.onCursorChange?.(position.lineNumber, position.column);
    });
    editor.focus();
  }, []);

  return (
    <Editor
      height="100%"
      width="100%"
      language={language}
      value={value}
      theme="vidix-vscode-dark"
      wrapperProps={{ 'aria-label': `VIDI X ${language} code editor` }}
      beforeMount={handleBeforeMount}
      onMount={handleMount}
      onChange={(nextValue) => onChange(nextValue ?? '')}
      loading={(
        <div className="h-full flex items-center justify-center bg-[#0b0f14] text-xs text-slate-400">
          Loading the local VIDI X editor…
        </div>
      )}
      options={{
        automaticLayout: true,
        fontFamily: "'JetBrains Mono', 'IBM Plex Mono', 'Fira Code', Consolas, monospace",
        fontSize: 13,
        lineHeight: 22,
        tabSize: language === 'python' ? 4 : 2,
        insertSpaces: true,
        minimap: { enabled: true, renderCharacters: false, scale: 1 },
        lineNumbers: 'on',
        glyphMargin: true,
        folding: true,
        stickyScroll: { enabled: true },
        bracketPairColorization: { enabled: true },
        guides: { indentation: true, bracketPairs: true },
        renderLineHighlight: 'all',
        renderWhitespace: 'selection',
        cursorBlinking: 'smooth',
        cursorSmoothCaretAnimation: 'on',
        smoothScrolling: true,
        scrollBeyondLastLine: false,
        wordWrap: 'off',
        matchBrackets: 'always',
        autoClosingBrackets: 'always',
        autoClosingQuotes: 'always',
        autoIndent: 'full',
        quickSuggestions: { other: true, comments: false, strings: true },
        suggestOnTriggerCharacters: true,
        acceptSuggestionOnEnter: 'on',
        suggestSelection: 'first',
        parameterHints: { enabled: true },
        hover: { enabled: 'on', delay: 500 },
        contextmenu: true,
        padding: { top: 12, bottom: 12 },
        overviewRulerBorder: false,
        scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
      }}
    />
  );
};
