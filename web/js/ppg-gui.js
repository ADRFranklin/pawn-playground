'use strict';

window.PPG = (function (self) {
  var $app = $('.app');
  var output = $app.find('.main > .output')[0];
  var separator = output.querySelector('.separator');
  var outputBody = output.querySelector('.output-body');
  var outputToggle = output.querySelector('.output-toggle');
  var workspace = output.parentElement;
  var compilerMenu = document.getElementById('compiler-menu');
  var compilerMenuBreakpoint = window.matchMedia('(min-width: 741px)');
  var collapseRevision = 0;
  var desktop = window.matchMedia('(min-width: 768px)');
  var expandedOutputHeight = Number(localStorage.outputHeight) || Math.round(window.innerHeight * 0.24);
  var outputExpanded;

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
    separator.hidden = !expanded;
    updateOutputLayout();
    var label = expanded ? 'Collapse output' : 'Expand output';
    outputToggle.setAttribute('aria-expanded', expanded);
    outputToggle.setAttribute('aria-label', label);
    outputToggle.title = label;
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
  $app.on('outputTabChanged', updateOutputLayout);
  outputToggle.addEventListener('click', function() {
    self.setOutputExpanded(!outputExpanded);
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
  var drawerBackground = $app.children('.app-navbar, .toolbar, .main, .status-bar').toArray();
  var sidebarOpen = false;

  function setSidebarOpen(open, restoreFocus) {
    if (sidebarOpen === open) return;
    sidebarOpen = open;
    $app.toggleClass('sidebar-open', open);
    sidebarToggle.setAttribute('aria-expanded', open);
    drawerBackground.forEach(function(element) { element.inert = open; });
    sidebarClose.hidden = !open;
    if (open) {
      sidebar.setAttribute('role', 'dialog');
      sidebar.setAttribute('aria-modal', 'true');
      sidebarClose.focus();
    } else {
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
      if (restoreFocus && !desktop.matches) sidebarToggle.focus();
    }
  }

  sidebarToggle.addEventListener('click', function() { setSidebarOpen(true); });
  $(sidebarClose).add('#sidebar-overlay').on('click', function() { setSidebarOpen(false, true); });
  sidebar.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      setSidebarOpen(false, true);
    } else if (event.key === 'Tab') {
      var items = sidebar.querySelectorAll('button, a, [tabindex="0"]');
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
    if (sidebarOpen && event.target.closest('.document-list a') && !event.target.closest('.doc-delete-btn')) {
      setSidebarOpen(false);
    }
  }, true);
  $('#new-doc-modal, #delete-doc-modal').on('show.bs.modal', function() {
    setSidebarOpen(false);
  }).on('hidden.bs.modal', function() {
    if (!desktop.matches && document.activeElement === document.body) sidebarToggle.focus();
  });
  desktop.addEventListener('change', function() { setSidebarOpen(false); });

  var drag = null;

  $(window).on('load', function() {
    requestAnimationFrame(function() {
      $('body').addClass('visible');
      self.updateEditorSize();
    });
  });

  function outputLimits() {
    var style = getComputedStyle(output);
    var preferredMinimum = parseFloat(style.getPropertyValue('--output-min'));
    var editorReserve = parseFloat(style.getPropertyValue('--editor-reserve'));
    var available = workspace.clientHeight;
    var overlay = available < preferredMinimum + editorReserve;
    var max = Math.max(0, available - (overlay ? 0 : editorReserve));
    return {min: Math.min(preferredMinimum, max), max: max, overlay: overlay};
  }

  function updateOutputLayout() {
    var limits = outputLimits();
    output.classList.toggle('output-overlay', limits.overlay);
    separator.setAttribute('aria-valuemin', limits.min);
    separator.setAttribute('aria-valuemax', limits.max);
    separator.setAttribute('aria-valuenow', Math.round(output.getBoundingClientRect().height));
  }

  function resizeOutput(height) {
    var limits = outputLimits();
    expandedOutputHeight = Math.round(Math.max(limits.min, Math.min(height, limits.max)));
    output.style.height = expandedOutputHeight + 'px';
    localStorage.outputHeight = expandedOutputHeight;
    updateOutputLayout();
    self.updateEditorSize();
  }

  var outputObserver = new ResizeObserver(updateOutputLayout);
  outputObserver.observe(workspace);
  outputObserver.observe(output);

  separator.addEventListener('keydown', function(event) {
    var height = output.getBoundingClientRect().height;
    switch (event.key) {
      case 'ArrowUp': height += 24; break;
      case 'ArrowDown': height -= 24; break;
      case 'Home': height = outputLimits().min; break;
      case 'End': height = outputLimits().max; break;
      default: return;
    }
    event.preventDefault();
    resizeOutput(height);
  });

  separator.addEventListener('pointerdown', function(event) {
    if (!event.isPrimary || event.button !== 0) return;
    drag = {y: event.clientY, height: output.getBoundingClientRect().height};
    separator.setPointerCapture(event.pointerId);
    separator.classList.add('dragging');
    event.preventDefault();
  });

  separator.addEventListener('pointermove', function(event) {
    if (event.isPrimary && drag) resizeOutput(drag.height + drag.y - event.clientY);
  });

  separator.addEventListener('lostpointercapture', function() {
    drag = null;
    separator.classList.remove('dragging');
  });

  return self;
}(window.PPG || {}));
