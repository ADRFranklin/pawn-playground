'use strict';

window.PPG = (function (self) {
  var $app = $('.app');
  var navbar = $app.children('.app-navbar')[0];
  var toolbar = $app.children('.toolbar')[0];
  var services = navbar.querySelector('nav');
  var toolbarRight = toolbar.querySelector('.toolbar-right');
  var combinedTopbar = window.matchMedia('(min-width: 940px)');
  var compilerMenuBreakpoint = window.matchMedia('(min-width: 821px)');

  function placeToolbar() {
    var active = document.activeElement;
    var focused = navbar.contains(active) || toolbar.contains(active) ? active : null;
    var servicesHost = combinedTopbar.matches ? toolbarRight : navbar;
    if (services.parentElement !== servicesHost) servicesHost.append(services);
    if (combinedTopbar.matches) {
      if (toolbar.parentElement !== navbar) navbar.append(toolbar);
    } else if (navbar.nextElementSibling !== toolbar) {
      navbar.after(toolbar);
    }
    $app.toggleClass('combined-topbar', combinedTopbar.matches);
    if (focused && document.activeElement !== focused) focused.focus({preventScroll: true});
    self.updateEditorSize?.();
  }

  placeToolbar();
  combinedTopbar.addEventListener('change', placeToolbar);

  var shortcuts = document.getElementById('keyboard-shortcuts');
  document.getElementById('shortcuts-toggle').addEventListener('shown.bs.dropdown', function() {
    shortcuts.focus({preventScroll: true});
  });
  window.addEventListener('keydown', function(event) {
    if (event.target !== shortcuts || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    event.preventDefault();
    event.stopPropagation();
    shortcuts.scrollTop += event.key === 'ArrowDown' ? 32 : -32;
  }, true);

  var output = $app.find('.main > .output')[0];
  var separator = output.querySelector('.separator');
  var outputBody = output.querySelector('.output-body');
  var outputToggle = output.querySelector('.output-toggle');
  var dockToggle = output.querySelector('.output-dock');
  var dockIcon = dockToggle.querySelector('.bi');
  var wide = window.matchMedia('(min-width: 1100px)');
  var dockRight = localStorage.outputDock === 'right';
  var expandedOutputWidth = Number(localStorage.outputWidth);
  var workspace = output.parentElement;
  var compilerMenu = document.getElementById('compiler-menu');
  var collapseRevision = 0;
  var desktop = window.matchMedia('(min-width: 768px)');
  var expandedOutputHeight = Number(localStorage.outputHeight) || Math.round(window.innerHeight * 0.24);
  var outputExpanded;
  var fullResults = false;
  var fullResultsBackground = [
    navbar, toolbar, ...$app.children('.sidebar, .status-bar').toArray(),
    workspace.querySelector('.source-pane')
  ];

  output.style.height = expandedOutputHeight + 'px';
  self.setOutputExpanded = function(expanded) {
    if (expanded === outputExpanded) return;
    if (!expanded && outputExpanded) {
      collapseRevision++;
      $app.trigger('outputCollapsing');
    }
    outputExpanded = expanded;
    output.classList.toggle('output-collapsed', !expanded);
    outputBody.hidden = !expanded;
    outputToggle.setAttribute('aria-expanded', expanded);
    updateOutputLayout();
    if (expanded) $app.trigger('outputExpanded');
    self.updateEditorSize?.();
  };
  self.getOutputCollapseRevision = function() { return collapseRevision; };
  self.showOutputResult = function(revision) {
    updateOutputLayout();
    if (revision === collapseRevision && !output.classList.contains('output-overlay')) {
      self.setOutputExpanded(true);
    }
  };
  self.setOutputExpanded(false);
  $app.on('resultToolsChanged', updateOutputLayout);
  outputToggle.addEventListener('click', function() {
    self.setOutputExpanded(!outputExpanded);
  });
  output.addEventListener('keydown', function(event) {
    if (!fullResults || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      self.setOutputExpanded(false);
      outputToggle.focus();
    } else if (event.key === 'Tab') {
      var controls = Array.from(output.querySelectorAll('button, input, summary, [tabindex="0"]'))
        .filter(control => control.tabIndex >= 0 && !control.disabled && control.getClientRects().length);
      var first = controls[0];
      var last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  compilerMenuBreakpoint.addEventListener('change', function(event) {
    if (!event.matches) return;
    var focusInMenu = compilerMenu.parentElement.contains(document.activeElement);
    bootstrap.Dropdown.getInstance(compilerMenu)?.hide();
    if (focusInMenu) document.getElementById('compile-lst').focus();
  });

  var sidebar = document.getElementById('documents-sidebar');
  var sidebarToggle = document.getElementById('sidebar-toggle');
  var sidebarClose = sidebar.querySelector('.sidebar-close');
  var documentToggle = document.getElementById('active-document-toggle');
  var sidebarTrigger = sidebarToggle;
  var drawerBackground = [navbar, toolbar, ...$app.children('.main, .status-bar').toArray()];
  var sidebarOpen = false;
  var desktopSidebarVisible = localStorage.ppgDocumentsVisible !== 'false';

  function updateSidebarLayout() {
    var shown = desktop.matches ? desktopSidebarVisible : sidebarOpen;
    $app.toggleClass('documents-hidden', desktop.matches && !shown);
    sidebar.hidden = desktop.matches && !shown;
    sidebarToggle.setAttribute('aria-expanded', shown);
    sidebarToggle.title = shown ? 'Hide documents' : 'Show documents';
    documentToggle.setAttribute('aria-expanded', sidebarOpen);
    self.updateEditorSize?.();
  }

  function setSidebarOpen(open, restoreFocus) {
    if (sidebarOpen === open) return;
    sidebarOpen = open;
    $app.toggleClass('sidebar-open', open);
    updateSidebarLayout();
    drawerBackground.forEach(function(element) { element.inert = open; });
    sidebarClose.hidden = !open;
    if (open) {
      sidebar.setAttribute('role', 'dialog');
      sidebar.setAttribute('aria-modal', 'true');
      sidebarClose.focus();
    } else {
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
      if (restoreFocus && !desktop.matches) sidebarTrigger.focus();
      updateOutputLayout();
    }
  }

  $(sidebarToggle).add(documentToggle).on('click', function() {
    sidebarTrigger = this;
    if (desktop.matches) {
      desktopSidebarVisible = !desktopSidebarVisible;
      localStorage.ppgDocumentsVisible = String(desktopSidebarVisible);
      updateSidebarLayout();
    } else {
      setSidebarOpen(true);
    }
  });
  $(sidebarClose).add('#sidebar-overlay').on('click', function() { setSidebarOpen(false, true); });
  sidebar.addEventListener('keydown', function(event) {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      setSidebarOpen(false, true);
    } else if (event.key === 'Tab') {
      var items = Array.from(sidebar.querySelectorAll('button, a, [tabindex="0"]'))
        .filter(item => !item.closest('[hidden]'));
      var last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === sidebarClose) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        sidebarClose.focus();
      }
    }
  });
  sidebar.addEventListener('click', function(event) {
    if (sidebarOpen && event.target.closest('.document-list a')) {
      setSidebarOpen(false);
    }
  }, true);
  $('#new-doc-modal, #delete-doc-modal').on('show.bs.modal', function() {
    setSidebarOpen(false);
  }).on('hidden.bs.modal', function() {
    if (!desktop.matches && document.activeElement === document.body) sidebarTrigger.focus();
  });
  desktop.addEventListener('change', function() {
    var sidebarHadFocus = sidebar.contains(document.activeElement);
    setSidebarOpen(false);
    updateSidebarLayout();
    if (sidebarHadFocus && (!desktop.matches || !desktopSidebarVisible)) sidebarToggle.focus();
  });
  updateSidebarLayout();

  var drag = null;

  $(window).on('load', function() {
    requestAnimationFrame(function() {
      $('body').addClass('visible');
      self.updateEditorSize();
    });
  });

  function isSideDocked() {
    return wide.matches && dockRight;
  }

  dockToggle.addEventListener('click', function() {
    dockRight = !dockRight;
    localStorage.outputDock = dockRight ? 'right' : 'bottom';
    self.setOutputExpanded(true);
    updateOutputLayout();
    self.updateEditorSize();
  });

  wide.addEventListener('change', function() {
    updateOutputLayout();
    self.updateEditorSize();
  });

  function outputLimits() {
    if (isSideDocked()) {
      return {min: 380, max: Math.max(380, workspace.clientWidth - 370), overlay: false};
    }
    var style = getComputedStyle(output);
    var preferredMinimum = parseFloat(style.getPropertyValue('--output-min')) +
      (parseFloat(style.getPropertyValue('--result-tools-height')) || 0);
    var editorReserve = parseFloat(style.getPropertyValue('--editor-reserve'));
    var available = workspace.clientHeight;
    var overlay = available < preferredMinimum + editorReserve;
    var max = Math.max(0, available - (overlay ? 0 : editorReserve));
    var full = overlay && available < preferredMinimum - 36;
    return {min: Math.min(preferredMinimum, max), max: max, overlay: overlay, full: full};
  }

  function updateOutputLayout() {
    var limits = outputLimits();
    var side = isSideDocked();
    if (!wide.matches && document.activeElement === dockToggle) outputToggle.focus({preventScroll: true});
    dockToggle.hidden = !wide.matches;
    workspace.classList.toggle('output-docked-right', side);
    output.classList.toggle('output-overlay', limits.overlay);
    updateFullResults(outputExpanded && !!limits.full && !$app.hasClass('sidebar-open'));
    separator.hidden = !outputExpanded || fullResults;
    var toggleLabel = fullResults ? 'Back to editor' : outputExpanded ? 'Collapse output' : 'Expand output';
    outputToggle.setAttribute('aria-label', toggleLabel);
    outputToggle.title = toggleLabel;
    if (side && outputExpanded) {
      var width = expandedOutputWidth || Math.round(workspace.clientWidth * 0.42);
      output.style.width = Math.max(limits.min, Math.min(width, limits.max)) + 'px';
    } else {
      output.style.removeProperty('width');
    }
    separator.setAttribute('aria-orientation', side ? 'vertical' : 'horizontal');
    var label = side ? 'Dock output below' : 'Dock output right';
    dockToggle.setAttribute('aria-label', label);
    dockToggle.title = label;
    dockIcon.classList.toggle('bi-arrow-bar-down', side);
    dockIcon.classList.toggle('bi-arrow-bar-right', !side);
    separator.setAttribute('aria-valuemin', limits.min);
    separator.setAttribute('aria-valuemax', limits.max);
    separator.setAttribute('aria-valuenow', Math.round(outputSize()));
  }

  function updateFullResults(active) {
    if (active === fullResults) return;
    fullResults = active;
    output.classList.toggle('output-fullscreen', active);
    fullResultsBackground.forEach(function(element) { element.inert = active; });
    if (active) {
      output.setAttribute('role', 'dialog');
      output.setAttribute('aria-label', 'Results');
      output.setAttribute('aria-modal', 'true');
      if (!output.contains(document.activeElement)) outputToggle.focus();
    } else {
      output.removeAttribute('role');
      output.removeAttribute('aria-label');
      output.removeAttribute('aria-modal');
    }
  }

  function outputSize() {
    var bounds = output.getBoundingClientRect();
    return isSideDocked() ? bounds.width : bounds.height;
  }

  function resizeOutput(size) {
    var limits = outputLimits();
    size = Math.round(Math.max(limits.min, Math.min(size, limits.max)));
    if (isSideDocked()) {
      expandedOutputWidth = size;
      localStorage.outputWidth = size;
    } else {
      expandedOutputHeight = size;
      output.style.height = size + 'px';
      localStorage.outputHeight = size;
    }
    updateOutputLayout();
    self.updateEditorSize();
  }

  var outputObserver = new ResizeObserver(updateOutputLayout);
  outputObserver.observe(workspace);
  outputObserver.observe(output);

  separator.addEventListener('keydown', function(event) {
    var side = isSideDocked();
    var increase = side ? 'ArrowLeft' : 'ArrowUp';
    var decrease = side ? 'ArrowRight' : 'ArrowDown';
    var size = outputSize();
    switch (event.key) {
      case increase: size += 24; break;
      case decrease: size -= 24; break;
      case 'Home': size = outputLimits().min; break;
      case 'End': size = outputLimits().max; break;
      default: return;
    }
    event.preventDefault();
    resizeOutput(size);
  });

  separator.addEventListener('pointerdown', function(event) {
    if (!event.isPrimary || event.button !== 0) return;
    drag = {start: isSideDocked() ? event.clientX : event.clientY, size: outputSize()};
    separator.setPointerCapture(event.pointerId);
    separator.classList.add('dragging');
    event.preventDefault();
  });

  separator.addEventListener('pointermove', function(event) {
    if (!event.isPrimary || !drag) return;
    var position = isSideDocked() ? event.clientX : event.clientY;
    resizeOutput(drag.size + drag.start - position);
  });

  separator.addEventListener('lostpointercapture', function() {
    drag = null;
    separator.classList.remove('dragging');
  });

  return self;
}(window.PPG || {}));
