import { decodePayload } from './ppg-payload.js';
import { receivePlaygroundSource } from './ppg-handoff.js';

const report = (message) => {
  const status = document.getElementById('document-sync-status');
  status.textContent = message;
  status.classList.add('visible');
};
const preview = (value) =>
  window.PPG.openSharedPreview(
    value.code,
    value.filename || 'Imported snippet',
  );

function handleImport(landing = false) {
  const fragment = location.hash.slice(1);
  const pathname = landing ? '/' : location.pathname;
  const handoff = fragment.startsWith('handoff=');
  if (!fragment.startsWith('import=') && !handoff) {
    if (landing)
      history.replaceState(
        history.state,
        '',
        pathname + location.search + location.hash,
      );
    return;
  }

  history.replaceState(history.state, '', pathname + location.search);
  if (pathname === '/s' || pathname.startsWith('/s/')) {
    report('This shared link takes precedence over the import.');
  } else if (handoff) {
    if (landing)
      receivePlaygroundSource(window, fragment.slice(8), preview, report);
    else report('Open a new Playground window to transfer this source.');
  } else {
    try {
      preview(decodePayload(fragment.slice(7), true));
    } catch (error) {
      report(error.message);
    }
  }
}

handleImport(location.pathname === '/open');
window.addEventListener('hashchange', () => handleImport());
