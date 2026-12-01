import { EditorView } from '@codemirror/view';

const editorStyles = {
  '&': {
    height: '100%',
    color: 'var(--text)',
    backgroundColor: 'var(--recessed)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--font-mono)',
    fontSize: '14px',
    lineHeight: '1.6',
  },
  '.cm-content': { padding: '8px 0', caretColor: 'var(--text)' },
  '.cm-line': { padding: '0 4px' },
  '.cm-gutters': {
    backgroundColor: 'var(--recessed)',
    color: 'var(--text-hint)',
    borderRight: '1px solid var(--border)',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    paddingLeft: '4px',
    paddingRight: '8px',
  },
  '.cm-activeLine, .cm-activeLineGutter': {
    backgroundColor: 'var(--editor-active-line, rgba(255,255,255,0.025))',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection':
    { backgroundColor: 'var(--selection)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--selection)' },
  '.cm-matchingBracket': {
    color: 'var(--editor-bracket, #88C0D0)',
    backgroundColor: 'rgba(136,192,208,0.12)',
  },
  '.cm-panels, .cm-tooltip': {
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    borderColor: 'var(--border)',
  },
  '.cm-search input, .cm-search button': {
    color: 'var(--text)',
    backgroundColor: 'var(--btn-bg)',
    border: '1px solid var(--text-hint)',
  },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--btn-bg)',
    color: 'var(--editor-bracket, #88C0D0)',
    borderColor: 'var(--border)',
  },
  '.cm-diagnostic': { fontFamily: 'var(--font-mono)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--selection)',
    color: 'var(--text)',
  },
};

export const pawnEditorTheme = EditorView.theme(editorStyles, { dark: true });
export const pawnLightEditorTheme = EditorView.theme(editorStyles);
