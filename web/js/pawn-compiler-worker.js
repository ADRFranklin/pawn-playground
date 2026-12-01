'use strict';

importScripts('./pawn-worker-output.js', '../wasm/pawncc.js');

const stdout = self.createWorkerOutput();
const stderr = self.createWorkerOutput();
const artifactLimits = new Map([
  ['/output.lst', 1024 * 1024],
  ['/output.asm', 1024 * 1024],
  ['/output.amx', 8 * 1024 * 1024],
]);
const encoder = new TextEncoder();
const maxSourceBytes = 2 * 1024 * 1024;
const artifactLimit = new Error('Compiler artifact limit reached.');

const compilerReady = PawnCompiler({
  locateFile: (path) => new URL('../wasm/' + path, self.location.href).href,
  stdout: stdout.write,
  stderr: stderr.write,
})
  .then((module) => {
    const write = module.FS.write;
    module.FS.write = function (
      stream,
      buffer,
      offset,
      length,
      position,
      ...rest
    ) {
      const limit = artifactLimits.get(stream.path);
      if (limit && (position ?? stream.position) + length > limit)
        throw artifactLimit;
      return write.call(
        this,
        stream,
        buffer,
        offset,
        length,
        position,
        ...rest,
      );
    };
    return module;
  })
  .catch((error) => {
    self.postMessage({
      workerFailure: 'Could not initialise the compiler: ' + error,
    });
  });

function readArtifact(fs, name, encoding) {
  const path = '/output.' + name;
  if (!fs.analyzePath(path).exists) return encoding === 'utf8' ? '' : null;
  if (fs.stat(path).size > artifactLimits.get(path)) throw artifactLimit;
  return fs.readFile(path, { encoding });
}

self.onmessage = async ({ data: { id, source, mode } }) => {
  const module = await compilerReady;
  if (!module) return;
  stdout.reset();
  stderr.reset();

  const bytes = source.length <= maxSourceBytes ? encoder.encode(source) : null;
  if (!bytes || bytes.length > maxSourceBytes) {
    self.postMessage({
      id,
      exitCode: 1,
      stdout: '',
      stderr: 'Pawn source exceeds the 2 MiB compiler input limit.',
      lst: '',
      asm: '',
      amxBytes: null,
      sourceLimit: true,
    });
    return;
  }

  try {
    // ccall places string arguments on the WASM stack. Use the heap for source files.
    const pointer = module._malloc(bytes.length + 1);
    if (!pointer) throw new Error('Could not allocate memory for Pawn source.');
    let exitCode;
    try {
      module.HEAPU8.set(bytes, pointer);
      module.HEAPU8[pointer + bytes.length] = 0;
      exitCode = module.ccall(
        'wasm_compile',
        'number',
        ['number', 'number', 'number'],
        [pointer, bytes.length, mode || 0],
      );
    } finally {
      module._free(pointer);
    }
    const lst = readArtifact(module.FS, 'lst', 'utf8');
    const asm = readArtifact(module.FS, 'asm', 'utf8');
    const amxBytes =
      exitCode === 0 ? readArtifact(module.FS, 'amx', 'binary') : null;
    self.postMessage(
      {
        id,
        exitCode,
        stdout: stdout.text(),
        stderr: stderr.text(),
        lst,
        asm,
        amxBytes,
        truncated: stdout.truncated || stderr.truncated,
      },
      amxBytes ? [amxBytes.buffer] : [],
    );
  } catch (error) {
    if (error === artifactLimit) {
      self.postMessage({
        id,
        exitCode: 1,
        stdout: stdout.text(),
        stderr:
          stderr.text() +
          '\nGenerated compiler output exceeds the artifact limit.\n',
        lst: '',
        asm: '',
        amxBytes: null,
        artifactLimit: true,
        truncated: stdout.truncated || stderr.truncated,
      });
    } else {
      self.postMessage({ workerFailure: 'Compiler worker failed: ' + error });
    }
  }
};
