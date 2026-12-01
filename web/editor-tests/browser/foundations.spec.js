import { test, expect } from '@playwright/test';
import { build } from 'esbuild';

test.use({ serviceWorkers: 'block' });

test('Pawn editors can be created, updated and destroyed independently', async ({
  page,
}) => {
  const bundle = await build({
    entryPoints: ['web/js/ppg-pawn-editor.js'],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'PawnEditor',
  });
  await page.goto('/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(() => {
    for (const id of ['editable-example', 'readonly-example']) {
      const parent = document.createElement('div');
      parent.id = id;
      document.body.prepend(parent);
    }
    const create = window.PawnEditor.createPawnEditor;
    window.editorChanges = [];
    window.example = create(document.getElementById('editable-example'), {
      source: 'main() {}',
      onSourceChange: (source) => window.editorChanges.push(source),
    });
    window.readonlyExample = create(
      document.getElementById('readonly-example'),
      {
        source: 'new value;',
        readOnly: true,
        showLineNumbers: false,
      },
    );
  });
  const editable = page.locator('#editable-example .cm-content');
  const readOnly = page.locator('#readonly-example .cm-content');
  await expect(editable).toHaveText('main() {}');
  await expect(readOnly).toHaveAttribute('contenteditable', 'false');
  await expect(page.locator('#readonly-example .cm-lineNumbers')).toHaveCount(
    0,
  );
  await page.evaluate(() => {
    const editor = window.example;
    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: 'main() { return 1; }',
      },
    });
  });
  await expect(editable).toHaveText('main() { return 1; }');
  await expect(readOnly).toHaveText('new value;');
  expect(await page.evaluate(() => window.editorChanges)).toEqual([
    'main() { return 1; }',
  ]);
  await page.evaluate(() => window.example.destroy());
  await expect(editable).toHaveCount(0);
  await expect(readOnly).toHaveText('new value;');
  await page.evaluate(() => window.readonlyExample.destroy());
  await expect(readOnly).toHaveCount(0);
});

test('the shared execution client runs real Pawn and reports compiler and runtime failures', async ({
  page,
}) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const { createPawnExecution } = await import('/js/ppg-execution.js');
    const execution = createPawnExecution();
    try {
      const ok = await execution.run(
        '#include <open.mp>\nmain() { print("hello"); }',
      );
      const bad = await execution.run('main() { unknown_function(); }');
      const missing = await execution.compile(
        '#include <missing_xyz>\nmain() {}',
      );
      const unsupported = await execution.run(
        '#include <open.mp>\nmain() { SetGameModeText("test"); }',
      );
      const again = await execution.run(
        '#include <console>\nmain() { printf("again"); }',
      );
      return { ok, bad, missing, unsupported, again };
    } finally {
      execution.dispose();
    }
  });
  expect(results.ok.runtime).toMatchObject({ exitCode: 0, stdout: 'hello\n' });
  expect(results.bad.build.diagnostics[0].message).toContain(
    'unknown_function',
  );
  expect(results.bad.runtime).toBeNull();
  expect(results.missing.diagnostics[0].message).toContain('missing_xyz');
  expect(results.unsupported.runtime.exitCode).toBe(19);
  expect(results.again.runtime).toMatchObject({
    exitCode: 0,
    stdout: 'again\n',
  });
});

test('the runner caps a large output stream even without newlines', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createPawnExecution } = await import('/js/ppg-execution.js');
    const execution = createPawnExecution();
    try {
      const { runtime } = await execution.run(
        '#include <console>\nmain() { for (new i = 0; i < 50000; i++) printf("1234567890"); }',
      );
      return {
        exitCode: runtime.exitCode,
        length: runtime.stdout.length,
        truncated: runtime.truncated,
      };
    } finally {
      execution.dispose();
    }
  });
  expect(result).toEqual({ exitCode: 0, length: 256 * 1024, truncated: true });
});

test('Stop interrupts a real program and restores the full Playground controls', async ({
  page,
}) => {
  await page.goto('/');
  const editor = page.locator('.cm-content');
  await editor.fill('main() { while (true) {} }');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.locator('#compile-status')).toHaveText('Running…');
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  await stop.click();
  await expect(page.locator('#compile-status')).toHaveText('Stopped');
  await expect(stop).toBeHidden();
  await expect(editor).toHaveText('main() { while (true) {} }');
  await editor.fill('#include <console>\nmain() { print("recovered"); }');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.locator('.program-output')).toContainText('recovered');
});

test('WASM initialization failure settles and the next compile can reload assets', async ({
  page,
}) => {
  const compilerAsset = '**/wasm/pawncc.wasm';
  await page.route(compilerAsset, (route) => route.abort());
  await page.goto('/');
  await page.evaluate(async () => {
    const { createPawnExecution } = await import('/js/ppg-execution.js');
    window.exampleExecution = createPawnExecution();
  });
  const error = await page.evaluate(async () => {
    try {
      await window.exampleExecution.compile('main() {}');
    } catch (error) {
      return error.kind;
    }
  });
  expect(error).toBe('worker');

  await page.unroute(compilerAsset);
  const recovered = await page.evaluate(async () => {
    try {
      return (await window.exampleExecution.compile('main() {}')).exitCode;
    } finally {
      window.exampleExecution.dispose();
    }
  });
  expect(recovered).toBe(0);
});

test('a real infinite loop times out and the next run succeeds', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createPawnExecution } = await import('/js/ppg-execution.js');
    const execution = createPawnExecution({ runTimeout: 1200 });
    try {
      await execution.run('main() {}');
      let timeout;
      try {
        await execution.run('main() { while (true) {} }');
      } catch (error) {
        timeout = error.kind;
      }
      const next = await execution.run('main() {}');
      return { timeout, next: next.runtime.exitCode };
    } finally {
      execution.dispose();
    }
  });
  expect(result).toEqual({ timeout: 'timeout', next: 0 });
});

test('large valid sources compile and oversized assembly is stopped before it is returned', async ({
  page,
}) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const { createPawnExecution } = await import('/js/ppg-execution.js');
    const execution = createPawnExecution();
    function source(lines) {
      return (
        '#include <open.mp>\nmain() {\n  new value;\n' +
        '  value += getarg(0);\n'.repeat(lines) +
        '  printf("%d", value);\n}'
      );
    }
    try {
      const normal = await execution.compile(source(4000), 2);
      const capped = await execution.compile(source(7000), 2);
      const next = await execution.compile('main() {}');
      return { size: normal.asm.length, capped, next: next.exitCode };
    } finally {
      execution.dispose();
    }
  });
  expect(results.size).toBeGreaterThan(500 * 1024);
  expect(results.capped).toMatchObject({
    exitCode: 1,
    artifactLimit: true,
    asm: '',
  });
  expect(results.next).toBe(0);
});

test('Stop is reachable inside the fullscreen results dialog', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 180 });
  await page.goto('/');
  await page.locator('.cm-content').fill('main() { while (true) {} }');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.locator('#compile-status')).toHaveText('Running…');
  await page.getByRole('button', { name: 'Expand output' }).click();
  const results = page.getByRole('dialog', { name: 'Results' });
  await expect(results).toBeVisible();
  await results.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(
    results.getByRole('button', { name: 'Back to editor' }),
  ).toBeFocused();
  await expect(page.locator('#compile-status')).toHaveText('Stopped');
});

test('the runner can grow beyond its initial memory for a large Pawn stack', async ({
  page,
}) => {
  await page.goto('/');
  const runtime = await page.evaluate(async () => {
    const { createPawnExecution } = await import('/js/ppg-execution.js');
    const execution = createPawnExecution();
    try {
      const result = await execution.run(
        '#include <console>\n#pragma dynamic 12000000\n' +
          'main() { new data[9000000]; data[8999999] = 7; printf("%d", data[8999999]); }',
      );
      return result.runtime;
    } finally {
      execution.dispose();
    }
  });
  expect(runtime).toMatchObject({ exitCode: 0, stdout: '7\n' });
});

test('a late build never marks the revised source with its diagnostics', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const BrowserWorker = window.Worker;
    window.Worker = function (url, options) {
      if (url !== '/js/pawn-compiler-worker.js')
        return new BrowserWorker(url, options);
      return {
        terminate() {},
        postMessage({ id }) {
          window.finishBuild = () =>
            this.onmessage({
              data: {
                id,
                exitCode: 1,
                stdout: '',
                stderr:
                  '/input.p(1) : error 017: undefined symbol "old_code"\n',
              },
            });
        },
      };
    };
  });
  await page.goto('/');
  const editor = page.locator('.cm-content');
  await editor.fill('main() { old_code(); }');
  await page.getByRole('button', { name: 'Compile', exact: true }).click();
  await editor.fill('main() {}');
  await page.evaluate(() => window.finishBuild());

  await expect(
    page.getByRole('button', { name: /demo:1.*old_code/ }),
  ).toBeDisabled();
  await expect(page.locator('#panel-build .result-note')).toHaveText(
    'Source changed. Run or Compile to refresh diagnostics.',
  );
  await expect(page.locator('.cm-lintRange-error')).toHaveCount(0);
});
