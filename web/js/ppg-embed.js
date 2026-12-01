import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { setDiagnostics } from '@codemirror/lint';
import { createPawnEditor } from './ppg-pawn-editor.js';
import { pawnEditorTheme, pawnLightEditorTheme } from './ppg-editor-theme.js';
import { createPawnExecution, isSourceDiagnostic } from './ppg-execution.js';
import { openInPlayground } from './ppg-handoff.js';
import { embedOptions, fitsEmbedSource } from './ppg-embed-config.js';

const workerIdleTime = 10000;

export function mountPawnEmbed(root, input, { onExecution = () => {} } = {}) {
  const options = embedOptions(input);
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const find = (name) => root.querySelector('[data-' + name + ']');
  const filename = find('filename');
  const reset = find('reset');
  const copy = find('copy');
  const open = find('open');
  find('placeholder')?.remove();
  const compile = find('compile');
  const run = find('run');
  const stop = find('stop');
  const results = find('results');
  const summary = find('summary');
  const notice = find('notice');
  const diagnostics = find('diagnostics');
  const buildOutput = find('build');
  const runtimeOutput = find('output');
  const status = find('status');
  const scheme = win.matchMedia('(prefers-color-scheme: dark)');
  const themeConfig = new Compartment();
  const listeners = new AbortController();
  const workerBase = doc.querySelector(
    'meta[name="embed-worker-base"]',
  ).content;
  const nonce = doc.querySelector('meta[name="embed-style-nonce"]').content;
  let theme = options.theme;
  let execution;
  let idleTimer;
  let busy = false;
  let activeAction;
  let revision = 0;
  let disposed = false;
  let resultSource;
  let resultNotice = '';

  function themeExtensions() {
    const dark = theme === 'dark' || (theme === 'auto' && scheme.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    return dark ? pawnEditorTheme : pawnLightEditorTheme;
  }

  const editor = createPawnEditor(find('editor'), {
    source: options.code,
    readOnly: !options.editable,
    showLineNumbers: options.lineNumbers,
    theme: [],
    extensions: [
      themeConfig.of(themeExtensions()),
      EditorView.cspNonce.of(nonce),
      EditorView.lineWrapping,
      // Clear old markers as part of the edit, before another DOM update can interrupt it.
      EditorState.transactionExtender.of((transaction) =>
        transaction.docChanged && resultSource !== undefined
          ? setDiagnostics(transaction.startState, [])
          : null,
      ),
      options.editable
        ? []
        : EditorView.contentAttributes.of({ tabindex: '0' }),
    ],
    onSourceChange: (source) => {
      reset.hidden = source === original;
      if (resultSource !== undefined) updateNotice(source);
    },
  });
  const sourceText = () => editor.state.doc.toString();
  let original = sourceText();
  let sourceFilename = options.filename;
  copy.hidden = false;
  open.hidden = false;

  setFilename(sourceFilename);
  results.hidden = !options.showOutput;
  results.open = options.showOutput;
  if (options.showOutput) showNotice(notice, 'No results yet.');

  function setFilename(name) {
    sourceFilename = name;
    filename.textContent = name || 'Pawn';
    filename.title = name;
  }

  function on(target, event, callback) {
    target.addEventListener(event, callback, { signal: listeners.signal });
  }

  function setTheme(next) {
    if (!['auto', 'dark', 'light'].includes(next))
      throw new TypeError('Invalid editor theme.');
    if (disposed) return;
    theme = next;
    editor.dispatch({ effects: themeConfig.reconfigure(themeExtensions()) });
  }

  function releaseExecution() {
    win.clearTimeout(idleTimer);
    execution?.dispose();
    execution = undefined;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (busy) onExecution('cancelled', activeAction);
    listeners.abort();
    releaseExecution();
    editor.destroy();
  }

  function showNotice(element, message) {
    element.textContent = message;
    element.hidden = !message;
  }

  function updateNotice(source = sourceText()) {
    const stale = resultSource !== undefined && resultSource !== source;
    showNotice(
      notice,
      [resultNotice, stale && 'Results are from an earlier edit.']
        .filter(Boolean)
        .join(' '),
    );
  }

  function report(message, tone = '') {
    summary.textContent = message;
    summary.dataset.tone = tone;
    delete status.dataset.copyStatus;
    status.textContent = message;
  }

  function updateActions() {
    compile.hidden = busy || options.actions === 'run';
    run.hidden = busy || options.actions === 'compile';
    stop.hidden = !busy;
    compile.classList.toggle('primary', options.actions === 'compile');
    run.classList.add('primary');
  }

  function showBuild(build, source, action) {
    const items = build.diagnostics;
    const lineCount = source.split('\n').length;
    const inSource = (item) => isSourceDiagnostic(item, lineCount);
    diagnostics.replaceChildren(
      ...items.map((item) => {
        const entry = doc.createElement('li');
        const location = inSource(item)
          ? sourceFilename || 'Source'
          : item.file;
        entry.dataset.tone = item.type === 'warning' ? 'warning' : 'error';
        entry.textContent =
          location + ':' + item.line + ' · ' + item.type + ' · ' + item.message;
        return entry;
      }),
    );
    diagnostics.hidden = !items.length;
    if (source === sourceText()) {
      editor.dispatch(
        setDiagnostics(
          editor.state,
          items.filter(inSource).map((item) => {
            const line = editor.state.doc.line(item.line);
            return {
              from: line.from,
              to: line.to,
              message: item.message,
              severity: item.type === 'warning' ? 'warning' : 'error',
            };
          }),
        ),
      );
    }
    const failed = build.exitCode !== 0;
    const diagnosticLines = new Set(
      items.map((item) => item.file + ':' + item.line),
    );
    const extra = build.stderr
      .split('\n')
      .filter((line) => {
        const location = line.match(/^(.+?)\((\d+)\)\s*:/);
        return (
          !location || !diagnosticLines.has(location[1] + ':' + location[2])
        );
      })
      .join('\n')
      .trim();
    const details =
      extra || (!failed && action === 'compile' ? build.stdout : '');
    const raw = sourceFilename
      ? details.replace(/^\/?input\.p(?=\()/gm, () => sourceFilename)
      : details;
    showNotice(buildOutput, raw);
    if (build.truncated || build.diagnosticsTruncated)
      resultNotice = 'Compiler output was truncated.';
    updateNotice();
    return failed;
  }

  async function perform(action, button) {
    if (busy || disposed) return;
    const source = sourceText();
    const started = revision;
    let outcome = 'failed';
    resultSource = source;
    resultNotice = '';
    results.hidden = false;
    results.open = true;
    diagnostics.replaceChildren();
    diagnostics.hidden = true;
    showNotice(buildOutput, '');
    showNotice(runtimeOutput, '');
    editor.dispatch(setDiagnostics(editor.state, []));
    updateNotice();
    if (!fitsEmbedSource(source)) {
      resultNotice = 'Pawn source exceeds the 64 KiB limit.';
      report('Source too large', 'error');
      updateNotice();
      return;
    }

    win.clearTimeout(idleTimer);
    execution ??= createPawnExecution({ workerBase });
    const current = execution;
    const buttonFocused = doc.activeElement === button;
    busy = true;
    activeAction = action;
    onExecution('started', action);
    updateActions();
    if (buttonFocused) stop.focus({ preventScroll: true });
    report('Compiling…');
    try {
      const build = await current.compile(source);
      if (disposed || started !== revision) return;
      const failed = showBuild(build, source, action);
      if (failed) {
        report(
          build.artifactLimit
            ? 'Compiler output limit reached'
            : 'Compilation failed',
          'error',
        );
        results.open = true;
      } else if (action === 'run' && build.amxBytes?.byteLength) {
        report('Running…');
        const runtime = await current.runCompiled(build.amxBytes);
        if (disposed || started !== revision) return;
        outcome = runtime.exitCode ? 'failed' : 'success';
        showNotice(
          runtimeOutput,
          [runtime.stdout, runtime.stderr].filter(Boolean).join('\n') ||
            'No output.',
        );
        if (runtime.truncated)
          resultNotice = [resultNotice, 'Runtime output was truncated.']
            .filter(Boolean)
            .join(' ');
        report(
          runtime.exitCode
            ? 'Runtime error ' + runtime.exitCode
            : 'Run complete',
          runtime.exitCode ? 'error' : 'success',
        );
        if (runtime.exitCode) results.open = true;
      } else if (action === 'run') {
        report('No executable output', 'error');
        results.open = true;
      } else {
        outcome = 'success';
        report('Compiled', build.diagnostics.length ? 'warning' : 'success');
      }
    } catch (error) {
      if (disposed || started !== revision) return;
      if (error.kind === 'cancelled' || error.kind === 'disposed') {
        outcome = 'cancelled';
        report('Stopped');
      } else {
        if (error.kind === 'timeout') outcome = 'timeout';
        report(
          error.kind === 'timeout' ? error.message : 'Execution unavailable',
          'error',
        );
        if (error.kind !== 'timeout')
          resultNotice = error.message + ' Reload the frame and try again.';
        results.open = true;
      }
    } finally {
      if (!disposed && started === revision) {
        onExecution(
          outcome === 'cancelled' ? 'cancelled' : 'finished',
          action,
          outcome,
        );
        const restoreFocus = doc.activeElement === stop;
        busy = false;
        updateActions();
        if (restoreFocus) button.focus({ preventScroll: true });
        updateNotice();
        if (execution === current)
          idleTimer = win.setTimeout(releaseExecution, workerIdleTime);
      }
    }
  }

  function replaceSource(value) {
    if (disposed) return;
    revision++;
    if (busy) onExecution('cancelled', activeAction);
    const restoreFocus = doc.activeElement === stop;
    busy = false;
    releaseExecution();
    resultSource = undefined;
    resultNotice = '';
    setFilename(value.filename);
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: value.code },
      annotations: Transaction.addToHistory.of(false),
    });
    original = sourceText();
    editor.dispatch(setDiagnostics(editor.state, []));
    reset.hidden = true;
    diagnostics.replaceChildren();
    diagnostics.hidden = true;
    showNotice(buildOutput, '');
    showNotice(runtimeOutput, '');
    showNotice(notice, options.showOutput ? 'No results yet.' : '');
    results.hidden = !options.showOutput;
    results.open = options.showOutput;
    report('');
    updateActions();
    if (restoreFocus)
      (run.hidden ? compile : run).focus({ preventScroll: true });
  }

  on(scheme, 'change', () => {
    if (theme === 'auto') setTheme('auto');
  });
  on(reset, 'click', () => {
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: original },
    });
    editor.focus();
  });
  on(copy, 'click', async () => {
    status.dataset.copyStatus = '';
    try {
      await win.navigator.clipboard.writeText(sourceText());
      if (!disposed) status.textContent = 'Source copied';
    } catch {
      if (!disposed)
        status.textContent = 'Copy unavailable. Select the source to copy it.';
    }
  });
  on(open, 'click', async () => {
    if (open.disabled) return;
    open.disabled = true;
    status.dataset.copyStatus = '';
    status.textContent = 'Opening Playground…';
    try {
      await openInPlayground(
        win,
        { code: sourceText(), filename: sourceFilename },
        listeners.signal,
      );
      if (!disposed) status.textContent = '';
    } catch (error) {
      if (!disposed)
        status.textContent =
          error.message + ' Use Copy source to try manually.';
    } finally {
      if (!disposed) open.disabled = false;
    }
  });
  on(run, 'click', () => perform('run', run));
  on(compile, 'click', () => perform('compile', compile));
  on(stop, 'click', () => execution?.cancel());
  on(win, 'pagehide', (event) => {
    if (event.persisted) releaseExecution();
    else dispose();
  });
  updateActions();
  return { replaceSource, setTheme, dispose };
}
