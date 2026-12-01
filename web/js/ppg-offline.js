'use strict';

(function () {
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then((registration) => {
          function updateReady() {
            // The new worker waits for all existing tabs to close. No editor
            // reloads and no in-memory document changes are interrupted.
            const notice = document.createElement('div');
            notice.className = 'share-toast visible pwa-update-notice';
            notice.setAttribute('role', 'status');
            notice.textContent =
              'An update is ready. Close all Playground windows and reopen to use it.';
            document.body.append(notice);
            setTimeout(() => notice.remove(), 12000);
          }
          if (registration.waiting) updateReady();
          registration.addEventListener('updatefound', () => {
            const worker = registration.installing;
            if (!worker) return;
            worker.addEventListener('statechange', () => {
              if (
                worker.state === 'installed' &&
                navigator.serviceWorker.controller
              )
                updateReady();
            });
          });
        })
        .catch((error) =>
          console.warn('Offline support could not be enabled:', error),
        );
    });
  }
})();
