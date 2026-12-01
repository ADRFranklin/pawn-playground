import { EditorState } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
} from '@codemirror/view';
import {
  history,
  defaultKeymap,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  syntaxHighlighting,
  indentUnit,
  indentOnInput,
  bracketMatching,
  foldGutter,
  foldKeymap,
} from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import {
  autocompletion,
  completeFromList,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';
import { lintGutter, lintKeymap } from '@codemirror/lint';
import {
  pawnLanguage,
  pawnHighlightStyle,
  pawnFolding,
  pawnCompletions,
} from './ppg-language.js';
import { pawnEditorTheme } from './ppg-editor-theme.js';

export const pawnKeymap = keymap.of([
  ...closeBracketsKeymap,
  ...completionKeymap,
  indentWithTab,
  ...defaultKeymap,
  ...historyKeymap,
  ...searchKeymap,
  ...foldKeymap,
  ...lintKeymap,
]);

export function pawnEditorExtensions({
  readOnly = false,
  showLineNumbers = true,
  theme = pawnEditorTheme,
  highlighting = pawnHighlightStyle,
  bindings = pawnKeymap,
  onSourceChange,
  extensions = [],
} = {}) {
  return [
    pawnLanguage,
    pawnFolding,
    theme,
    syntaxHighlighting(highlighting),
    EditorView.editorAttributes.of({ class: 'cm-s-pawn' }),
    EditorView.contentAttributes.of({ 'aria-label': 'Pawn source code' }),
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorState.tabSize.of(4),
    indentUnit.of('\t'),
    EditorState.allowMultipleSelections.of(true),
    history(),
    showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
    highlightSpecialChars(),
    drawSelection(),
    dropCursor(),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    bracketMatching(),
    indentOnInput(),
    closeBrackets(),
    foldGutter({ openText: '−', closedText: '+' }),
    lintGutter(),
    readOnly
      ? []
      : [
          autocompletion(),
          pawnLanguage.data.of({
            autocomplete: completeFromList(pawnCompletions),
          }),
        ],
    bindings,
    extensions,
    onSourceChange
      ? EditorView.updateListener.of((update) => {
          if (update.docChanged) onSourceChange(update.state.doc.toString());
        })
      : [],
  ];
}

export function createPawnEditor(
  parent,
  { state, source = '', ...options } = {},
) {
  return new EditorView({
    parent,
    state:
      state ??
      EditorState.create({
        doc: source,
        extensions: pawnEditorExtensions(options),
      }),
  });
}
