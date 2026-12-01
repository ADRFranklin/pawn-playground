import { createPawnExecution, isSourceDiagnostic } from './ppg-execution.js';

window.PPG = (function (self) {
  // ---- WASM compile -------------------------------------------------------

  const execution = createPawnExecution();
  const stopButtons = document.querySelectorAll(
    '#stop-execution, #stop-execution-results',
  );
  stopButtons.forEach((button) =>
    button.addEventListener('click', () => execution.cancel()),
  );
  const $app = $('.app');
  const $output = $app.find('.output');
  const $tabs = $output.find('[role="tab"]');
  const findBar = outputElement('#result-search');
  const tabStrip = $output.find('.output-tabs')[0];
  const $runButtons = $(
    '#run,#compile,#compile-lst,#compile-asm,#compile-macros',
  );
  const $status = $('#compile-status');
  const $viewOutput = $('#view-output');
  const $returnDiagnostic = $('#return-diagnostic');
  const $buildBadge = $('#build-tab-badge');
  const $macroStepper = $output.find('.macro-stepper');
  const documents = new Map();
  let documentId = self.getCurrentDocumentId();
  let activeTab = 'output';
  let unreadTab;
  let tabRevision = 0;
  let diagnosticReturn = null;
  let compilingDocument = null;
  let runningDocument = null;
  const panels = new Map(
    $tabs.toArray().map(function (tab) {
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      const empty = panel.querySelector('.result-empty');
      return [
        tab.dataset.tab,
        {
          element: panel,
          scroller: panel.querySelector('.scroller'),
          content: panel.querySelector('pre'),
          gutter: panel.querySelector('.output-gutter'),
          note: panel.querySelector('.result-note'),
          empty,
          idleText: empty.textContent.trim(),
        },
      ];
    }),
  );

  function resultsFor(id) {
    if (!documents.has(id)) documents.set(id, {});
    return documents.get(id);
  }

  function activateTab(name, expand) {
    const changedTab = activeTab !== name;
    activeTab = name;
    const result = resultsFor(documentId)[name];
    if (expand || !$output.hasClass('output-collapsed')) {
      if (result) result.unread = false;
    }
    $tabs.each(function () {
      const selected = this.dataset.tab === name;
      $(this)
        .toggleClass('active', selected)
        .attr({ 'aria-selected': selected, tabindex: selected ? 0 : -1 });
      panels.get(this.dataset.tab).element.hidden = !selected;
    });
    refreshResultTools(changedTab);
    updateResultIndicators();
    if (expand) self.setOutputExpanded(true);
    if (result)
      panels.get(name).scroller.scrollTo(result.left || 0, result.top || 0);
  }

  $tabs
    .on('click', function () {
      tabRevision++;
      saveScroll();
      activateTab(this.dataset.tab, true);
      restoreBuildStatus();
    })
    .on('keydown', function (event) {
      let index = $tabs.index(this);
      switch (event.key) {
        case 'ArrowLeft':
          index--;
          break;
        case 'ArrowRight':
          index++;
          break;
        case 'Home':
          index = 0;
          break;
        case 'End':
          index = $tabs.length - 1;
          break;
        default:
          return;
      }
      event.preventDefault();
      const tab = $tabs.get((index + $tabs.length) % $tabs.length);
      tab.focus();
      tab.click();
    });

  function saveScroll() {
    const result = resultsFor(documentId)[activeTab];
    if (!result || $output.hasClass('output-collapsed')) return;
    const scroller = panels.get(activeTab).scroller;
    result.top = scroller.scrollTop;
    result.left = scroller.scrollLeft;
  }

  $viewOutput.on('click', function () {
    activateTab(unreadTab, true);
    outputElement('.output-toggle').focus();
  });

  $app.on('outputCollapsing', saveScroll);
  $app.on('outputExpanded', function () {
    activateTab(activeTab, false);
  });

  $app
    .on('documentChanged', function () {
      const nextId = self.getCurrentDocumentId();
      const remainingIds = new Set(self.getDocumentIds());
      documents.forEach(function (_, id) {
        if (!remainingIds.has(id) && id !== documentId) documents.delete(id);
      });
      if (nextId === documentId) {
        updateDiagnosticNames();
        updateNotes();
        return;
      }
      saveScroll();
      resultsFor(documentId).tab = activeTab;
      if (!remainingIds.has(documentId)) documents.delete(documentId);
      documentId = nextId;
      setDiagnosticReturn(null);
      const results = resultsFor(documentId);
      panels.forEach(function (_, name) {
        renderPanel(name, results[name]);
      });
      activateTab(results.tab || 'output', false);
      updateNotes();
      applyEditorDiagnostics(
        results.build?.source === self.getCurrentCode()
          ? results.build.diagnostics
          : [],
      );
      restoreBuildStatus();
    })
    .on('sourceChanged', function () {
      const source = self.getCurrentCode();
      updateNotes(source);
      restoreBuildStatus(source);
    });

  $status.text('ready').addClass('ok');

  const modes = { run: 0, build: 0, lst: 1, asm: 2, macros: 3 };

  $runButtons.on('click', function () {
    const mode =
      this.id === 'compile' ? 'build' : this.id.replace('compile-', '');
    compile(mode, this);
  });

  async function compile(mode, button) {
    if (
      compilingDocument !== null ||
      (mode === 'run' && runningDocument !== null)
    )
      return;
    const id = documentId;
    compilingDocument = id;
    const source = self.getCurrentCode();
    const results = resultsFor(id);
    const action = {
      source,
      status: 'Compiling…',
      tone: '',
      tabRevision: tabRevision,
      collapseRevision: self.getOutputCollapseRevision(),
    };
    results.latestAction = action;
    updateNotes();
    const compilerMenu = document.getElementById('compiler-menu');
    if (compilerMenu.getAttribute('aria-expanded') === 'true') {
      bootstrap.Dropdown.getInstance(compilerMenu).hide();
      compilerMenu.focus();
    }
    $(button).addClass('compiling');
    updateActionAvailability();
    restoreBuildStatus();
    try {
      const compiled = await execution.compile(source, modes[mode]);
      results.build = buildResult(compiled, source, mode, action);
      const succeeded = compiled.exitCode === 0;
      const shouldRun =
        succeeded && mode === 'run' && compiled.amxBytes?.byteLength;
      action.status = shouldRun ? 'Running…' : results.build.status;
      action.tone = shouldRun ? '' : results.build.tone;

      const updatedPanels = ['build'];
      let target = shouldRun ? 'output' : 'build';
      if (succeeded && mode !== 'build' && mode !== 'run') {
        results[mode] = inspectionResult(
          compiled,
          source,
          mode,
          results[mode]?.search,
          results.build.truncated,
        );
        updatedPanels.push(mode);
        target = mode;
      }
      presentBuild(id, results, target, updatedPanels, {
        running: shouldRun,
        applyDiagnostics: true,
      });
      if (shouldRun) runProgram(id, results, action, source, compiled.amxBytes);
    } catch (error) {
      if (error.kind === 'cancelled') {
        action.status = 'Stopped';
        return;
      }
      results.build = {
        source: source,
        action: action,
        text: error.message,
        diagnostics: [],
        errors: 0,
        warnings: 0,
        status:
          error.kind === 'timeout' ? 'Compile timeout' : 'Compiler unavailable',
        tone: 'err',
      };
      action.status = results.build.status;
      action.tone = results.build.tone;
      presentBuild(id, results, 'build', ['build']);
    } finally {
      compilingDocument = null;
      $(button).removeClass('compiling');
      updateActionAvailability();
      restoreBuildStatus();
    }
  }

  function buildResult(compiled, source, mode, action) {
    const { diagnostics } = compiled;
    const failed = compiled.exitCode !== 0;
    const errors = diagnostics.filter(
      (diagnostic) => diagnostic.type !== 'warning',
    ).length;
    const warnings = diagnostics.length - errors;
    let status = 'OK';
    if (compiled.sourceLimit) status = 'Source exceeds compiler limit';
    else if (compiled.artifactLimit) status = 'Compiler artifact limit reached';
    else if (failed)
      status = errors ? formatCount(errors, 'error') : 'Compile failed';
    else if (warnings) status = formatCount(warnings, 'warning');

    const log = compiled.stderr + (modes[mode] === 0 ? compiled.stdout : '');
    return {
      source,
      action,
      text: log.replace(/^SUBST\([^)]*\):.*$\n?/gm, ''),
      truncated: compiled.truncated || compiled.diagnosticsTruncated,
      diagnostics,
      errors,
      warnings,
      status,
      tone: failed ? 'err' : warnings ? 'warn' : 'ok',
    };
  }

  function inspectionResult(compiled, source, mode, search, logTruncated) {
    const text =
      mode === 'asm'
        ? compiled.asm.replace(
            /; line ([0-9a-f]+)/gi,
            (_, line) => '; line ' + parseInt(line, 16),
          )
        : compiled.lst
            .replace(/(^#line \d+$\n\s*)+(#line \d+)/gm, '$2')
            .trimStart();
    const displayed = text.slice(0, 256 * 1024);
    const inspection = {
      source,
      text: displayed,
      search,
      truncated: logTruncated || displayed.length !== text.length,
    };
    if (mode === 'macros') {
      const replacements = parseMacroReplacements(compiled.stdout, source);
      if (!logTruncated && replacements) inspection.replacements = replacements;
      else inspection.truncated = true;
      inspection.step = 1;
    }
    return inspection;
  }

  function presentBuild(
    id,
    results,
    target,
    updatedPanels,
    { running = false, applyDiagnostics = false } = {},
  ) {
    const { action, source, diagnostics } = results.build;
    // A late build may update its own document without taking over the current results tab.
    const follow =
      action.tabRevision === tabRevision &&
      !findBar.contains(document.activeElement);
    if (follow) results.tab = target;
    if (!running && results[target]) results[target].unread = true;
    if (id !== documentId) return;

    if (!updatedPanels.includes(activeTab)) saveScroll();
    for (const panel of updatedPanels) renderPanel(panel, results[panel]);
    updateNotes();
    if (applyDiagnostics && source === self.getCurrentCode())
      applyEditorDiagnostics(diagnostics);
    if (follow) {
      activateTab(target, false);
      if (!running) self.showOutputResult(action.collapseRevision);
    }
    updateResultIndicators();
  }

  async function runProgram(id, results, action, source, amxBytes) {
    runningDocument = id;
    let ran;
    try {
      ran = await execution.runCompiled(amxBytes);
    } catch (error) {
      if (error.kind === 'cancelled') {
        action.status = 'Stopped';
        if (id === documentId) restoreBuildStatus();
        return;
      }
      ran = {
        exitCode: 1,
        stderr: error.message,
        status:
          error.kind === 'timeout' ? 'Execution timeout' : 'Runner unavailable',
      };
    } finally {
      runningDocument = null;
      updateActionAvailability();
    }
    const failed = ran.exitCode !== 0;
    const message = [ran.stdout, failed && ran.stderr]
      .filter(Boolean)
      .join('\n');
    results.output = {
      source: source,
      search: results.output?.search,
      action: action,
      unread: true,
      text: message.trim() ? message : '(no output)',
      truncated: ran.truncated,
      status: ran.status || (failed ? 'Runtime error ' + ran.exitCode : 'Done'),
      tone: failed ? 'err' : 'ok',
    };
    action.status = results.output.status;
    action.tone = results.output.tone;
    if (id === documentId) {
      renderPanel('output', results.output);
      updateNotes();
      if (activeTab === 'output') {
        activateTab('output', false);
        if (action.tabRevision === tabRevision)
          self.showOutputResult(action.collapseRevision);
      }
      updateResultIndicators();
      restoreBuildStatus();
    }
  }

  function updateActionAvailability() {
    const busy = compilingDocument !== null || runningDocument !== null;
    stopButtons.forEach(function (button) {
      if (!busy && document.activeElement === button) {
        const next =
          button.id === 'stop-execution-results'
            ? $output.find('.output-toggle')[0]
            : $status[0];
        next.focus({ preventScroll: true });
      }
      button.hidden = !busy;
    });
    $runButtons.each(function () {
      const unavailable =
        compilingDocument !== null ||
        (this.id === 'run' && runningDocument !== null);
      $(this).attr('aria-disabled', unavailable ? 'true' : null);
    });
  }

  function formatCount(count, word) {
    return count + ' ' + word + (count === 1 ? '' : 's');
  }

  function updateTabOverflow() {
    tabStrip.classList.toggle('tabs-scroll-start', tabStrip.scrollLeft > 1);
    tabStrip.classList.toggle(
      'tabs-scroll-end',
      tabStrip.scrollWidth - tabStrip.clientWidth - tabStrip.scrollLeft > 1,
    );
  }

  tabStrip.addEventListener('scroll', updateTabOverflow);
  new ResizeObserver(updateTabOverflow).observe(tabStrip);

  function updateResultIndicators() {
    const results = resultsFor(documentId);
    unreadTab = results[activeTab]?.unread
      ? activeTab
      : [...panels.keys()].find((name) => results[name]?.unread);
    $viewOutput.prop('hidden', !unreadTab);
    $tabs.each(function () {
      const unread = !!results[this.dataset.tab]?.unread;
      $(this)
        .toggleClass('result-unread', unread)
        .attr('aria-description', unread ? 'New result' : null);
    });
  }

  function setDiagnosticReturn(button) {
    diagnosticReturn = button;
    $returnDiagnostic.prop('hidden', !button);
    if (button) updateDiagnosticReturnLabel();
  }

  function updateDiagnosticReturnLabel() {
    const label = diagnosticReturn.disabled
      ? 'Back to build'
      : 'Back to diagnostic';
    if ($returnDiagnostic.text() !== label) $returnDiagnostic.text(label);
  }

  $returnDiagnostic.on('click', function () {
    if (!diagnosticReturn) return;
    const button = diagnosticReturn;
    setDiagnosticReturn(null);
    activateTab('build', true);
    (button.disabled ? panels.get('build').element : button).focus();
  });

  const resultTools = outputElement('.result-tools');
  const findButton = outputElement('#find-result');
  const queryInput = outputElement('#result-query');
  const matchCount = outputElement('#result-match-count');
  const previousMatch = outputElement('#previous-match');
  const nextMatch = outputElement('#next-match');
  const copyResult = outputElement('.copy-result');
  const copyStatus = outputElement('#copy-result-status');
  let searchModel;
  let matches = [];
  let matchIndex = 0;
  let fallbackRange;
  let copyReset;

  function outputElement(selector) {
    return $output[0].querySelector(selector);
  }

  function clearMatch() {
    window.CSS?.highlights?.delete('ppg-result-match');
    const selection = window.getSelection();
    if (
      fallbackRange &&
      selection.rangeCount &&
      selection.getRangeAt(0) === fallbackRange
    ) {
      selection.removeAllRanges();
    }
    fallbackRange = null;
  }

  function resetCopyFeedback() {
    clearTimeout(copyReset);
    copyStatus.textContent = '';
    copyResult.querySelector('span').textContent = 'Copy';
    copyResult.classList.remove('copied');
  }

  function currentSearch() {
    const result = resultsFor(documentId)[activeTab];
    if (!result.search) result.search = { query: '', index: 0, open: false };
    return result.search;
  }

  function renderSearch(open) {
    findBar.hidden = !open;
    findButton.hidden = open;
    findButton.setAttribute('aria-expanded', open);
    if (!open) {
      clearMatch();
      matchCount.textContent = '';
    }
  }

  function refreshResultTools(reset) {
    const panel = panels.get(activeTab);
    const available = activeTab !== 'build' && panel.empty.hidden;
    resultTools.hidden = !available;
    renderSearch(available && currentSearch().open);
    if (reset) {
      searchModel = null;
      resetCopyFeedback();
      if (!findBar.hidden) {
        queryInput.value = currentSearch().query;
        updateMatches(false);
      }
    }
    $app.trigger('resultToolsChanged');
  }

  function openResultSearch() {
    tabRevision++;
    self.setOutputExpanded(true);
    const search = currentSearch();
    search.open = true;
    queryInput.value = search.query;
    renderSearch(true);
    queryInput.focus();
    queryInput.select();
    updateMatches(true);
  }

  function closeResultSearch() {
    currentSearch().open = false;
    renderSearch(false);
    findButton.focus();
  }

  function snapshotResult() {
    const panel = panels.get(activeTab);
    const result = resultsFor(documentId)[activeTab];
    const parts = [];
    const chunks = [];
    let length = 0;

    function append(value, node) {
      if (!value) return;
      if (node)
        chunks.push({ node: node, start: length, end: length + value.length });
      parts.push(value);
      length += value.length;
    }

    function appendNodes(root, excluded) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!excluded?.contains(node)) append(node.data, node);
      }
    }

    if (result?.replacements?.length) {
      const sourceLines = result.source.split('\n');
      Array.from(panel.content.children).forEach(function (line, i) {
        if (i) append('\n');
        const variant = line.querySelector(
          '.repl-line.active, .repl-line.ahead.first, .repl-line.behind.last',
        );
        if (variant) {
          appendNodes(
            variant,
            variant.querySelector(
              variant.classList.contains('ahead') ? '.new' : '.old',
            ),
          );
        } else if (sourceLines[i]) {
          appendNodes(line);
        }
      });
    } else {
      appendNodes(panel.content);
    }

    return { text: parts.join(''), chunks: chunks };
  }

  function matchRange(match) {
    const chunks = searchModel.chunks;
    function locate(offset) {
      let low = 0;
      let high = chunks.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (chunks[middle].end <= offset) low = middle + 1;
        else high = middle;
      }
      return chunks[low];
    }
    const from = locate(match.index);
    const end = match.index + match[0].length;
    const to = locate(end - 1);
    if (!from || !to) return null;
    const range = document.createRange();
    range.setStart(from.node, Math.max(0, match.index - from.start));
    range.setEnd(to.node, Math.min(to.node.length, end - to.start));
    return range;
  }

  function showMatch(scroll) {
    clearMatch();
    previousMatch.disabled = nextMatch.disabled = matches.length < 2;
    matchCount.textContent = matches.length
      ? matchIndex + 1 + ' / ' + matches.length
      : queryInput.value
        ? 'No matches'
        : '';
    if (!matches.length) return;
    const range = matchRange(matches[matchIndex]);
    if (!range) return;
    if (window.CSS?.highlights && window.Highlight) {
      CSS.highlights.set('ppg-result-match', new Highlight(range));
    } else {
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      fallbackRange = range;
    }
    if (!scroll) return;
    const panel = panels.get(activeTab);
    const scroller = panel.scroller;
    const bounds = scroller.getBoundingClientRect();
    const match = range.getBoundingClientRect();
    const inset = panel.gutter?.getBoundingClientRect().width || 0;
    if (match.top < bounds.top || match.bottom > bounds.bottom) {
      scroller.scrollTop += match.top - bounds.top - scroller.clientHeight / 2;
    }
    if (
      match.left < bounds.left + inset ||
      match.right > bounds.left + scroller.clientWidth
    ) {
      scroller.scrollLeft += match.left - bounds.left - inset - 8;
    }
  }

  function updateMatches(scroll) {
    if (!searchModel) searchModel = snapshotResult();
    const query = queryInput.value;
    const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    matches = query
      ? Array.from(searchModel.text.matchAll(new RegExp(literal, 'gi')))
      : [];
    const search = currentSearch();
    matchIndex = Math.min(search.index, Math.max(0, matches.length - 1));
    search.index = matchIndex;
    showMatch(scroll);
  }

  function stepMatch(direction) {
    if (!matches.length) return;
    tabRevision++;
    matchIndex = (matchIndex + direction + matches.length) % matches.length;
    currentSearch().index = matchIndex;
    showMatch(true);
  }

  findButton.addEventListener('click', openResultSearch);
  outputElement('#close-result-search').addEventListener(
    'click',
    closeResultSearch,
  );
  queryInput.addEventListener('input', function () {
    tabRevision++;
    const search = currentSearch();
    if (search.query !== queryInput.value) search.index = 0;
    search.query = queryInput.value;
    updateMatches(true);
  });
  queryInput.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      stepMatch(event.shiftKey ? -1 : 1);
    }
  });
  findBar.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeResultSearch();
  });
  previousMatch.addEventListener('click', function () {
    stepMatch(-1);
  });
  nextMatch.addEventListener('click', function () {
    stepMatch(1);
  });
  $output.on('keydown', function (event) {
    if (
      !resultTools.hidden &&
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'f'
    ) {
      event.preventDefault();
      openResultSearch();
    }
  });

  function selectCopyText(node) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  copyResult.addEventListener('click', async function () {
    const panel = panels.get(activeTab);
    const result = resultsFor(documentId)[activeTab];
    try {
      await navigator.clipboard.writeText(snapshotResult().text);
      copyStatus.textContent = 'Result copied';
      copyResult.querySelector('span').textContent = 'Copied';
      copyResult.classList.add('copied');
    } catch {
      if (result?.replacements?.length) {
        copyStatus.textContent = 'Could not copy result.';
        copyResult.querySelector('span').textContent = 'Copy failed';
      } else {
        selectCopyText(panel.content);
        copyStatus.textContent = 'Result selected for copying';
        copyResult.querySelector('span').textContent = 'Selected';
      }
    }
    clearTimeout(copyReset);
    copyReset = setTimeout(resetCopyFeedback, 2500);
  });

  $('#panel-build .copy-build-log').on('click', async function () {
    const panel = panels.get('build');
    const status = panel.element.querySelector('.copy-build-status');
    try {
      await navigator.clipboard.writeText(panel.content.textContent);
      status.textContent = 'Copied';
    } catch {
      selectCopyText(panel.content);
      status.textContent = 'Log selected for copying';
    }
  });

  function parseMacroReplacements(text, source) {
    const lines = source.split('\n');
    const replacements = [];
    let size = source.length;
    for (const match of text.matchAll(
      /^SUBST\(\/?input\.p\):\s*(\d+)\.(\d+)-(\d+)\s*=\s*\((\d+)\)\s*(.*)$/gm,
    )) {
      const line = Number(match[1]);
      if (lines[line - 1] === undefined) continue;
      size += lines[line - 1].length + match[5].length;
      if (replacements.length === 500 || size > 256 * 1024) return null;
      replacements.push({
        line: line,
        col: Number(match[2]) - 1,
        length: Number(match[4]),
        replacement: match[5],
      });
    }
    return replacements;
  }

  function applyEditorDiagnostics(diagnostics) {
    const lineCount = self.getCurrentCode().split('\n').length;
    self.setEditorErrors(
      diagnostics
        .filter(function (item) {
          return isSourceDiagnostic(item, lineCount);
        })
        .map(function (item) {
          return {
            startLine: item.line,
            endLine: item.line,
            message: item.message,
            type: item.type,
          };
        }),
    );
  }

  function restoreBuildStatus(source = self.getCurrentCode()) {
    const results = resultsFor(documentId);
    const build = results.build;
    const count = build?.source === source && (build.errors || build.warnings);
    $buildBadge
      .text(count || '')
      .toggleClass('visible', !!count)
      .toggleClass('tab-badge-warn', !!count && !build.errors);
    updateTabOverflow();
    const status = results.latestAction;
    const stale = status?.tone && status.source !== source;
    const label = stale ? 'Source changed' : (status?.status ?? 'ready');
    $status
      .removeClass('ok err warn')
      .addClass(stale ? '' : (status?.tone ?? 'ok'));
    if ($status.text() !== label) $status.text(label);
  }

  function updateNotes(source = self.getCurrentCode()) {
    const results = resultsFor(documentId);
    panels.forEach(function (panel, name) {
      const result = results[name];
      const stale = !!result && result.source !== source;
      const note = [];
      if (result?.truncated) note.push('Output truncated');
      if (stale)
        note.push(
          name === 'build'
            ? 'Source changed. Run or Compile to refresh diagnostics.'
            : 'Result from an earlier edit',
        );
      if (result?.status && result.action !== results.latestAction)
        note.push(result.status);
      panel.note.hidden = note.length === 0;
      panel.note.textContent = note.join(' · ');
    });
    $output
      .find('.build-diagnostics button')
      .prop('disabled', !!results.build && results.build.source !== source);
    if (diagnosticReturn) updateDiagnosticReturnLabel();
  }

  function renderPanel(name, result) {
    const panel = panels.get(name);
    panel.content.replaceChildren();
    if (panel.gutter) {
      panel.gutter.textContent = '';
      panel.gutter.hidden = true;
    }
    panel.empty.hidden = !!result && !!result.text.trim();
    panel.empty.textContent = result
      ? 'No results to display.'
      : panel.idleText;
    if (name === 'build') renderDiagnostics(result);
    if (name === 'macros')
      $macroStepper.prop('hidden', !result?.replacements?.length);
    if (result?.replacements?.length) {
      renderMacros(result, panel.content);
      panel.empty.hidden = true;
    } else if (result && name !== 'build' && name !== 'output') {
      self.highlightCode(
        result.text,
        name === 'asm' ? 'text/x-pawn-asm' : 'text/x-pawn',
        panel.content,
      );
    } else if (result) {
      panel.content.textContent = result.text;
    }
    if (panel.empty.hidden && panel.gutter) {
      const lines = result?.replacements?.length
        ? result.source.split('\n').length
        : panel.content.textContent.replace(/\n$/, '').split('\n').length;
      panel.gutter.textContent = Array.from({ length: lines }, function (_, i) {
        return i + 1;
      }).join('\n');
      panel.gutter.hidden = false;
    }
    if (name === activeTab) refreshResultTools(true);
  }

  function renderDiagnostics(result) {
    setDiagnosticReturn(null);
    const $list = $output.find('.build-diagnostics').empty();
    const $log = $output.find('.build-log');
    $list.prop('hidden', !result?.diagnostics.length);
    $log.prop({
      hidden: !result?.text.trim(),
      open: !result?.diagnostics.length,
    });
    $log.find('.copy-build-status').empty();
    if (!result) return;
    const lineCount = result.source.split('\n').length;
    result.diagnostics.forEach(function (item) {
      const location = item.file.replace(/^\//, '') + ':' + item.line;
      const detail = ' · ' + item.type + ' · ' + item.message;
      const $entry = $('<li/>').appendTo($list);
      if (isSourceDiagnostic(item, lineCount)) {
        const $button = $('<button type="button"/>')
          .append(
            $('<span class="diagnostic-source"/>').attr('data-line', item.line),
          )
          .append(document.createTextNode(detail));
        $button
          .on('click', function () {
            if (result.source !== self.getCurrentCode()) return;
            if ($output.hasClass('output-overlay')) {
              saveScroll();
              self.setOutputExpanded(false);
            }
            setDiagnosticReturn(this);
            self.goToSourceLine(item.line);
          })
          .appendTo($entry);
      } else {
        $entry.text(location + detail);
      }
    });
    updateDiagnosticNames();
  }

  function updateDiagnosticNames() {
    $output.find('.diagnostic-source').each(function () {
      this.textContent =
        self.getCurrentDocumentName() + ':' + this.dataset.line;
    });
  }

  function setMacroStep(result, step, scroll) {
    const panel = panels.get('macros');
    const direction = result.step - step;
    result.step = Math.max(1, Math.min(step, result.steps));
    $macroStepper
      .find('.current-step')
      .text(result.step + ' / ' + result.steps);
    $macroStepper.find('.backward').attr('aria-disabled', result.step === 1);
    $macroStepper
      .find('.forward')
      .attr('aria-disabled', result.step === result.steps);
    $(panel.content)
      .find('.repl-line')
      .each(function () {
        const index = Number(this.dataset.step);
        $(this)
          .toggleClass('behind', index < result.step)
          .toggleClass('active', index === result.step)
          .toggleClass('ahead', index > result.step)
          .toggleClass('dir-left', index === result.step && direction < 0)
          .toggleClass('dir-right', index === result.step && direction > 0);
      });
    if (scroll)
      panel.content
        .querySelector('.repl-line.active')
        ?.scrollIntoView({ block: 'nearest' });
  }

  $macroStepper.find('.backward, .forward').on('click', function () {
    if (this.getAttribute('aria-disabled') === 'true') return;
    const result = resultsFor(documentId).macros;
    setMacroStep(
      result,
      result.step + (this.classList.contains('forward') ? 1 : -1),
      true,
    );
    refreshResultTools(true);
  });

  function escape(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function renderMacros(result, node) {
    const rawLines = result.source.split('\n');
    const replacements = rawLines.map(function () {
      return [];
    });
    result.replacements.forEach(function (replacement, index) {
      const lineIndex = replacement.line - 1;
      const line = rawLines[lineIndex];
      const before = line.slice(0, replacement.col);
      const old = line.slice(
        replacement.col,
        replacement.col + replacement.length,
      );
      const after = line.slice(replacement.col + replacement.length);
      rawLines[lineIndex] = before + replacement.replacement + after;
      replacements[lineIndex].push(
        '<span class="repl-line" data-step="' +
          (index + 2) +
          '">' +
          escape(before) +
          '<span class="repl"><span class="old">' +
          escape(old) +
          '</span><span class="new">' +
          escape(replacement.replacement) +
          '</span></span>' +
          escape(after) +
          '</span>',
      );
    });
    node.innerHTML = replacements
      .map(function (variants, index) {
        if (!variants.length)
          return (
            '<span class="line">' + escape(rawLines[index] || ' ') + '</span>'
          );
        variants[0] = variants[0].replace('repl-line', 'repl-line first');
        const last = variants.length - 1;
        variants[last] = variants[last].replace('repl-line', 'repl-line last');
        return '<span class="line">' + variants.join('') + '</span>';
      })
      .join('');
    result.steps = result.replacements.length + 2;
    setMacroStep(result, result.step, false);
  }

  // Pre-warm the WASM compiler worker immediately so pawncc.wasm is loaded
  // and include files are unpacked into MEMFS before the user's first compile.
  // Without this, the first click has a multi-second cold-start delay.
  // Deferred 800 ms so it doesn't compete with the initial page render.
  const prewarmTimer = setTimeout(function () {
    execution.prewarmCompiler();
  }, 800);
  window.addEventListener('pagehide', function (event) {
    if (event.persisted) return;
    clearTimeout(prewarmTimer);
    execution.dispose();
  });

  return self;
})(window.PPG || {});
