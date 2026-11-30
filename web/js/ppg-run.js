'use strict';

window.PPG = (function (self) {
  // ---- WASM compile -------------------------------------------------------

  var wasmJobId = 0;
  var $app = $('.app');
  var $output = $app.find('.output');
  var $tabs = $output.find('[role="tab"]');
  var $runButtons = $('#run,#compile,#compile-lst,#compile-asm,#compile-macros');
  var $status = $('#compile-status');
  var $buildBadge = $('#build-tab-badge');
  var $macroStepper = $output.find('.macro-stepper');
  var documents = new Map();
  var documentId = self.getCurrentDocumentId();
  var activeTab = 'output';
  var tabRevision = 0;
  var diagnosticReturn = null;
  var compilingDocument = null;
  var runningDocument = null;
  var panels = new Map($tabs.toArray().map(function(tab) {
    var panel = document.getElementById(tab.getAttribute('aria-controls'));
    return [tab.dataset.tab, {
      element: panel,
      scroller: panel.querySelector('.scroller'),
      content: panel.querySelector('pre'),
      gutter: panel.querySelector('.output-gutter'),
      note: panel.querySelector('.result-note'),
      empty: panel.querySelector('.result-empty')
    }];
  }));

  function resultsFor(id) {
    if (!documents.has(id)) documents.set(id, {});
    return documents.get(id);
  }

  function activateTab(name, expand) {
    activeTab = name;
    var result = resultsFor(documentId)[name];
    if (expand || !$output.hasClass('output-collapsed')) {
      if (result) result.unread = false;
    }
    $tabs.each(function() {
      var selected = this.dataset.tab === name;
      $(this).toggleClass('active', selected).attr({'aria-selected': selected, tabindex: selected ? 0 : -1});
      panels.get(this.dataset.tab).element.hidden = !selected;
    });
    $app.trigger('outputTabChanged');
    updateResultIndicators();
    if (expand) self.setOutputExpanded(true);
    if (result) panels.get(name).scroller.scrollTo(result.left || 0, result.top || 0);
  }

  $tabs.on('click', function() {
    tabRevision++;
    saveScroll();
    activateTab(this.dataset.tab, true);
    restoreBuildStatus();
  }).on('keydown', function(event) {
    var index = $tabs.index(this);
    switch (event.key) {
      case 'ArrowLeft': index--; break;
      case 'ArrowRight': index++; break;
      case 'Home': index = 0; break;
      case 'End': index = $tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    var tab = $tabs.get((index + $tabs.length) % $tabs.length);
    tab.focus();
    tab.click();
  });

  function saveScroll() {
    var result = resultsFor(documentId)[activeTab];
    if (!result || $output.hasClass('output-collapsed')) return;
    var scroller = panels.get(activeTab).scroller;
    result.top = scroller.scrollTop;
    result.left = scroller.scrollLeft;
  }

  $app.on('outputCollapsing', saveScroll);
  $app.on('outputExpanded', function() { activateTab(activeTab, false); });

  $app.on('documentChanged', function() {
    var nextId = self.getCurrentDocumentId();
    var remainingIds = new Set(self.getDocumentIds());
    documents.forEach(function(_, id) {
      if (!remainingIds.has(id) && id !== documentId) documents.delete(id);
    });
    if (nextId === documentId) {
      updateNotes();
      return;
    }
    saveScroll();
    resultsFor(documentId).tab = activeTab;
    if (!remainingIds.has(documentId)) documents.delete(documentId);
    documentId = nextId;
    setDiagnosticReturn(null);
    var results = resultsFor(documentId);
    panels.forEach(function(_, name) { renderPanel(name, results[name]); });
    activateTab(results.tab || 'output', false);
    updateNotes();
    applyEditorDiagnostics(results.build?.source === self.getCurrentCode() ? results.build.diagnostics : []);
    restoreBuildStatus();
  }).on('sourceChanged', updateNotes);

  $status.text('ready').addClass('ok');

  // ---- Persistent WASM workers -------------------------------------------
  //
  // Workers are created once and reused across compiles/runs.  This avoids
  // re-initialising the WASM module (loading pawncc.js + unpacking ~854 KB of
  // include files into MEMFS) on every button press.
  //
  // On timeout the worker is terminated so a stuck AMX loop cannot block the
  // next run.  The worker is recreated transparently on the next request.

  var _compilerWorker = null;
  var _compilerPending = {};  // id → { resolve, timer }

  function getCompilerWorker() {
    if (_compilerWorker) return _compilerWorker;
    _compilerWorker = new Worker('/js/pawn-compiler-worker.js');
    _compilerWorker.onmessage = function(e) {
      var p = _compilerPending[e.data.id];
      if (!p) return;  // already timed out — ignore stale result
      clearTimeout(p.timer);
      delete _compilerPending[e.data.id];
      p.resolve(e.data);
    };
    _compilerWorker.onerror = function(err) {
      // Worker crashed unexpectedly — reject all pending and allow restart.
      var pending = _compilerPending;
      _compilerPending = {};
      _compilerWorker = null;
      for (var id in pending) {
        clearTimeout(pending[id].timer);
        pending[id].resolve({ id: +id, exitCode: 1, stdout: '', stderr: String(err), lst: '', asm: '', amxBytes: null });
      }
    };
    return _compilerWorker;
  }

  var _runnerWorker = null;
  var _runnerPending = {};  // id → { resolve, timer }

  function getRunnerWorker() {
    if (_runnerWorker) return _runnerWorker;
    _runnerWorker = new Worker('/js/pawn-runner-worker.js');
    _runnerWorker.onmessage = function(e) {
      var p = _runnerPending[e.data.id];
      if (!p) return;
      clearTimeout(p.timer);
      delete _runnerPending[e.data.id];
      p.resolve(e.data);
    };
    _runnerWorker.onerror = function(err) {
      var pending = _runnerPending;
      _runnerPending = {};
      _runnerWorker = null;
      for (var id in pending) {
        clearTimeout(pending[id].timer);
        pending[id].resolve({ id: +id, exitCode: 1, stdout: '', stderr: String(err) });
      }
    };
    return _runnerWorker;
  }

  // Returns a Promise resolving with { exitCode, stdout, stderr, lst, asm, amxBytes }.
  function wasmCompile(source, mode) {
    return new Promise(function(resolve) {
      var id = ++wasmJobId;
      var timer = setTimeout(function() {
        delete _compilerPending[id];
        // Terminate so a stuck compiler cannot block the next compile.
        if (_compilerWorker) { _compilerWorker.terminate(); _compilerWorker = null; }
        resolve({ id: id, exitCode: 1, stdout: '', stderr: 'Compile timeout.', lst: '', asm: '', amxBytes: null });
      }, 15000);
      _compilerPending[id] = { resolve: resolve, timer: timer };
      getCompilerWorker().postMessage({ id: id, source: source, mode: mode || 0 });
    });
  }

  // Returns a Promise resolving with { exitCode, stdout, stderr }.
  function wasmRun(amxBytes) {
    return new Promise(function(resolve) {
      var id = ++wasmJobId;
      var timer = setTimeout(function() {
        delete _runnerPending[id];
        // Terminate so an infinite loop in user code cannot block the next run.
        if (_runnerWorker) { _runnerWorker.terminate(); _runnerWorker = null; }
        resolve({ id: id, exitCode: 1, stdout: '', stderr: 'Execution timeout.' });
      }, 10000);
      _runnerPending[id] = { resolve: resolve, timer: timer };
      getRunnerWorker().postMessage({ id: id, amxBytes: amxBytes }, [amxBytes.buffer]);
    });
  }

  var modes = {run: 0, build: 0, lst: 1, asm: 2, macros: 3};

  $runButtons.on('click', function() {
    var mode = this.id === 'compile' ? 'build' : this.id.replace('compile-', '');
    compile(mode, this);
  });

  async function compile(mode, button) {
    if (compilingDocument !== null || (mode === 'run' && runningDocument !== null)) return;
    var id = documentId;
    compilingDocument = id;
    var source = self.getCurrentCode();
    var results = resultsFor(id);
    var action = {status: 'Compiling…', tone: '', tabRevision: tabRevision,
      collapseRevision: self.getOutputCollapseRevision()};
    results.latestAction = action;
    updateNotes();
    var compilerMenu = document.getElementById('compiler-menu');
    if (compilerMenu.getAttribute('aria-expanded') === 'true') {
      bootstrap.Dropdown.getInstance(compilerMenu).hide();
      compilerMenu.focus();
    }
    $(button).addClass('compiling');
    updateActionAvailability();
    restoreBuildStatus();
    try {
      var compiled = await wasmCompile(source, modes[mode]);
      var diagnostics = parseCompilerErrors(compiled.stderr);
      var failed = compiled.exitCode !== 0;
      var errors = diagnostics.filter(function(item) { return item.type !== 'warning'; }).length;
      var warnings = diagnostics.length - errors;
      var status = failed ? (errors ? errors + ' error(s)' : 'Compile failed')
        : warnings ? warnings + ' warning(s)' : 'OK';
      var updated = ['build'];
      results.build = {
        source: source,
        action: action,
        text: (compiled.stderr + (modes[mode] === 0 ? compiled.stdout : ''))
          .replace(/^SUBST\([^)]*\):.*$\n?/gm, ''),
        diagnostics: diagnostics,
        errors: errors,
        warnings: warnings,
        status: status,
        tone: failed ? 'err' : warnings ? 'warn' : 'ok'
      };
      var shouldRun = !failed && mode === 'run' && compiled.amxBytes?.byteLength;
      action.status = shouldRun ? 'Running…' : results.build.status;
      action.tone = shouldRun ? '' : results.build.tone;
      var target = shouldRun ? 'output' : failed || mode === 'run' ? 'build' : mode;
      if (!failed && mode !== 'build' && mode !== 'run') {
        var text = mode === 'asm'
          ? compiled.asm.replace(/; line ([0-9a-f]+)/gi, function(match, line) {
              return '; line ' + parseInt(line, 16);
            })
          : compiled.lst.replace(/(^#line \d+$\n\s*)+(#line \d+)/mg, '$2').trimStart();
        results[mode] = {source: source, text: text};
        if (mode === 'macros') {
          results.macros.replacements = parseMacroReplacements(compiled.stdout);
          results.macros.step = 1;
        }
        updated.push(mode);
      }
      var followResult = action.tabRevision === tabRevision;
      if (followResult) results.tab = target;
      if (!shouldRun && results[target]) results[target].unread = true;
      if (id === documentId) {
        if (!updated.includes(activeTab)) saveScroll();
        updated.forEach(function(name) { renderPanel(name, results[name]); });
        updateNotes();
        if (source === self.getCurrentCode()) applyEditorDiagnostics(diagnostics);
        if (followResult) {
          activateTab(target, false);
          if (!shouldRun) self.showOutputResult(action.collapseRevision);
        }
        updateResultIndicators();
      }
      if (shouldRun) runProgram(id, results, action, source, compiled.amxBytes);
    } catch (error) {
      results.build = {
        source: source, action: action, text: String(error), diagnostics: [],
        errors: 0, warnings: 0, status: 'Compiler unavailable', tone: 'err'
      };
      action.status = results.build.status;
      action.tone = results.build.tone;
      var followFailure = action.tabRevision === tabRevision;
      if (followFailure) results.tab = 'build';
      results.build.unread = true;
      if (id === documentId) {
        if (activeTab !== 'build') saveScroll();
        renderPanel('build', results.build);
        updateNotes();
        if (followFailure) {
          activateTab('build', false);
          self.showOutputResult(action.collapseRevision);
        }
        updateResultIndicators();
      }
    } finally {
      compilingDocument = null;
      $(button).removeClass('compiling');
      updateActionAvailability();
      restoreBuildStatus();
    }
  }

  async function runProgram(id, results, action, source, amxBytes) {
    runningDocument = id;
    var ran;
    try {
      ran = await wasmRun(amxBytes);
    } catch (error) {
      ran = {exitCode: 1, stderr: String(error)};
    } finally {
      runningDocument = null;
      updateActionAvailability();
    }
    var failed = ran.exitCode !== 0;
    var message = [ran.stdout, failed && ran.stderr].filter(Boolean).join('\n');
    results.output = {
      source: source,
      action: action,
      unread: true,
      text: message.trim() ? message : '(no output)',
      status: failed ? 'Runtime error ' + ran.exitCode : 'Done',
      tone: failed ? 'err' : 'ok'
    };
    action.status = results.output.status;
    action.tone = results.output.tone;
    if (id === documentId) {
      renderPanel('output', results.output);
      updateNotes();
      if (activeTab === 'output') {
        activateTab('output', false);
        if (action.tabRevision === tabRevision) self.showOutputResult(action.collapseRevision);
      }
      updateResultIndicators();
      restoreBuildStatus();
    }
  }

  function updateActionAvailability() {
    $runButtons.each(function() {
      var unavailable = compilingDocument !== null || (this.id === 'run' && runningDocument !== null);
      $(this).attr('aria-disabled', unavailable ? 'true' : null);
    });
  }

  function updateResultIndicators() {
    var results = resultsFor(documentId);
    $tabs.each(function() {
      var unread = !!results[this.dataset.tab]?.unread;
      $(this).toggleClass('result-unread', unread)
        .attr('aria-description', unread ? 'New result' : null);
    });
  }

  function setDiagnosticReturn(button) {
    diagnosticReturn = button;
    $('#return-diagnostic').prop('hidden', !button);
  }

  $('#return-diagnostic').on('click', function() {
    if (!diagnosticReturn) return;
    var button = diagnosticReturn;
    setDiagnosticReturn(null);
    activateTab('build', true);
    button.focus();
  });

  $('#panel-build .copy-build-log').on('click', async function() {
    var panel = panels.get('build');
    var status = panel.element.querySelector('.copy-build-status');
    try {
      await navigator.clipboard.writeText(panel.content.textContent);
      status.textContent = 'Copied';
    } catch {
      var range = document.createRange();
      range.selectNodeContents(panel.content);
      var selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = 'Log selected for copying';
    }
  });

  function parseCompilerErrors(text) {
    return Array.from(text.matchAll(/^([^\n]+?)\((\d+)\)\s*:\s*(error|warning|fatal error)\s+\d+:\s*(.+)$/gm), function(match) {
      return {file: match[1], line: Number(match[2]), type: match[3], message: match[4]};
    });
  }

  function parseMacroReplacements(text) {
    return Array.from(text.matchAll(/^SUBST\(\/?input\.p\):\s*(\d+)\.(\d+)-(\d+)\s*=\s*\((\d+)\)\s*(.*)$/gm), function(match) {
      return {line: Number(match[1]), col: Number(match[2]) - 1, length: Number(match[4]), replacement: match[5]};
    });
  }

  function isSourceDiagnostic(item, lineCount) {
    return /^\/?input\.p$/.test(item.file) && item.line > 0 && item.line <= lineCount;
  }

  function applyEditorDiagnostics(diagnostics) {
    var lineCount = self.getCurrentCode().split('\n').length;
    self.setEditorErrors(diagnostics.filter(function(item) {
      return isSourceDiagnostic(item, lineCount);
    }).map(function(item) {
      return {startLine: item.line, endLine: item.line, message: item.message, type: item.type};
    }));
  }

  function restoreBuildStatus() {
    var results = resultsFor(documentId);
    var build = results.build;
    var count = build && (build.errors || build.warnings);
    $buildBadge.text(count || '').toggleClass('visible', !!count)
      .toggleClass('tab-badge-warn', !!count && !build.errors);
    var status = results.latestAction;
    $status.removeClass('ok err warn').addClass(status ? status.tone : 'ok')
      .text(status ? status.status : 'ready');
  }

  function updateNotes() {
    var results = resultsFor(documentId);
    var source = self.getCurrentCode();
    panels.forEach(function(panel, name) {
      var result = results[name];
      var stale = !!result && result.source !== source;
      var note = [];
      if (stale) note.push('Result from an earlier edit');
      if (result?.status && result.action !== results.latestAction) note.push(result.status);
      panel.note.hidden = note.length === 0;
      panel.note.textContent = note.join(' · ');
    });
    $output.find('.build-diagnostics button').prop('disabled', !!results.build && results.build.source !== source);
  }

  function renderPanel(name, result) {
    var panel = panels.get(name);
    panel.content.replaceChildren();
    if (panel.gutter) panel.gutter.textContent = '';
    panel.empty.hidden = !!result && !!result.text.trim();
    panel.empty.textContent = result ? 'No results to display.' : 'No results yet.';
    if (name === 'build') renderDiagnostics(result);
    if (name === 'macros') $macroStepper.prop('hidden', !result?.replacements?.length);
    if (result?.replacements?.length) {
      renderMacros(result, panel.content);
      panel.empty.hidden = true;
    } else if (result && name !== 'build' && name !== 'output') {
      self.highlightCode(result.text, name === 'asm' ? 'text/x-pawn-asm' : 'text/x-pawn', panel.content);
    } else if (result) {
      panel.content.textContent = result.text;
    }
    if (panel.empty.hidden === false) return;
    var lines = result?.replacements?.length ? result.source.split('\n').length
      : panel.content.textContent.replace(/\n$/, '').split('\n').length;
    if (result && panel.gutter) panel.gutter.textContent = Array.from({length: lines}, function(_, i) { return i + 1; }).join('\n');
  }

  function renderDiagnostics(result) {
    setDiagnosticReturn(null);
    var $list = $output.find('.build-diagnostics').empty();
    var $log = $output.find('.build-log');
    $list.prop('hidden', !result?.diagnostics.length);
    $log.prop({hidden: !result?.text.trim(), open: !result?.diagnostics.length});
    $log.find('.copy-build-status').empty();
    if (!result) return;
    var lineCount = result.source.split('\n').length;
    result.diagnostics.forEach(function(item) {
      var label = item.file.replace(/^\//, '') + ':' + item.line + ' · ' + item.type + ' · ' + item.message;
      var $entry = $('<li/>').appendTo($list);
      if (isSourceDiagnostic(item, lineCount)) {
        $('<button type="button"/>').text(label).on('click', function() {
          if (result.source !== self.getCurrentCode()) return;
          if ($output.hasClass('output-overlay')) {
            saveScroll();
            self.setOutputExpanded(false);
            setDiagnosticReturn(this);
          }
          self.goToSourceLine(item.line);
        }).appendTo($entry);
      } else {
        $entry.text(label);
      }
    });
  }

  function setMacroStep(result, step, scroll) {
    var panel = panels.get('macros');
    var direction = result.step - step;
    result.step = Math.max(1, Math.min(step, result.steps));
    $macroStepper.find('.current-step').text(result.step + ' / ' + result.steps);
    $macroStepper.find('.backward').attr('aria-disabled', result.step === 1);
    $macroStepper.find('.forward').attr('aria-disabled', result.step === result.steps);
    $(panel.content).find('.repl-line').each(function() {
      var index = Number(this.dataset.step);
      $(this).toggleClass('behind', index < result.step)
        .toggleClass('active', index === result.step)
        .toggleClass('ahead', index > result.step)
        .toggleClass('dir-left', index === result.step && direction < 0)
        .toggleClass('dir-right', index === result.step && direction > 0);
    });
    if (scroll) panel.content.querySelector('.repl-line.active')?.scrollIntoView({block: 'nearest'});
  }

  $macroStepper.find('.backward, .forward').on('click', function() {
    if (this.getAttribute('aria-disabled') === 'true') return;
    var result = resultsFor(documentId).macros;
    setMacroStep(result, result.step + (this.classList.contains('forward') ? 1 : -1), true);
  });

  function escape(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function onCompilerOutput(output) {
    if (output.runId !== runId) return;
    // Strip SUBST(...) lines — macro substitution output belongs in the Macros tab only.
    var data = (output.data || '').replace(/^SUBST\([^)]*\):.*$\n?/mg, '');
    if (data.trim()) {
      $compilerOutput.append($('<span/>').text(data));
      $outputScroller.scrollTop($outputScroller[0].scrollHeight - $outputScroller.height());
    }
  }

  function onCompilerErrors(output) {
    if (output.runId !== runId) return;
    if (output.data) {
      self.setEditorErrors(output.data.map(function(e) {
        return {
          startLine: e.line,
          endLine: e.line,
          message: e.message,
          type: e.type
        };
      }));
    }
  }

  function onCompilerLST(output) {
    if (output.runId !== runId) return;

    $runButtons.removeAttr('disabled');

    if (activeMode === 'macros' && output.macroReplacements && output.macroReplacements.length > 0) {
      renderMacros(output);
    } else {
      var value = output.data || '';
      value = value.replace(/(^#line \d+$\n\s*)+(#line \d+)/mg, '$2').trimLeft();
      self.highlightCode(value, 'text/x-pawn', $compilerOutputLst.get(0));
    }
  }

  function renderMacros(result, node) {
    var rawLines = result.source.split('\n');
    var replacements = rawLines.map(function() { return []; });
    result.replacements.forEach(function(replacement, index) {
      var lineIndex = replacement.line - 1;
      var line = rawLines[lineIndex];
      var before = line.slice(0, replacement.col);
      var old = line.slice(replacement.col, replacement.col + replacement.length);
      var after = line.slice(replacement.col + replacement.length);
      rawLines[lineIndex] = before + replacement.replacement + after;
      replacements[lineIndex].push(
        '<span class="repl-line" data-step="' + (index + 2) + '">' + escape(before) +
        '<span class="repl"><span class="old">' + escape(old) + '</span><span class="new">' +
        escape(replacement.replacement) + '</span></span>' + escape(after) + '</span>'
      );
    });
    node.innerHTML = replacements.map(function(variants, index) {
      if (!variants.length) return '<span class="line">' + escape(rawLines[index] || ' ') + '</span>';
      variants[0] = variants[0].replace('repl-line', 'repl-line first');
      var last = variants.length - 1;
      variants[last] = variants[last].replace('repl-line', 'repl-line last');
      return '<span class="line">' + variants.join('') + '</span>';
    }).join('');
    result.steps = result.replacements.length + 2;
    setMacroStep(result, result.step, false);
  }

  // Pre-warm the WASM compiler worker immediately so pawncc.wasm is loaded
  // and include files are unpacked into MEMFS before the user's first compile.
  // Without this, the first click has a multi-second cold-start delay.
  // Deferred 800 ms so it doesn't compete with the initial page render.
  setTimeout(function() { getCompilerWorker(); }, 800);

  return self;
}(window.PPG || {}));
