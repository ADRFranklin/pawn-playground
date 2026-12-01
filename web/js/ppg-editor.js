import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import {
  deleteLine,
  selectLine,
  moveLineUp,
  moveLineDown,
  copyLineUp,
  copyLineDown,
} from '@codemirror/commands';
import { selectNextOccurrence } from '@codemirror/search';
import { setDiagnostics } from '@codemirror/lint';
import { vim } from '@replit/codemirror-vim';
import { emacs } from '@replit/codemirror-emacs';
import { vscodeKeymap } from '@replit/codemirror-vscode-keymap';
import { highlightCode } from './ppg-language.js';
import {
  createPawnEditor,
  pawnEditorExtensions,
  pawnKeymap,
} from './ppg-pawn-editor.js';
import {
  storageKeys,
  restoreEditorState,
  serializeDocument,
  readSavedDocuments,
  writeSavedDocuments,
  mergeSavedDocuments,
} from './ppg-editor-state.js';

window.PPG = (function (self) {
  const $app = $('.app');
  const $editor = $app.find('.source-pane > .editor');
  const $documentList = $app.find('.document-list');

  let lintErrors = [];
  let keyMap = localStorage.keyMap || 'default';
  const keymapOptions = $('.select-keymap [data-keymap]');

  function updateKeymapOptions() {
    keymapOptions.each(function () {
      const selected = this.dataset.keymap === keyMap;
      $(this)
        .toggleClass('active', selected)
        .attr('aria-current', selected ? 'true' : null);
    });
  }

  updateKeymapOptions();

  const keymapConfig = new Compartment();
  const wrapConfig = new Compartment();
  let wrapLines = localStorage.ppgWrapLines === 'true';
  const wrapButton = document.getElementById('wrap-lines');
  wrapButton.setAttribute('aria-pressed', wrapLines);

  function wrappingExtension() {
    return wrapLines ? EditorView.lineWrapping : [];
  }

  const compileKeys = {
    c: 'compile',
    l: 'compile-lst',
    a: 'compile-asm',
    m: 'compile-macros',
  };
  document.addEventListener(
    'keydown',
    (event) => {
      const target = event.target;
      if (
        !target.closest?.('.app') ||
        target.closest('[aria-modal="true"]') ||
        target.matches('input, textarea, select') ||
        (target.isContentEditable && !target.closest('.cm-content'))
      )
        return;
      let action;
      if (
        event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.metaKey &&
        event.key === 'Enter'
      ) {
        action = 'run';
      } else if (
        event.altKey &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        action =
          compileKeys[event.key.toLowerCase()] ||
          compileKeys[event.code?.replace(/^Key/, '').toLowerCase()];
      }
      if (!action || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) document.getElementById(action).click();
    },
    true,
  );

  const sublimeKeymap = [
    { key: 'Mod-d', run: selectNextOccurrence },
    { key: 'Mod-Shift-k', run: deleteLine },
    { key: 'Mod-l', run: selectLine },
    { key: 'Alt-Up', run: moveLineUp },
    { key: 'Alt-Down', run: moveLineDown },
    { key: 'Alt-Shift-Up', run: copyLineUp },
    { key: 'Alt-Shift-Down', run: copyLineDown },
  ];

  function selectedKeymap() {
    const bindings =
      keyMap === 'vscode'
        ? keymap.of(vscodeKeymap)
        : keyMap === 'sublime'
          ? keymap.of(sublimeKeymap)
          : keyMap === 'vim'
            ? vim()
            : keyMap === 'emacs'
              ? emacs()
              : [];
    return [bindings, pawnKeymap];
  }

  function extensions() {
    return pawnEditorExtensions({
      bindings: keymapConfig.of(selectedKeymap()),
      extensions: [
        wrapConfig.of(wrappingExtension()),
        EditorView.updateListener.of((update) => {
          if (!docs?.[activeDoc]?.uid) return;
          docs[activeDoc].state = update.state;
          if (update.docChanged) {
            if (lintErrors.length) {
              lintErrors = [];
              docs[activeDoc].errors = [];
              queueMicrotask(() => applyDiagnostics());
            }
            if (!docs[activeDoc].preview) setSaveTimeout();
            $app.trigger('sourceChanged');
          }
        }),
      ],
    });
  }

  function applyDiagnostics() {
    const doc = view.state.doc;
    const diagnostics = lintErrors.map((error) => {
      const start = doc.line(Math.max(1, Math.min(doc.lines, error.startLine)));
      const end = doc.line(
        Math.max(start.number, Math.min(doc.lines, error.endLine)),
      );
      return {
        from: start.from,
        to: end.to,
        message: error.message,
        severity: error.type === 'warning' ? 'warning' : 'error',
      };
    });
    view.dispatch(setDiagnostics(view.state, diagnostics));
  }

  let saveTimeout = null;
  let saveRequested = false;
  let syncNoticeTimer;

  function setSaveTimeout() {
    if (saveTimeout !== null) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(function () {
      saveTimeout = null;
      saveDocuments();
    }, 250);
  }

  const demoCode = [
    '#include <open.mp>',
    '',
    '#define MAX_ITEMS 5',
    '#define GREET(%1) "Hello, " %1',
    '',
    'main()',
    '{',
    '\tnew items[MAX_ITEMS];',
    '\tnew greeting[] = GREET("world!");',
    '\t',
    '\tprintf("%s\\n", greeting);',
    '\t',
    '\tfor (new i = 0; i < MAX_ITEMS; i++) {',
    '\t\titems[i] = i * i;',
    '\t\tprintf("items[%d] = %d\\n", i, items[i]);',
    '\t}',
    '}',
  ].join('\n');

  const pickerElement = document.getElementById('document-picker');
  let activeDoc = 0;
  let openDocumentActions = null;
  let docs;
  let savedActive;
  let savedBaseline;
  let saveRev;

  loadDocuments();
  const view = createPawnEditor($editor.get(0), { state: docs[1].state });
  view.scrollDOM.addEventListener('scroll', () => {
    if (!docs[activeDoc]?.uid) return;
    docs[activeDoc].scrollTop = view.scrollDOM.scrollTop;
    docs[activeDoc].scrollLeft = view.scrollDOM.scrollLeft;
  });
  setActiveDocument(findActiveDoc() || 1);
  if (localStorage[storageKeys.version] !== '6') saveDocuments();

  $(window).on('storage', function (e) {
    if (
      e.originalEvent.key !== storageKeys.revision ||
      readRevision() === saveRev
    )
      return;
    if (saveTimeout !== null || saveRequested) {
      clearTimeout(saveTimeout);
      saveTimeout = null;
      saveDocuments();
    } else {
      mergeDocuments();
    }
  });

  // ---- Lint ----------------------------------------------------------------

  self.clearEditorErrors = function () {
    lintErrors = [];
    if (docs[activeDoc]) docs[activeDoc].errors = [];
    applyDiagnostics();
  };

  self.setEditorErrors = function (errors) {
    lintErrors = errors;
    if (docs[activeDoc]) docs[activeDoc].errors = errors;
    applyDiagnostics();
  };

  // ---- Documents -----------------------------------------------------------

  // ---- New document modal ------------------------------------------------

  const $newDocModal = $('#new-doc-modal');
  const $newDocInput = $('#new-doc-name');
  const $newDocConfirm = $('#new-doc-confirm');
  const $newDocTemplate = $('#new-doc-template');
  let pendingName = null;
  const bsNewDocModal = new bootstrap.Modal($newDocModal[0]);

  const $deleteDocModal = $('#delete-doc-modal');
  const $deleteDocName = $('#delete-doc-name');
  const $deleteDocConfirm = $('#delete-doc-confirm');
  const bsDeleteDocModal = new bootstrap.Modal($deleteDocModal[0]);
  let _pendingDeleteDoc = null;

  function promptDeleteDocument(docIdx) {
    if (docIdx === 0) return;
    const doc = docs[docIdx];
    _pendingDeleteDoc = doc.uid;
    $('#delete-doc-modal-label').text(
      doc.preview ? 'Close preview' : 'Delete document',
    );
    $('#delete-doc-verb').text(doc.preview ? 'Close' : 'Delete');
    $('#close-preview-detail').prop('hidden', !doc.preview);
    $deleteDocName.text(doc.name);
    $deleteDocConfirm
      .text(doc.preview ? 'Close preview' : 'Delete')
      .prop('disabled', true);
    bsDeleteDocModal.show();
  }

  $deleteDocConfirm.on('click', function () {
    this.blur(); // move focus out before Bootstrap sets aria-hidden
    bsDeleteDocModal.hide();
    const index = docs.findIndex((doc) => doc.uid === _pendingDeleteDoc);
    if (index > 0) deleteDocument(index);
    _pendingDeleteDoc = null;
  });

  $deleteDocModal
    .on('shown.bs.modal', function () {
      $deleteDocConfirm.prop('disabled', false);
    })
    .on('hidden.bs.modal', function () {
      _pendingDeleteDoc = null;
    });

  function isNameTaken(name, exceptUid) {
    for (let i = 0; i < docs.length; i++) {
      if (
        docs[i].name === name &&
        (exceptUid === undefined || docs[i].uid !== exceptUid)
      )
        return true;
    }
    return false;
  }

  function promptNewDocument(callback, options = {}) {
    if (pendingName) return;
    pendingName = {
      callback,
      options,
      trigger: document.activeElement,
      ready: false,
      queued: false,
      result: null,
    };
    const labels = {
      create: ['New document', 'Create'],
      rename: ['Rename document', 'Rename'],
      save: ['Save as document', 'Save'],
    }[options.mode || 'create'];
    $('#new-doc-modal-label').text(labels[0]);
    $newDocConfirm.text(labels[1]);
    $('#save-preview-help').prop('hidden', options.mode !== 'save');
    $newDocInput.val(options.document?.name || '').removeClass('is-invalid');
    $newDocTemplate
      .val('starter')
      .closest('.document-template')
      .prop('hidden', options.mode !== 'create');
    bsNewDocModal.show();
  }

  function submitDocumentName() {
    if (!pendingName || pendingName.result) return;
    if (!pendingName.ready) {
      pendingName.queued = true;
      return;
    }
    const name = $newDocInput.val().trim();
    const error = !name
      ? 'Please enter a name.'
      : isNameTaken(
            name,
            pendingName.options.document?.uid ?? pendingName.options.excludeUid,
          )
        ? 'A document with that name already exists.'
        : '';
    if (error) {
      $newDocInput.addClass('is-invalid').next('.invalid-feedback').text(error);
      $newDocInput.trigger('focus');
      return;
    }
    pendingName.result = { name, template: $newDocTemplate.val() };
    if ($newDocModal[0].contains(document.activeElement))
      document.activeElement.blur();
    bsNewDocModal.hide();
  }

  $('#new-doc-form').on('submit', function (event) {
    event.preventDefault();
    submitDocumentName();
  });

  $newDocModal
    .on('shown.bs.modal', function () {
      if (!pendingName) return;
      pendingName.ready = true;
      $newDocInput.trigger('focus');
      if (pendingName.options.mode === 'rename') $newDocInput[0].select();
      if (pendingName.queued) submitDocumentName();
    })
    .on('hidden.bs.modal', function () {
      if (!pendingName) return;
      const request = pendingName;
      pendingName = null;
      if (request.result) {
        request.callback(request.result.name, request.result.template);
        if (
          request.options.mode !== 'rename' &&
          !window.matchMedia('(pointer: coarse)').matches
        )
          view.focus();
      } else if (
        request.trigger?.getClientRects().length &&
        getComputedStyle(request.trigger).visibility === 'visible'
      ) {
        request.trigger.focus();
      }
    });

  $newDocInput.on('input', function () {
    $newDocInput.removeClass('is-invalid');
  });

  // -------------------------------------------------------------------------

  function setActiveDocument(doc) {
    if (doc === 0) {
      promptNewDocument(
        function (name, template) {
          createDocument(
            name,
            template === 'demo' ? demoCode : 'main() {\n}\n',
          );
        },
        { mode: 'create' },
      );
      return; // async — callback handles the rest
    }

    activeDoc = doc;
    view.setState(docs[doc].state);
    view.dispatch({
      effects: [
        keymapConfig.reconfigure(selectedKeymap()),
        wrapConfig.reconfigure(wrappingExtension()),
      ],
    });
    view.scrollDOM.scrollTop = docs[doc].scrollTop || 0;
    view.scrollDOM.scrollLeft = docs[doc].scrollLeft || 0;
    lintErrors = docs[doc].errors || [];
    applyDiagnostics();
    syncDocumentList();
    $app.trigger('documentChanged');
  }

  function syncDocumentList() {
    const current = docs[activeDoc];
    $('#active-document-name, #active-document-toggle')
      .text(current.name)
      .attr('title', current.name);
    $('#save-preview, #source-preview-label').prop('hidden', !current.preview);
    const focused = document.activeElement;
    const focusedId = focused.closest('.document-row')?.dataset.docUid;
    const focusedAction = focused.dataset.docAction;
    const scrollTop = $documentList[0].scrollTop;
    let focusTarget;
    $documentList.empty();
    docs.slice(1).forEach(function (doc, offset) {
      const idx = offset + 1;
      const $row = $('<div class="document-row"/>')
        .attr('data-doc-uid', doc.uid)
        .toggleClass('active', idx === activeDoc);
      const $main = $('<div class="document-row-main"/>').appendTo($row);
      const $item = $('<a class="list-group-item" href="#"/>')
        .attr('aria-current', idx === activeDoc ? 'true' : null)
        .attr({ 'data-doc-id': doc.uid, title: doc.name })
        .data('doc-idx', idx)
        .appendTo($main);
      $('<span class="doc-item-name"/>').text(doc.name).appendTo($item);
      const actionsId = 'document-actions-' + doc.uid;
      const $trigger = $(
        '<button class="doc-actions-toggle" data-doc-action="toggle" type="button"/>',
      )
        .attr({
          'aria-label': 'Actions for ' + doc.name,
          'aria-controls': actionsId,
          'aria-expanded': openDocumentActions === doc.uid,
          title: 'Document actions',
        })
        .html('<i class="bi bi-three-dots" aria-hidden="true"></i>')
        .appendTo($main);
      const $actions = $('<div class="document-actions"/>')
        .attr('id', actionsId)
        .prop('hidden', openDocumentActions !== doc.uid)
        .appendTo($row);
      $(
        '<button class="source-control" type="button" data-doc-action="rename">Rename</button>',
      ).appendTo($actions);
      $(
        '<button class="source-control" type="button" data-doc-action="delete"/>',
      )
        .text(doc.preview ? 'Close preview' : 'Delete')
        .appendTo($actions);
      $documentList.append($row);
      if (String(doc.uid) === focusedId) {
        focusTarget =
          Array.from($row[0].querySelectorAll('[data-doc-action]')).find(
            (button) => button.dataset.docAction === focusedAction,
          ) || $item[0];
        if (focusTarget.closest('[hidden]')) focusTarget = $trigger[0];
      }
    });
    $documentList[0].scrollTop = scrollTop;
    if (focusedId)
      (focusTarget || document.querySelector('.new-doc')).focus({
        preventScroll: true,
      });
    if (pickerElement?.classList.contains('show')) renderDocumentPicker();
  }

  const picker = new bootstrap.Modal(pickerElement);
  const pickerTrigger = document.getElementById('open-document-picker');
  const pickerQuery = document.getElementById('document-picker-query');
  const pickerResults = document.getElementById('document-picker-results');
  const pickerEmpty = document.getElementById('document-picker-empty');
  let pickedDocument = false;

  function renderDocumentPicker() {
    const query = pickerQuery.value.trim().toLowerCase();
    const focused = document.activeElement.dataset.pickerUid;
    const fragment = document.createDocumentFragment();
    docs
      .slice(1)
      .filter((doc) => doc.name.toLowerCase().includes(query))
      .forEach(function (doc) {
        const entry = document.createElement('li');
        const button = document.createElement('button');
        button.className = 'dropdown-item';
        button.type = 'button';
        button.textContent = doc.name;
        button.dataset.pickerUid = doc.uid;
        if (doc.uid === docs[activeDoc].uid)
          button.setAttribute('aria-current', 'true');
        entry.append(button);
        fragment.append(entry);
      });
    pickerResults.replaceChildren(fragment);
    pickerEmpty.hidden = pickerResults.childElementCount !== 0;
    if (focused) {
      const equivalent = Array.from(
        pickerResults.querySelectorAll('button'),
      ).find((button) => button.dataset.pickerUid === focused);
      (equivalent || pickerQuery).focus();
    }
  }

  pickerTrigger.addEventListener('click', function () {
    pickedDocument = false;
    pickerQuery.value = '';
    renderDocumentPicker();
    picker.show();
  });
  pickerElement.addEventListener('shown.bs.modal', function () {
    pickerQuery.focus();
  });
  pickerElement.addEventListener('hide.bs.modal', function () {
    if (pickerElement.contains(document.activeElement))
      document.activeElement.blur();
  });
  pickerElement.addEventListener('hidden.bs.modal', function () {
    if (pickedDocument) view.focus();
    else pickerTrigger.focus();
  });
  pickerQuery.addEventListener('input', renderDocumentPicker);
  pickerResults.addEventListener('click', function (event) {
    const selected = event.target.closest('[data-picker-uid]');
    if (!selected) return;
    const index = docs.findIndex(
      (doc) => String(doc.uid) === selected.dataset.pickerUid,
    );
    if (index < 1) return;
    pickedDocument = true;
    setActiveDocument(index);
    saveDocuments();
    picker.hide();
  });
  pickerElement.addEventListener('keydown', function (event) {
    const rows = Array.from(pickerResults.querySelectorAll('button'));
    if (!rows.length) return;
    const current = rows.indexOf(document.activeElement);
    if (
      event.key === 'Enter' &&
      event.target === pickerQuery &&
      !event.isComposing
    ) {
      event.preventDefault();
      rows[0].click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (event.key === 'ArrowUp' && current === 0) pickerQuery.focus();
      else if (event.key === 'ArrowUp' && current === -1) rows.at(-1).focus();
      else
        rows[
          Math.min(
            rows.length - 1,
            current + (event.key === 'ArrowDown' ? 1 : -1),
          )
        ].focus();
    }
  });

  function readRevision() {
    return Number(localStorage[storageKeys.revision]) || 0;
  }

  function nextDocumentId(used) {
    let id = Date.now();
    while (used.has(id)) id++;
    used.add(id);
    return id;
  }

  function usedDocumentIds() {
    return new Set(
      [...docs.slice(1), ...readSavedDocuments(localStorage).documents].map(
        (doc) => doc.uid,
      ),
    );
  }

  function createDocument(name, code, preview = false) {
    const index =
      docs.push({
        name,
        uid: nextDocumentId(usedDocumentIds()),
        preview,
        state: EditorState.create({ doc: code, extensions: extensions() }),
      }) - 1;
    setActiveDocument(index);
    if (!preview) saveDocuments();
  }

  function savedLocalDocuments() {
    return docs
      .slice(1)
      .filter((doc) => !doc.preview)
      .map(serializeDocument);
  }

  function restoreDocument(savedDoc) {
    return {
      name: savedDoc.name,
      uid: savedDoc.uid,
      errors: savedDoc.errors || [],
      state: restoreEditorState(savedDoc, extensions()),
      scrollTop: savedDoc.scrollTop || 0,
      scrollLeft: savedDoc.scrollLeft || 0,
    };
  }

  function mergeDocuments() {
    const remote = readSavedDocuments(localStorage);
    const local = savedLocalDocuments();
    const used = new Set(
      [...docs.slice(1), ...remote.documents].map((doc) => doc.uid),
    );
    const names = new Set(
      [...local, ...remote.documents].map((doc) => doc.name),
    );
    const current = docs[activeDoc];
    const merged = mergeSavedDocuments(
      savedBaseline,
      local,
      remote.documents,
      function (doc) {
        const prefix = doc.name + ' (conflict copy';
        let name = prefix + ')';
        for (let copy = 2; names.has(name); copy++)
          name = prefix + ' ' + copy + ')';
        names.add(name);
        return { ...doc, name, uid: nextDocumentId(used) };
      },
    );
    savedBaseline = remote.documents;
    savedActive = remote.active;
    saveRev = readRevision();

    const localState = new Map(docs.slice(1).map((doc) => [doc.uid, doc]));
    const localObjects = new Set(local);
    const preview = docs.filter((doc) => doc.preview);
    docs = [
      docs[0],
      ...merged.documents.map((doc) =>
        localObjects.has(doc) ? localState.get(doc.uid) : restoreDocument(doc),
      ),
      ...preview,
    ];
    ensureLocalDocument();
    const activeId = merged.conflicts.get(current.uid) || current.uid;
    const index = docs.findIndex((doc) => doc.uid === activeId);
    if (index > 0 && docs[index] === current) {
      activeDoc = index;
      syncDocumentList();
      $app.trigger('documentChanged');
    } else {
      setActiveDocument(index > 0 ? index : findActiveDoc() || 1);
    }
    if (merged.conflicts.size) {
      showDocumentNotice(
        'Edits from both tabs were kept. Look for the conflict copy in Documents.',
      );
    }
  }

  function showDocumentNotice(message) {
    const notice = $('#document-sync-status').text(message).addClass('visible');
    clearTimeout(syncNoticeTimer);
    syncNoticeTimer = setTimeout(function () {
      notice.removeClass('visible').empty();
    }, 5000);
  }

  function saveDocuments() {
    if (!navigator.locks) {
      persistDocuments();
      return;
    }
    if (saveRequested) return;
    saveRequested = true;
    navigator.locks
      .request('pawn-playground-documents', function () {
        saveRequested = false;
        persistDocuments();
      })
      .catch(function () {
        saveRequested = false;
        $('#document-sync-status')
          .text('Could not save documents. Try editing again.')
          .addClass('visible');
      });
  }

  function persistDocuments() {
    if (readRevision() !== saveRev) mergeDocuments();
    const current = docs[activeDoc];
    const fallback =
      docs[findActiveDoc()] || docs.find((doc) => doc.uid && !doc.preview);
    const active = current.preview ? fallback.uid : current.uid;
    const snapshot = savedLocalDocuments();
    if (
      localStorage[storageKeys.version] === '6' &&
      String(active) === String(localStorage[storageKeys.active]) &&
      JSON.stringify(snapshot) === localStorage[storageKeys.documents]
    )
      return;
    savedActive = active;
    saveRev = writeSavedDocuments(localStorage, snapshot, active);
    savedBaseline = snapshot;
  }

  function findActiveDoc() {
    const index = docs.findIndex((doc) => doc.uid === Number(savedActive));
    return index > 0 ? index : null;
  }

  function ensureLocalDocument() {
    if (docs.some((doc) => doc.uid && !doc.preview)) return;
    docs.splice(1, 0, {
      name: 'demo',
      uid: nextDocumentId(usedDocumentIds()),
      state: EditorState.create({ doc: demoCode, extensions: extensions() }),
    });
  }

  function loadDocuments() {
    const saved = readSavedDocuments(localStorage);
    savedActive = saved.active;
    savedBaseline = saved.documents;
    saveRev = readRevision();
    docs = [{ name: 'New document' }, ...saved.documents.map(restoreDocument)];
    ensureLocalDocument();
  }

  function deleteDocument(doc) {
    const removed = docs[doc];
    const wasActive = activeDoc === doc;
    docs.splice(doc, 1);
    ensureLocalDocument();
    const previousLocal = removed.preview && wasActive ? findActiveDoc() : null;
    if (previousLocal) {
      activeDoc = previousLocal;
    } else if (activeDoc >= docs.length) {
      activeDoc = docs.length - 1;
    } else if (activeDoc >= doc) {
      activeDoc = Math.max(1, activeDoc - 1);
    }
    setActiveDocument(activeDoc);
    if (removed.preview) leaveSharedLink();
    saveDocuments();
  }

  // Bootstrap 5 uses .dropdown-item, still selectable the same way
  keymapOptions.on('click', function () {
    keyMap = this.dataset.keymap;
    view.dispatch({ effects: keymapConfig.reconfigure(selectedKeymap()) });
    localStorage.keyMap = keyMap;
    updateKeymapOptions();
    document.getElementById('editor-settings').focus();
  });

  function showDocumentActions(uid, focusAction) {
    openDocumentActions = uid;
    $documentList.find('.document-row').each(function () {
      const open = Number(this.dataset.docUid) === uid;
      const trigger = this.querySelector('.doc-actions-toggle');
      trigger.setAttribute('aria-expanded', open);
      this.querySelector('.document-actions').hidden = !open;
      if (open) {
        const action = focusAction
          ? this.querySelector('[data-doc-action="rename"]')
          : trigger;
        action.focus();
        this.querySelector('.document-actions').scrollIntoView({
          block: 'nearest',
        });
      }
    });
  }

  function restoreDocumentActionsFocus(modal, uid) {
    modal.one('hidden.bs.modal', function () {
      if (
        !window.matchMedia('(min-width: 900px)').matches ||
        $documentList.closest('[hidden]').length
      )
        return;
      const trigger = $documentList.find(
        '[data-doc-uid="' + uid + '"] .doc-actions-toggle',
      )[0];
      (trigger || document.querySelector('.new-doc')).focus({
        preventScroll: true,
      });
    });
  }

  $documentList
    .on('click', '[data-doc-action]', function () {
      const uid = Number(this.closest('.document-row').dataset.docUid);
      const index = docs.findIndex((doc) => doc.uid === uid);
      if (index < 1) return;
      switch (this.dataset.docAction) {
        case 'toggle':
          showDocumentActions(openDocumentActions === uid ? null : uid);
          break;
        case 'rename':
          showDocumentActions(null);
          restoreDocumentActionsFocus($newDocModal, uid);
          promptNewDocument(
            function (name) {
              const doc = docs.find((item) => item.uid === uid);
              if (!name || !doc || doc.name === name) return;
              doc.name = name;
              syncDocumentList();
              $app.trigger('documentChanged');
              saveDocuments();
            },
            { mode: 'rename', document: docs[index] },
          );
          break;
        case 'delete':
          showDocumentActions(null);
          restoreDocumentActionsFocus($deleteDocModal, uid);
          promptDeleteDocument(index);
          break;
      }
    })
    .on('contextmenu', '.document-row', function (event) {
      event.preventDefault();
      showDocumentActions(Number(this.dataset.docUid), true);
    })
    .on('keydown', '.document-row', function (event) {
      if (event.key !== 'Escape' || openDocumentActions === null) return;
      event.preventDefault();
      event.stopPropagation();
      showDocumentActions(null);
      this.querySelector('.doc-actions-toggle').focus();
    });

  $(document).on('click', function (event) {
    if (openDocumentActions !== null && !event.target.closest('.document-row'))
      showDocumentActions(null);
  });

  $('.new-doc').on('click', function (event) {
    event.preventDefault();
    setActiveDocument(0);
  });

  wrapButton.addEventListener('click', function () {
    wrapLines = !wrapLines;
    localStorage.ppgWrapLines = String(wrapLines);
    wrapButton.setAttribute('aria-pressed', wrapLines);
    view.dispatch({ effects: wrapConfig.reconfigure(wrappingExtension()) });
    document.getElementById('editor-settings').focus();
  });

  $documentList.on('click', 'a', function (e) {
    e.preventDefault();
    showDocumentActions(null);
    setActiveDocument($(this).data('doc-idx'));
    saveDocuments();
    view.focus();
    return false;
  });

  // ---- Public API ----------------------------------------------------------

  self.setEditorFocus = function () {
    view.focus();
  };
  self.updateEditorSize = function () {
    view.requestMeasure();
  };
  self.openSharedPreview = function (code, filename = 'Shared snippet') {
    createDocument(filename, code, true);
  };
  const trigger = document.getElementById('source-actions-menu');
  new ResizeObserver(function () {
    if (getComputedStyle(trigger).display !== 'none') return;
    const hadFocus = document.activeElement === trigger;
    bootstrap.Dropdown.getInstance(trigger)?.hide();
    if (hadFocus)
      trigger.parentElement
        .querySelector('.dropdown-item:not([hidden])')
        ?.focus();
  }).observe(trigger.closest('.source-pane'));
  $('#save-preview').on('click', function () {
    const preview = docs[activeDoc];
    if (!preview.preview) return;
    promptNewDocument(
      function (name) {
        if (!name) return;
        preview.name = name;
        preview.preview = false;
        syncDocumentList();
        $app.trigger('documentChanged');
        saveDocuments();
        leaveSharedLink();
        showDocumentNotice('Local copy created.');
      },
      { mode: 'save', excludeUid: preview.uid },
    );
  });
  function leaveSharedLink() {
    if (location.pathname.startsWith('/s/'))
      window.history.replaceState(null, '', '/');
  }

  self.getCurrentDocumentId = function () {
    return docs[activeDoc].uid;
  };
  self.getCurrentDocumentName = function () {
    return docs[activeDoc].name;
  };
  self.getDocumentIds = function () {
    return docs.slice(1).map((doc) => doc.uid);
  };
  self.goToSourceLine = function (number) {
    const line = view.state.doc.line(number);
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
    });
    view.focus();
  };
  self.getCurrentCode = function () {
    return view.state.doc.toString();
  };
  self.setCurrentCode = function (code) {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: code },
    });
  };
  self.highlightCode = highlightCode;

  $(window).on({
    resize: function () {
      self.updateEditorSize();
    },
    pagehide: function () {
      persistDocuments();
    },
  });
  if (!window.matchMedia('(pointer: coarse)').matches) view.focus();

  return self;
})(window.PPG || {});
