import test from 'node:test';
import assert from 'node:assert/strict';
import { embed, embedURL, open } from '../js/ppg-sdk.js';
import { decodePayload } from '../js/ppg-payload.js';

test('the SDK is safe to import outside the browser and generates Unicode iframe URLs', () => {
  const url = new URL(
    embedURL({
      code: '// café\nmain() {}',
      filename: '例.pwn',
      actions: 'compile',
    }),
  );
  assert.equal(url.origin, 'https://code.open.mp');
  assert.equal(url.pathname, '/embed');
  const value = decodePayload(url.hash.slice(1));
  assert.equal(value.code, '// café\nmain() {}');
  assert.equal(value.filename, '例.pwn');
  assert.equal(value.actions, 'compile');
  assert.throws(
    () => embed('#missing', { code: '' }),
    /connected HTML element/,
  );
});

test('oversized links point to the managed alternatives and validation remains shared', async () => {
  assert.throws(() => embedURL({ code: 'x'.repeat(4096) }), /Use embed\(\)/);
  assert.throws(
    () => embedURL({ code: '', filename: 'bad\nname' }),
    /Filename/,
  );
  assert.throws(() => embedURL({ code: 'x'.repeat(65537) }), /64 KiB/);
  await assert.rejects(open({ code: 'x'.repeat(4096) }), /inside an embed/);
  await assert.rejects(open({ code: '', filename: 'bad\nname' }), /Filename/);
});
