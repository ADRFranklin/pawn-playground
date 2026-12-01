'use strict';

importScripts('./pawn-worker-output.js', '../wasm/pawnrun.js');

const stdout = self.createWorkerOutput();
const stderr = self.createWorkerOutput();
const runnerReady = PawnRunner({
  locateFile: (path) => new URL('../wasm/' + path, self.location.href).href,
  stdout: stdout.write,
  stderr: stderr.write,
}).catch((error) => {
  self.postMessage({
    workerFailure: 'Could not initialise the runner: ' + error,
  });
});

self.onmessage = async ({ data: { id, amxBytes } }) => {
  const module = await runnerReady;
  if (!module) return;
  stdout.reset();
  stderr.reset();

  if (!amxBytes?.byteLength) {
    self.postMessage({
      id,
      exitCode: 1,
      stdout: '',
      stderr: 'No AMX bytecode to execute.\n',
    });
    return;
  }

  try {
    const size = amxBytes.byteLength;
    const pointer = module._malloc(size);
    if (!pointer)
      throw new Error('Could not allocate memory for AMX bytecode.');
    let exitCode;
    try {
      module.HEAPU8.set(amxBytes, pointer);
      exitCode = module.ccall(
        'wasm_execute',
        'number',
        ['number', 'number'],
        [pointer, size],
      );
    } finally {
      module._free(pointer);
    }
    self.postMessage({
      id,
      exitCode,
      stdout: stdout.text(),
      stderr: stderr.text(),
      truncated: stdout.truncated || stderr.truncated,
    });
  } catch (error) {
    self.postMessage({ workerFailure: 'Runner worker failed: ' + error });
  }
};
