import { encodePayload, payloadOptions, urlBudget } from './ppg-payload.js';

const protocol = 'pawn-playground-import';
const handoffTimeout = 12000;
export const canonicalPlaygroundOrigin = 'https://code.open.mp';

function playgroundOrigin(location) {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
    ? location.origin
    : canonicalPlaygroundOrigin;
}

function validOpenerOrigin(origin, location) {
  return (
    origin === playgroundOrigin(location) || origin === 'https://pg.open.mp'
  );
}

export function fragmentImportURL(value, origin) {
  try {
    const link = origin + '/open#import=' + encodePayload(value, true);
    return link.length <= urlBudget ? link : null;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return null;
  }
}

export function openFragment(win, link) {
  // Detach the blank tab before navigation and retain popup-block feedback.
  const popup = win.open('about:blank', '_blank');
  if (!popup) throw new Error('The browser blocked the Playground window.');
  popup.opener = null;
  popup.location.replace(link);
}

export async function openInPlayground(win, input, signal) {
  const value = payloadOptions(input, true);
  const origin = playgroundOrigin(win.location);
  const link = fragmentImportURL(value, origin);
  if (link) return openFragment(win, link);

  const token = win.crypto.randomUUID();
  const linkHash =
    '#handoff=v1:' + token + ':' + encodeURIComponent(win.location.origin);
  return new Promise((resolve, reject) => {
    const popup = win.open(origin + '/open' + linkHash, '_blank');
    if (!popup) {
      reject(new Error('The browser blocked the Playground window.'));
      return;
    }
    let port;
    let settled = false;
    function finish(error) {
      if (settled) return;
      settled = true;
      win.clearTimeout(timer);
      win.clearInterval(closed);
      win.removeEventListener('message', ready);
      signal.removeEventListener('abort', aborted);
      port?.close();
      if (error) reject(error);
      else resolve();
    }
    function aborted() {
      finish(new Error('Source transfer cancelled.'));
    }
    function ready(event) {
      if (
        event.source !== popup ||
        event.origin !== origin ||
        event.data?.protocol !== protocol ||
        event.data.token !== token ||
        event.data.type !== 'ready'
      )
        return;
      win.removeEventListener('message', ready);
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = ({ data }) => {
        if (data === 'accepted') finish();
        else finish(new Error('The Playground could not import this source.'));
      };
      try {
        popup.postMessage({ protocol, token, type: 'source', value }, origin, [
          channel.port2,
        ]);
      } catch {
        channel.port2.close();
        finish(new Error('Could not send source to the Playground.'));
      }
    }
    const timer = win.setTimeout(
      () => finish(new Error('Source transfer timed out.')),
      handoffTimeout,
    );
    const closed = win.setInterval(() => {
      if (popup.closed) finish(new Error('The Playground window was closed.'));
    }, 250);
    win.addEventListener('message', ready);
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) aborted();
  });
}

export function receivePlaygroundSource(win, value, apply, report) {
  const opener = win.opener;
  const match =
    /^v1:([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}):(.{1,180})$/.exec(
      value,
    );
  let origin;
  try {
    origin = match && decodeURIComponent(match[2]);
  } catch {
    /* Invalid source origin. */
  }
  if (!opener || !match || !validOpenerOrigin(origin, win.location)) {
    win.opener = null;
    report('Could not start the Playground source transfer.');
    return;
  }
  const token = match[1];
  function disconnect() {
    win.clearTimeout(timer);
    win.removeEventListener('message', receive);
    win.opener = null;
  }
  function receive(event) {
    if (
      event.source !== opener ||
      event.origin !== origin ||
      event.ports.length !== 1 ||
      event.data?.protocol !== protocol ||
      event.data.token !== token ||
      event.data.type !== 'source'
    )
      return;
    disconnect();
    const [port] = event.ports;
    try {
      apply(payloadOptions(event.data.value, true));
      port.postMessage('accepted');
    } catch (error) {
      report(error.message);
      port.postMessage('rejected');
    } finally {
      port.close();
    }
  }
  const timer = win.setTimeout(() => {
    disconnect();
    report('Playground source transfer timed out.');
  }, handoffTimeout);
  win.addEventListener('message', receive);
  opener.postMessage({ protocol, token, type: 'ready' }, origin);
}
