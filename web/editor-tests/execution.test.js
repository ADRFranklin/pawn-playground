import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPawnExecution,
  parseCompilerDiagnostics,
} from '../js/ppg-execution.js';

function fakeWorkers(t) {
  const workers = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original);
    else delete globalThis.Worker;
  });
  globalThis.Worker = function Worker(url) {
    this.url = url;
    this.messages = [];
    this.postMessage = (message) => this.messages.push(message);
    this.terminate = () => {
      this.terminated = true;
    };
    this.reply = (message, id = this.messages.at(-1).id) =>
      this.onmessage({ data: { id, ...message } });
    workers.push(this);
  };

  return workers;
}

const success = {
  exitCode: 0,
  stderr: '',
  stdout: '',
  amxBytes: new Uint8Array([1]),
};

test('execution instances start lazy, reuse workers and keep their results independent', async (t) => {
  const workers = fakeWorkers(t);
  const first = createPawnExecution();
  const second = createPawnExecution();
  assert.equal(workers.length, 0);
  const firstJob = first.compile('first');
  const secondJob = second.compile('second');
  assert.equal(workers.length, 2);
  assert.equal(workers[0].messages[0].source, 'first');
  workers[1].reply({ ...success, stdout: 'second' });
  workers[0].reply({ ...success, stdout: 'first' });
  assert.equal((await firstJob).stdout, 'first');
  assert.equal((await secondJob).stdout, 'second');

  first.dispose();
  const reuse = second.compile('latest');
  assert.equal(workers.length, 2);
  assert.equal(workers[0].terminated, true);
  workers[1].reply({ ...success, stdout: 'latest' });
  assert.equal((await reuse).stdout, 'latest');
  second.dispose();
});

test('compiler and runner crashes settle active work and allow new workers', async (t) => {
  const workers = fakeWorkers(t);
  const execution = createPawnExecution();
  const init = execution.compile('source');
  workers[0].onmessage({
    data: { workerFailure: 'Could not initialise the compiler' },
  });
  await assert.rejects(init, {
    kind: 'worker',
    message: 'Could not initialise the compiler',
  });
  assert.equal(workers[0].terminated, true);

  const runtime = execution.runCompiled(success.amxBytes.slice());
  workers[1].onerror({ message: 'Runner crashed' });
  await assert.rejects(runtime, { kind: 'worker', message: 'Runner crashed' });
  assert.equal(workers[1].terminated, true);

  const recovery = execution.compile('recovery');
  workers[2].reply(success);
  assert.equal((await recovery).exitCode, 0);
  execution.dispose();
});

test('cancellation discards stale replies and does not start the runner after a stopped build', async (t) => {
  const workers = fakeWorkers(t);
  const execution = createPawnExecution();
  const interrupted = execution.run('first');
  execution.cancel();
  await assert.rejects(interrupted, { kind: 'cancelled' });
  assert.equal(workers[0].terminated, true);

  const recovery = execution.run('second');
  workers[0].reply({ ...success, stdout: 'stale' });
  assert.equal(workers.length, 2);
  workers[1].reply({ ...success, stdout: 'current' });
  await Promise.resolve();
  await Promise.resolve();
  workers[2].reply({ exitCode: 0, stdout: 'run' });
  assert.equal((await recovery).build.stdout, 'current');
  execution.dispose();
});

test('compile and run timeouts terminate workers and permit another job', async (t) => {
  const workers = fakeWorkers(t);
  const execution = createPawnExecution({ compileTimeout: 20, runTimeout: 20 });
  await assert.rejects(execution.compile('slow compile'), { kind: 'timeout' });
  assert.equal(workers[0].terminated, true);
  await assert.rejects(execution.runCompiled(success.amxBytes.slice()), {
    kind: 'timeout',
  });
  assert.equal(workers[1].terminated, true);

  const build = execution.compile('new compile');
  workers[2].reply(success);
  assert.equal((await build).exitCode, 0);
  const run = execution.runCompiled(success.amxBytes.slice());
  workers[3].reply({ exitCode: 0 });
  assert.equal((await run).exitCode, 0);
  execution.dispose();
});

test('Stop and disposal settle pending work on both lanes', async (t) => {
  const workers = fakeWorkers(t);
  const execution = createPawnExecution();
  const run = execution.runCompiled(success.amxBytes.slice());
  execution.cancel();
  await assert.rejects(run, { kind: 'cancelled' });

  const pendingCompiler = execution.compile('build');
  const pendingRuntime = execution.runCompiled(success.amxBytes.slice());
  execution.dispose();
  await Promise.all([
    assert.rejects(pendingCompiler, { kind: 'disposed' }),
    assert.rejects(pendingRuntime, { kind: 'disposed' }),
  ]);
  assert.equal(
    workers.every((worker) => worker.terminated),
    true,
  );
  await assert.rejects(execution.compile('after disposal'), {
    kind: 'disposed',
  });
});

test('compiler diagnostics have a bounded result count', () => {
  const output = '/input.p(2) : error 001: expected token\n'.repeat(301);
  const result = parseCompilerDiagnostics(output);
  assert.equal(result.diagnostics.length, 300);
  assert.equal(result.diagnosticsTruncated, true);
  assert.deepEqual(result.diagnostics[0], {
    file: '/input.p',
    line: 2,
    type: 'error',
    message: 'expected token',
  });
});
