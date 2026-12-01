export class ExecutionError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'ExecutionError';
    this.kind = kind;
  }
}

export function parseCompilerDiagnostics(text) {
  const diagnostics = [];
  for (const match of text.matchAll(
    /^([^\n]+?)\((\d+)\)\s*:\s*(error|warning|fatal error)\s+\d+:\s*(.+)$/gm,
  )) {
    if (diagnostics.length === 300)
      return { diagnostics, diagnosticsTruncated: true };
    diagnostics.push({
      file: match[1],
      line: Number(match[2]),
      type: match[3],
      message: match[4],
    });
  }
  return { diagnostics, diagnosticsTruncated: false };
}

export function isSourceDiagnostic(item, lineCount) {
  return (
    /^\/?input\.p$/.test(item.file) && item.line > 0 && item.line <= lineCount
  );
}

function workerLane(name, timeout, workerBase) {
  let worker;
  let pending;
  let nextId = 0;

  function settle(error, value) {
    const job = pending;
    pending = undefined;
    if (!job) return;
    clearTimeout(job.timer);
    if (error) job.reject(error);
    else job.resolve(value);
  }

  function stop(error) {
    const current = worker;
    worker = undefined;
    current?.terminate();
    settle(error);
  }

  function start() {
    if (worker) return worker;
    const current = new Worker(workerBase + 'pawn-' + name + '-worker.js');
    worker = current;
    function fail(message) {
      if (worker === current) stop(new ExecutionError('worker', message));
    }
    current.onerror = (event) =>
      fail(event.message || 'The ' + name + ' worker stopped unexpectedly.');
    current.onmessageerror = () =>
      fail('Could not read the ' + name + ' worker response.');
    current.onmessage = ({ data }) => {
      if (worker !== current) return;
      if (data?.workerFailure) {
        fail(data.workerFailure);
      } else if (pending && data?.id === pending.id) {
        settle(null, data);
        if (data.artifactLimit) stop();
      }
    };
    return current;
  }

  function request(message, transfer = []) {
    if (pending)
      return Promise.reject(
        new ExecutionError('busy', 'The ' + name + ' is busy.'),
      );
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        const message =
          name === 'compiler' ? 'Compile timeout.' : 'Execution timeout.';
        stop(new ExecutionError('timeout', message));
      }, timeout);
      pending = { id, timer, resolve, reject };
      try {
        start().postMessage({ ...message, id }, transfer);
      } catch (error) {
        stop(new ExecutionError('worker', error.message));
      }
    });
  }

  return {
    start,
    request,
    cancel(error) {
      if (pending) stop(error);
    },
    stop,
  };
}

export function createPawnExecution({
  compileTimeout = 15000,
  runTimeout = 10000,
  workerBase = '/js/',
} = {}) {
  const compiler = workerLane('compiler', compileTimeout, workerBase);
  const runner = workerLane('runner', runTimeout, workerBase);
  let disposed = false;
  let revision = 0;
  let runningSource = false;

  function checkOpen() {
    if (disposed)
      throw new ExecutionError('disposed', 'Execution has been disposed.');
  }

  async function compile(source, mode = 0) {
    checkOpen();
    const result = await compiler.request({ source, mode });
    return { ...result, ...parseCompilerDiagnostics(result.stderr) };
  }

  async function runCompiled(amxBytes) {
    checkOpen();
    return runner.request({ amxBytes }, [amxBytes.buffer]);
  }

  return {
    compile,
    runCompiled,
    async run(source) {
      checkOpen();
      if (runningSource)
        throw new ExecutionError('busy', 'A program is already running.');
      runningSource = true;
      const started = revision;
      try {
        const build = await compile(source);
        checkOpen();
        if (revision !== started)
          throw new ExecutionError('cancelled', 'Execution stopped.');
        const runtime =
          build.exitCode === 0 && build.amxBytes?.byteLength
            ? await runCompiled(build.amxBytes.slice())
            : null;
        return { build, runtime };
      } finally {
        runningSource = false;
      }
    },
    prewarmCompiler() {
      checkOpen();
      try {
        compiler.start();
      } catch (error) {
        compiler.stop(new ExecutionError('worker', error.message));
      }
    },
    cancel() {
      revision++;
      const error = new ExecutionError('cancelled', 'Execution stopped.');
      compiler.cancel(error);
      runner.cancel(error);
    },
    dispose() {
      disposed = true;
      const error = new ExecutionError(
        'disposed',
        'Execution has been disposed.',
      );
      compiler.stop(error);
      runner.stop(error);
    },
  };
}
