'use strict';

(function () {
  // ---- Load shared snippet on /s/{id} URLs --------------------------------

  const pathMatch = location.pathname.match(/^\/s\/([A-Za-z0-9_-]+)$/);
  if (pathMatch) {
    const snippetId = pathMatch[1];
    fetch('/api/share/' + snippetId)
      .then(function (res) {
        if (!res.ok) throw new Error('Snippet not found');
        return res.json();
      })
      .then(function (data) {
        if (typeof data.code === 'string') {
          window.PPG.openSharedPreview(data.code);
        }
      })
      .catch(function (err) {
        showToast(
          !navigator.onLine || err instanceof TypeError
            ? 'Shared links need an internet connection.'
            : 'Could not load this shared link.',
          true,
        );
      });
  }

  // ---- Share button --------------------------------------------------------

  const $shareBtn = $('#share-btn');
  const dialog = document.getElementById('share-link-modal');
  const modal = bootstrap.Modal.getOrCreateInstance(dialog);
  const link = document.getElementById('share-link');
  const openLink = document.getElementById('open-share-link');
  const copyButton = document.getElementById('copy-share-link');
  const copyStatus = document.getElementById('share-link-status');

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link.value);
      copyStatus.textContent = 'Link copied.';
    } catch {
      copyStatus.textContent =
        'Clipboard unavailable. Select and copy the link.';
    }
  }

  copyButton.addEventListener('click', copyLink);
  link.addEventListener('focus', () => link.select());
  dialog.addEventListener('shown.bs.modal', () => link.focus());
  dialog.addEventListener('hidden.bs.modal', () => {
    if ($shareBtn.prop('disabled')) window.PPG.setEditorFocus();
    else $shareBtn.trigger('focus');
  });

  let $toast = null;
  let sharePending = false;
  function updateShareAvailability() {
    const offline = !navigator.onLine;
    $('#network-status').prop('hidden', !offline);
    $shareBtn
      .prop('disabled', sharePending || offline)
      .attr(
        'title',
        offline
          ? 'Sharing needs an internet connection'
          : 'Share code via link',
      )
      .attr('aria-describedby', offline ? 'network-status' : null);
  }
  window.addEventListener('online', updateShareAvailability);
  window.addEventListener('offline', updateShareAvailability);
  updateShareAvailability();

  function showToast(msg, isError) {
    if ($toast) {
      $toast.remove();
    }
    $toast = $(
      '<div class="share-toast' +
        (isError ? ' share-toast-err' : '') +
        '"></div>',
    ).text(msg);
    $('body').append($toast);
    setTimeout(function () {
      if ($toast) $toast.addClass('visible');
    }, 10);
    setTimeout(function () {
      if ($toast) {
        $toast.removeClass('visible');
      }
      setTimeout(function () {
        if ($toast) {
          $toast.remove();
          $toast = null;
        }
      }, 300);
    }, 3000);
  }

  $shareBtn.on('click', function () {
    if (!navigator.onLine) {
      showToast('Sharing needs an internet connection.', true);
      return;
    }
    const code = window.PPG?.getCurrentCode?.() ?? '';
    if (!code.trim()) {
      showToast('Nothing to share — editor is empty.', true);
      return;
    }

    sharePending = true;
    updateShareAvailability();

    fetch('/api/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code }),
    })
      .then(function (res) {
        if (!res.ok)
          return res.text().then(function (t) {
            throw new Error(t);
          });
        return res.json();
      })
      .then(function (data) {
        if (
          typeof data.url !== 'string' ||
          !/^\/s\/[A-Za-z0-9_-]+$/.test(data.url)
        )
          throw new Error('The server did not return a share link.');
        link.value = location.origin + data.url;
        openLink.href = link.value;
        copyStatus.textContent = '';
        modal.show();
        return copyLink();
      })
      .catch(function (err) {
        showToast(
          !navigator.onLine || err instanceof TypeError
            ? 'Sharing needs an internet connection.'
            : 'Share failed: ' + err.message,
          true,
        );
      })
      .finally(function () {
        sharePending = false;
        updateShareAvailability();
      });
  });
})();
