import test from 'node:test';
import assert from 'node:assert/strict';
import { embedOptions, fitsEmbedSource } from '../js/ppg-embed-config.js';

test('embed options default to a read-only runnable example with collapsed results', () => {
  assert.deepEqual(embedOptions({ code: '' }), {
    code: '',
    filename: '',
    editable: false,
    lineNumbers: true,
    actions: 'run',
    theme: 'auto',
    showOutput: false,
  });
});

test('embed options enforce UTF-8 size and reject malformed configuration', () => {
  const valid = 'π'.repeat(32768);
  assert.equal(fitsEmbedSource(valid), true);
  assert.equal(fitsEmbedSource(valid + 'x'), false);
  assert.throws(() => embedOptions({ code: valid + 'x' }), /64 KiB/);
  for (const option of [
    { filename: 'bad\nname' },
    { filename: 'x'.repeat(129) },
    { theme: 'blue' },
    { actions: ['run'] },
    { editable: 'true' },
    { lineNumbers: 0 },
    { showOutput: null },
  ])
    assert.throws(() => embedOptions({ code: '', ...option }), TypeError);
});
