import {
  encodePayload,
  payloadOptions,
  protocolNamespace,
  protocolVersion,
  urlBudget,
} from './ppg-payload.js';
import {
  canonicalPlaygroundOrigin,
  fragmentImportURL,
  openFragment,
} from './ppg-handoff.js';

const moduleURL = new URL(import.meta.url);
const origin =
  moduleURL.protocol === 'http:' &&
  ['127.0.0.1', '[::1]', 'localhost'].includes(moduleURL.hostname)
    ? moduleURL.origin
    : canonicalPlaygroundOrigin;
const frames = new WeakMap();
const marker = 'data-pawn-playground';
const setupTimeout = 20000;
const updateTimeout = 10000;

function findContainer(target) {
  const element =
    typeof target === 'string'
      ? globalThis.document?.querySelector(target)
      : target;
  if (
    !element?.ownerDocument?.defaultView ||
    !(element instanceof element.ownerDocument.defaultView.HTMLElement) ||
    !element.isConnected
  ) {
    throw new TypeError(
      'Use a connected HTML element or a selector that matches one.',
    );
  }
  return element;
}

export function embed(target, input) {
  const container = findContainer(target);
  if (
    frames.has(container) ||
    container.querySelector(':scope > iframe[' + marker + ']')
  ) {
    throw new Error(
      'This container already has a Pawn Playground. Dispose it before creating another.',
    );
  }
  const {
    title,
    height = 320,
    clipboard = false,
    onExecution,
    ...payload
  } = input ?? {};
  const options = payloadOptions(payload);
  if (!Number.isInteger(height) || height < 160 || height > 1200) {
    throw new RangeError(
      'Playground height must be an integer from 160 to 1200 pixels.',
    );
  }
  if (
    title !== undefined &&
    (typeof title !== 'string' || !title.trim() || title.length > 160)
  ) {
    throw new TypeError('Iframe title must be 1 to 160 characters.');
  }
  if (
    typeof clipboard !== 'boolean' ||
    (onExecution !== undefined && typeof onExecution !== 'function')
  ) {
    throw new TypeError('Invalid clipboard option or execution callback.');
  }

  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const frame = doc.createElement('iframe');
  frame.title =
    title ??
    (options.filename
      ? 'Pawn Playground – ' + options.filename
      : 'Pawn Playground');
  frame.width = '100%';
  frame.height = String(height);
  frame.style.display = 'block';
  frame.style.width = '100%';
  frame.style.border = '0';
  frame.setAttribute(marker, '');
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox',
  );
  if (clipboard) frame.allow = 'clipboard-write';
  frame.src = origin + '/embed';

  const pending = new Map();
  let instance;
  let closed;
  let nextRequest = 0;
  let initialised = false;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  ready.catch(() => {});

  function post(message) {
    frame.contentWindow?.postMessage(
      { protocol: protocolNamespace, version: protocolVersion, ...message },
      origin,
    );
  }

  function finish(error) {
    if (closed) return;
    closed = error;
    win.clearTimeout(setupTimer);
    win.removeEventListener('message', receive);
    frame.removeEventListener('load', hello);
    for (const request of pending.values()) {
      win.clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
    rejectReady(error);
    frame.remove();
    frames.delete(container);
  }

  function request(type, parameters, expected) {
    return new Promise((resolve, reject) => {
      const requestId = ++nextRequest;
      const timer = win.setTimeout(() => {
        pending.delete(requestId);
        reject(
          new Error('The Pawn Playground did not acknowledge ' + type + '.'),
        );
      }, updateTimeout);
      pending.set(requestId, { resolve, reject, timer, expected });
      try {
        post({ instance, requestId, type, ...parameters });
      } catch (error) {
        win.clearTimeout(timer);
        pending.delete(requestId);
        reject(error);
      }
    });
  }

  function hello() {
    if (!instance) post({ type: 'hello' });
  }

  function receive(event) {
    const { data } = event;
    if (
      event.origin !== origin ||
      event.source !== frame.contentWindow ||
      data?.protocol !== protocolNamespace
    )
      return;

    if (data.type === 'ready' && !instance) {
      if (data.version !== protocolVersion) {
        finish(
          new Error(
            'This Pawn Playground uses an incompatible embed protocol.',
          ),
        );
        return;
      }
      if (
        typeof data.instance !== 'string' ||
        !data.instance.length ||
        data.instance.length > 128
      )
        return;
      instance = data.instance;
      request('init', { options }, 'initialised').then(() => {
        if (closed) return;
        initialised = true;
        win.clearTimeout(setupTimer);
        resolveReady();
      }, finish);
      return;
    }

    if (
      !instance ||
      data.version !== protocolVersion ||
      data.instance !== instance
    )
      return;
    if (Number.isSafeInteger(data.requestId)) {
      const reply = pending.get(data.requestId);
      if (!reply || (data.type !== reply.expected && data.type !== 'error'))
        return;
      pending.delete(data.requestId);
      win.clearTimeout(reply.timer);
      if (data.type === 'error')
        reply.reject(
          new Error(
            typeof data.message === 'string'
              ? data.message.slice(0, 300)
              : 'The Pawn Playground rejected the request.',
          ),
        );
      else reply.resolve();
      return;
    }
    if (
      initialised &&
      onExecution &&
      ['run', 'compile'].includes(data.action)
    ) {
      switch (data.type) {
        case 'execution-started':
          onExecution({ state: 'started', action: data.action });
          break;
        case 'execution-cancelled':
          onExecution({ state: 'cancelled', action: data.action });
          break;
        case 'execution-finished':
          if (['success', 'failed', 'timeout'].includes(data.outcome)) {
            onExecution({
              state: 'finished',
              action: data.action,
              outcome: data.outcome,
            });
          }
          break;
      }
    }
  }

  function update(type, parameters) {
    return ready.then(() => {
      if (closed) throw closed;
      return request(type, parameters, 'updated');
    });
  }

  win.addEventListener('message', receive);
  frame.addEventListener('load', hello);
  frames.set(container, frame);
  const setupTimer = win.setTimeout(
    () =>
      finish(
        new Error(
          'The Pawn Playground did not initialise. Check the iframe and the host framing policy.',
        ),
      ),
    setupTimeout,
  );
  container.append(frame);

  return {
    ready,
    async setSource(code, filename) {
      if (closed) throw closed;
      return update('replace-source', {
        source: payloadOptions({ code, filename }, true),
      });
    },
    async setTheme(theme) {
      if (closed) throw closed;
      if (theme === undefined) throw new TypeError('Invalid editor theme.');
      return update('set-theme', {
        theme: payloadOptions({ code: '', theme }).theme,
      });
    },
    dispose() {
      if (closed) return;
      try {
        if (initialised)
          post({ instance, requestId: ++nextRequest, type: 'dispose' });
      } finally {
        finish(new Error('The Pawn Playground was disposed.'));
      }
    },
  };
}

export function embedURL(options) {
  try {
    const url = origin + '/embed#' + encodePayload(options);
    if (url.length > urlBudget) throw new RangeError();
    return url;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new RangeError(
      'This example is too large for an iframe URL. Use embed() to send the source.',
      { cause: error },
    );
  }
}

export async function open(input) {
  const value = payloadOptions(input, true);
  const url = fragmentImportURL(value, origin);
  if (!url)
    throw new RangeError(
      'This example is too large to open directly. Use Open in Playground inside an embed.',
    );
  openFragment(globalThis.window, url);
}
