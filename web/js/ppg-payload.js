import { embedOptions } from './ppg-embed-config.js';

export const protocolNamespace = 'pawn-playground';
export const protocolVersion = 1;
export const urlBudget = 2048;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const fields = new Set([
  'code',
  'filename',
  'editable',
  'lineNumbers',
  'actions',
  'theme',
  'showOutput',
]);

export function payloadOptions(value, documentOnly = false) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !fields.has(key))
  ) {
    throw new TypeError('Invalid Pawn Playground payload.');
  }
  const options = embedOptions(value);
  return documentOnly
    ? { code: options.code, filename: options.filename }
    : options;
}

export function encodePayload(value, documentOnly = false) {
  payloadOptions(value, documentOnly);
  const bytes = encoder.encode(
    JSON.stringify(
      documentOnly ? { code: value.code, filename: value.filename } : value,
    ),
  );
  if (bytes.length > urlBudget)
    throw new RangeError('Pawn source is too large for a link.');
  const encoded = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  if (encoded.length + 3 > urlBudget)
    throw new RangeError('Pawn source is too large for a link.');
  return 'v1:' + encoded;
}

export function decodePayload(fragment, documentOnly = false) {
  if (fragment.length > urlBudget)
    throw new RangeError('Pawn source link is too large.');
  const match = /^v(\d+):([A-Za-z0-9_-]+)$/.exec(fragment);
  if (!match) throw new TypeError('Invalid Pawn source link.');
  if (match[1] !== String(protocolVersion))
    throw new TypeError('Unsupported Pawn source link version.');
  let value;
  try {
    const binary = atob(match[2].replace(/-/g, '+').replace(/_/g, '/'));
    const canonical = btoa(binary)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    if (canonical !== match[2]) throw new TypeError('Noncanonical payload');
    value = JSON.parse(
      decoder.decode(Uint8Array.from(binary, (byte) => byte.charCodeAt(0))),
    );
  } catch {
    throw new TypeError('Could not decode the Pawn source link.');
  }
  return payloadOptions(value, documentOnly);
}
