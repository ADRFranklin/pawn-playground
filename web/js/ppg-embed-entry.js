import { mountPawnEmbed } from './ppg-embed.bundle.js';
import { decodePayload } from './ppg-payload.js';
import { waitForEmbedHost } from './ppg-embed-protocol.js';

const root = document.getElementById('pawn-embed');
const editor = root.querySelector('[data-editor]');
const placeholder = editor.querySelector('[data-placeholder]');

function showStatus(message) {
  placeholder.textContent = message;
  if (!placeholder.isConnected) {
    editor.append(placeholder);
    for (const button of root.querySelectorAll('button')) button.hidden = true;
    root.querySelector('[data-results]').hidden = true;
  }
}

if (location.hash) {
  try {
    mountPawnEmbed(root, decodePayload(location.hash.slice(1)));
  } catch (error) {
    showStatus(error.message);
  }
} else if (window.parent !== window) {
  const origins = document
    .querySelector('meta[name="embed-parents"]')
    .content.split(' ');
  waitForEmbedHost(
    window,
    origins,
    (options, events) => mountPawnEmbed(root, options, events),
    showStatus,
  );
} else {
  mountPawnEmbed(root, {
    code: '#include <open.mp>\n\nmain()\n{\n    print("Hello from Pawn!");\n}\n',
    filename: 'hello.pwn',
  });
}
