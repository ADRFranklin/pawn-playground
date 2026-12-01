import {
  payloadOptions,
  protocolVersion,
  protocolNamespace as namespace,
} from './ppg-payload.js';

export function waitForEmbedHost(win, allowedOrigins, mount, showStatus) {
  const parent = win.parent;
  const instance = win.crypto.randomUUID();
  let peer;
  let embed;
  let closed = false;
  let lastRequest = 0;

  function send(type, extra = {}, origin = peer) {
    parent.postMessage(
      {
        protocol: namespace,
        version: protocolVersion,
        instance,
        type,
        ...extra,
      },
      origin,
    );
  }

  function finish(dispose) {
    win.clearTimeout(deadline);
    win.removeEventListener('message', receive);
    win.removeEventListener('pagehide', onPageHide);
    if (dispose) embed?.dispose();
    closed = true;
  }

  function onPageHide(event) {
    if (!event.persisted) finish(true);
  }

  function receive(event) {
    const { data, origin, source } = event;
    if (
      closed ||
      source !== parent ||
      !allowedOrigins.includes(origin) ||
      (peer && origin !== peer) ||
      data?.protocol !== namespace
    )
      return;
    if (data.type === 'hello' && data.version === protocolVersion && !peer) {
      send('ready', {}, origin);
      return;
    }
    if (
      data.instance !== instance ||
      !Number.isSafeInteger(data.requestId) ||
      data.requestId < 1
    )
      return;
    const reply = (type, extra) =>
      send(type, { requestId: data.requestId, ...extra }, origin);
    try {
      if (data.version !== protocolVersion)
        throw new Error('Unsupported Playground protocol version.');
      if (data.requestId <= lastRequest)
        throw new Error('This Playground request was already handled.');
      lastRequest = data.requestId;
      if (data.type === 'init') {
        if (embed) throw new Error('This Playground is already initialised.');
        const options = payloadOptions(data.options);
        embed = mount(options, {
          onExecution(state, action, outcome) {
            send('execution-' + state, { action, outcome });
          },
        });
        peer = origin;
        win.clearTimeout(deadline);
        reply('initialised');
        return;
      }
      if (!embed)
        throw new Error('Initialise the Playground before sending updates.');
      switch (data.type) {
        case 'replace-source':
          embed.replaceSource(payloadOptions(data.source, true));
          break;
        case 'set-theme':
          embed.setTheme(data.theme);
          break;
        case 'dispose':
          finish(true);
          showStatus('This Pawn Playground has been closed.');
          break;
        default:
          throw new Error('Unsupported Playground message.');
      }
      reply('updated');
    } catch (error) {
      if (!embed && data.type === 'init') showStatus(error.message);
      reply('error', { message: error.message });
    }
  }

  const deadline = win.setTimeout(() => {
    finish(false);
    showStatus(
      'The host did not supply Pawn source. Reload the frame to try again.',
    );
  }, 15000);
  win.addEventListener('message', receive);
  win.addEventListener('pagehide', onPageHide);
  showStatus('Waiting for the host to supply Pawn source…');
  send('ready', {}, '*');
}
