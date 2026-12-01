import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodePayload,
  encodePayload,
  payloadOptions,
  urlBudget,
} from '../js/ppg-payload.js';

const raw = (json) => 'v1:' + Buffer.from(json).toString('base64url');

test('payloads round-trip Unicode, multiline source and special characters', () => {
  const input = {
    code: '// 👋 café\nmain() { print("<&%+#>"); }',
    filename: '例.pwn',
    editable: true,
  };
  const fragment = encodePayload(input);
  assert.match(fragment, /^v1:[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodePayload(fragment), payloadOptions(input));
  assert.deepEqual(decodePayload(fragment, true), {
    code: input.code,
    filename: input.filename,
  });
});

test('malformed payloads and unknown versions are rejected', () => {
  for (const input of [
    'v1:A',
    'v1:@',
    raw('{'),
    'v1:_w',
    raw('{}'),
    raw('{"code":"\\ud800"}'),
    raw('{"code":"","unknown":true}'),
    raw('{"code":"","filename":"bad\\nname"}'),
    raw('{"code":"","editable":"true"}'),
    raw('{"code":"","__proto__":{}}'),
  ]) {
    assert.throws(() => decodePayload(input), TypeError);
  }
  assert.throws(() => decodePayload('v2:e30'), /version/);
  assert.throws(() => decodePayload('v1:' + 'a'.repeat(urlBudget)), RangeError);
  assert.throws(() => encodePayload({ code: 'x'.repeat(3000) }), RangeError);
  assert.throws(() => payloadOptions({ code: 'é'.repeat(32769) }), /64 KiB/);
});
