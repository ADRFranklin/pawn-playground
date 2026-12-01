import { createServer } from 'node:http';
import { test, expect } from '@playwright/test';
import { encodePayload } from '../../js/ppg-payload.js';

const code = '#include <console>\nmain() { print("Hello, embed!"); }';
const embedURL = 'http://127.0.0.1:7073/embed';

async function configure(page, options) {
  await page.route('**/js/ppg-embed-entry.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `import {mountPawnEmbed} from './ppg-embed.bundle.js';
      window.embedFixture = mountPawnEmbed(document.getElementById('pawn-embed'), ${JSON.stringify({ code, ...options })});`,
    }),
  );
}

async function parentServer(port) {
  const server = createServer((request, response) => {
    const [route] = request.url.split('?');
    const fragment =
      '#' +
      encodePayload({
        code: '#include <open.mp>\nmain() { print("Hello from Pawn!"); }',
      });
    const src =
      route === '/full'
        ? '/'
        : route.startsWith('/message')
          ? '/embed'
          : '/embed' + fragment;
    const frame = `<iframe title="Pawn example" sandbox="allow-scripts allow-same-origin${route === '/no-popups' ? '' : ' allow-popups allow-popups-to-escape-sandbox'}"
      allow="clipboard-write" src="http://127.0.0.1:7073${src}" width="550" height="300"></iframe>`;
    response.setHeader('Content-Type', 'text/html');
    response.end(
      frame + (['/two', '/message-two'].includes(route) ? frame : ''),
    );
  });
  await new Promise((resolve, reject) =>
    server.on('error', reject).listen(port, '127.0.0.1', resolve),
  );
  return server;
}

test('the dedicated entry point starts read-only and runs with no share traffic or idle workers', async ({
  page,
}) => {
  const requests = [];
  page.on('request', (request) =>
    requests.push(new URL(request.url()).pathname),
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/embed');
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('Hello from Pawn!');
  await expect(editor.locator('.cm-string').last()).toHaveCSS(
    'color',
    'rgb(26, 115, 64)',
  );
  await expect(editor).toHaveAttribute('contenteditable', 'false');
  await expect(editor).not.toBeFocused();
  await expect(page.locator('.cm-lineNumbers')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Compile', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New document' })).toHaveCount(
    0,
  );
  await expect(
    page.locator('#documents-sidebar, #install-app, #share-btn'),
  ).toHaveCount(0);
  await expect(page.locator('[data-results]')).toBeHidden();
  expect(requests.some((path) => path.includes('pawn-compiler-worker'))).toBe(
    false,
  );

  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.locator('[data-output]')).toHaveText('Hello from Pawn!');
  await expect(page.locator('[data-summary]')).toBeVisible();
  await page.locator('summary').click();
  await expect(page.locator('[data-output]')).toBeHidden();
  expect(requests.some((path) => path.startsWith('/api/share'))).toBe(false);
  expect(
    await page.evaluate(() =>
      navigator.serviceWorker.getRegistration().then(Boolean),
    ),
  ).toBe(false);
});

test('editable both-actions examples copy the current source and reset without losing theme control', async ({
  page,
}) => {
  await configure(page, {
    editable: true,
    lineNumbers: false,
    actions: 'both',
    theme: 'dark',
    filename: '<example>.pwn',
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    });
  });
  await page.setViewportSize({ width: 280, height: 260 });
  await page.goto('/embed');
  const editor = page.locator('.cm-content');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(page.locator('.cm-lineNumbers')).toHaveCount(0);
  await expect(page.locator('[data-filename]')).toHaveText('<example>.pwn');
  await expect(
    page.getByRole('button', { name: 'Compile', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Run', exact: true }),
  ).toBeVisible();
  await editor.fill('main() { return 5; }');
  await page.evaluate(() => window.embedFixture.setTheme('light'));
  await expect(page.locator('main')).toHaveAttribute('data-theme', 'light');
  await expect(editor).toHaveText('main() { return 5; }');
  await page.getByRole('button', { name: 'Copy source' }).click();
  expect(await page.evaluate(() => window.copied)).toBe('main() { return 5; }');
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(editor).toContainText('Hello, embed!');
  await expect(page.getByRole('button', { name: 'Reset' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    280,
  );
});

test('auto theme follows the operating system and compile-only never starts a runner', async ({
  page,
}) => {
  await configure(page, { actions: 'compile', showOutput: true });
  await page.emulateMedia({ colorScheme: 'light' });
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto('/embed');
  await expect(page.locator('main')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByText('No results yet.')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('main')).toHaveAttribute('data-theme', 'dark');
  await expect(
    page.getByRole('button', { name: 'Run', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Compile', exact: true }).click();
  await expect(page.locator('[data-summary]')).toHaveText('Compiled');
  expect(requests.some((url) => url.includes('pawn-runner-worker'))).toBe(
    false,
  );
});

test('compiler diagnostics name the source and become historical after editing', async ({
  page,
}) => {
  await configure(page, {
    editable: true,
    filename: 'tutorial.pwn',
    code: 'main() { missing_call(); }',
  });
  await page.goto('/embed');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.locator('[data-summary]')).toHaveText('Compilation failed');
  await expect(page.locator('[data-diagnostics]')).toContainText(
    'tutorial.pwn:1',
  );
  await expect(page.locator('[data-diagnostics]')).toContainText(
    'missing_call',
  );
  await expect(page.locator('.cm-lintRange-error')).toBeVisible();
  await page.locator('.cm-content').fill('main() {}');
  await expect(page.locator('[data-notice]')).toHaveText(
    'Results are from an earlier edit.',
  );
  await expect(page.locator('.cm-lintRange-error')).toHaveCount(0);
});

test('inline warning and error markers render under the embed CSP', async ({
  page,
}) => {
  const violations = [];
  page.on('console', (message) => {
    if (message.text().includes('data:image/svg+xml'))
      violations.push(message.text());
  });
  await configure(page, { editable: true, actions: 'compile', theme: 'light' });
  await page.goto('/embed');
  const editor = page.locator('.cm-content');
  const compile = page.getByRole('button', { name: 'Compile', exact: true });
  for (const [severity, source, theme] of [
    ['warning', 'main() { new unused; }', 'light'],
    ['error', 'main() { missing_call(); }', 'dark'],
  ]) {
    await page.evaluate((next) => window.embedFixture.setTheme(next), theme);
    await editor.press('ControlOrMeta+a');
    await page.keyboard.insertText(source);
    await compile.click();
    const range = page.locator('.cm-lintRange-' + severity).first();
    const marker = page.locator('.cm-lint-marker-' + severity).first();
    await expect(range).toHaveCSS('text-decoration-style', 'wavy');
    await expect(range).toHaveCSS('background-image', 'none');
    await expect(marker).toHaveCSS('content', 'normal');
    expect(
      await marker.evaluate((element) =>
        getComputedStyle(element, '::before').getPropertyValue('width'),
      ),
    ).toBe('8px');
  }
  expect(violations).toEqual([]);
});

test('Stop, timeout and disposal terminate actual workers and recovery preserves source', async ({
  page,
}) => {
  await configure(page, { editable: true, code: 'main() { while (true) {} }' });
  await page.addInitScript(() => {
    window.terminatedWorkers = [];
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url) {
        super(url);
        this.workerURL = url;
      }
      terminate() {
        window.terminatedWorkers.push(this.workerURL);
        super.terminate();
      }
    };
  });
  await page.clock.install();
  await page.goto('/embed');
  const run = page.getByRole('button', { name: 'Run', exact: true });
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  const editor = page.locator('.cm-content');
  const summary = page.locator('[data-summary]');

  await run.click();
  await expect(summary).toHaveText('Running…');
  await editor.press('ControlOrMeta+a');
  await editor.pressSequentially('main() {}');
  await expect(page.locator('[data-notice]')).toHaveText(
    'Results are from an earlier edit.',
  );
  await stop.click();
  await expect(summary).toHaveText('Stopped');
  await expect(editor).toHaveText('main() {}');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(editor).toHaveText('main() { while (true) {} }');

  await run.click();
  await expect(summary).toHaveText('Running…');
  await page.clock.fastForward(10000);
  await expect(summary).toHaveText('Execution timeout.');

  await editor.fill(code);
  await run.click();
  await expect(page.locator('[data-output]')).toHaveText('Hello, embed!');
  await expect(summary).toHaveText('Run complete');

  await editor.fill('main() { while (true) {} }');
  await run.click();
  await expect(summary).toHaveText('Running…');
  await page.evaluate(() => window.embedFixture.dispose());
  await expect(editor).toHaveCount(0);
  const terminated = await page.evaluate(() => window.terminatedWorkers);
  expect(
    terminated.filter((url) => url.includes('pawn-runner-worker')),
  ).toHaveLength(3);
  expect(terminated.some((url) => url.includes('pawn-compiler-worker'))).toBe(
    true,
  );
});

test('runtime failure and truncated output remain visible', async ({
  page,
}) => {
  await configure(page, {
    editable: true,
    code: '#include <open.mp>\nmain() { SetGameModeText("example"); }',
  });
  await page.goto('/embed');
  const run = page.getByRole('button', { name: 'Run', exact: true });
  await run.click();
  await expect(page.locator('[data-summary]')).toHaveText('Runtime error 19');
  await expect(page.locator('[data-output]')).toContainText('Runtime error 19');

  await page
    .locator('.cm-content')
    .fill(
      '#include <console>\nmain() { for (new i = 0; i < 50000; i++) printf("1234567890"); }',
    );
  await run.click();
  await expect(page.locator('[data-notice]')).toHaveText(
    'Runtime output was truncated.',
  );
  expect((await page.locator('[data-output]').textContent()).length).toBe(
    256 * 1024,
  );
  expect(
    await page
      .locator('[data-results]')
      .evaluate((element) => element.scrollHeight > element.clientHeight),
  ).toBe(true);
});

test('only the exact embed document permits approved external framing', async ({
  page,
  request,
}) => {
  const approved = await parentServer(7074);
  const rejected = await parentServer(0);
  try {
    const response = await request.get('/embed');
    const headers = response.headers();
    expect(headers['x-frame-options']).toBeUndefined();
    expect(headers['content-security-policy']).toContain(
      'frame-ancestors https://open.mp https://packages.open.mp https://forum.open.mp http://127.0.0.1:7074',
    );
    expect(headers['content-security-policy']).toMatch(
      /style-src 'self' 'nonce-[^']+'/,
    );
    for (const path of [
      '/',
      '/open',
      '/embed/',
      '/embed.html',
      '/embed-assets/old/wasm/pawncc.wasm',
      '/s/invalid',
    ]) {
      expect((await request.get(path)).headers()['x-frame-options']).toBe(
        'DENY',
      );
    }
    expect((await request.post('/embed')).headers()['x-frame-options']).toBe(
      'DENY',
    );

    await page.goto('http://127.0.0.1:7074/');
    const frame = page.frameLocator('iframe');
    await expect(frame.locator('.cm-content')).toContainText(
      'Hello from Pawn!',
    );
    await frame.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(frame.locator('[data-output]')).toHaveText('Hello from Pawn!');

    for (const url of [
      'http://127.0.0.1:7074/full',
      'http://127.0.0.1:' + rejected.address().port + '/',
    ]) {
      const editorRequests = [];
      const recordEditorRequest = (request) => {
        if (/\/ppg-(embed-entry|editor\.bundle)\.js$/.test(request.url()))
          editorRequests.push(request.url());
      };
      page.on('request', recordEditorRequest);
      try {
        await page.goto(url);
        await expect(page.locator('iframe')).toHaveCount(1);
        expect(editorRequests).toEqual([]);
      } finally {
        page.off('request', recordEditorRequest);
      }
    }
  } finally {
    await Promise.all(
      [approved, rejected].map(
        (server) => new Promise((resolve) => server.close(resolve)),
      ),
    );
  }
});

test('two sandboxed frames retain independent source and never touch saved documents', async ({
  page,
}) => {
  const parent = await parentServer(7074);
  try {
    await configure(page, { editable: true });
    await page.goto('/embed');
    await page.evaluate(() =>
      localStorage.setItem('ppgDocuments', 'existing saved documents'),
    );
    await page.addInitScript(() => {
      if (location.pathname !== '/embed') return;
      for (const method of ['getItem', 'setItem', 'removeItem', 'clear']) {
        Storage.prototype[method] = () => {
          throw new Error('Embed used storage');
        };
      }
    });
    const errors = [];
    const shareRequests = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (request.url().includes('/api/share'))
        shareRequests.push(request.url());
    });
    await page.goto('http://127.0.0.1:7074/two');
    const first = page.frameLocator('iframe').first();
    const second = page.frameLocator('iframe').last();
    await first
      .locator('.cm-content')
      .fill('#include <console>\nmain() { print("First"); }');
    await first.getByRole('button', { name: 'Run', exact: true }).click();
    await second.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(first.locator('[data-output]')).toHaveText('First');
    await expect(second.locator('[data-output]')).toHaveText('Hello, embed!');
    const frame = page
      .frames()
      .find((frame) => frame.url().startsWith(embedURL));
    expect(await frame.evaluate(() => localStorage.ppgDocuments)).toBe(
      'existing saved documents',
    );
    expect(shareRequests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await new Promise((resolve) => parent.close(resolve));
  }
});

test('the installed full-app service worker leaves embed navigation and worker assets on the network', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', resolve, {
          once: true,
        }),
      );
    }
  });

  const response = await page.goto(
    '/embed#' +
      encodePayload({
        code: '#include <console>\nmain() { print("Hello from Pawn!"); }',
      }),
  );
  expect(response.fromServiceWorker()).toBe(false);
  expect(response.headers()['content-security-policy']).toContain(
    'frame-ancestors',
  );
  await expect(page.locator('main#pawn-embed')).toBeVisible();
  const wasm = page.waitForResponse((response) =>
    /\/embed-assets\/[^/]+\/wasm\/pawnrun\.wasm$/.test(response.url()),
  );
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  expect((await wasm).fromServiceWorker()).toBe(false);
  await expect(page.locator('[data-output]')).toHaveText('Hello from Pawn!');

  await context.setOffline(true);
  await expect(page.goto('/embed')).rejects.toThrow();
  const offlineApp = await context.newPage();
  await offlineApp.goto('/');
  await expect(offlineApp.locator('.app-brand')).toContainText(
    'Pawn Playground',
  );
});

test('finished workers are reused briefly and released without losing the example', async ({
  page,
}) => {
  await page.clock.install();
  await page.addInitScript(() => {
    window.workerStarts = 0;
    window.workerStops = 0;
    const Worker = window.Worker;
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        window.workerStarts++;
      }
      terminate() {
        window.workerStops++;
        super.terminate();
      }
    };
  });
  await page.goto('/embed');
  const run = page.getByRole('button', { name: 'Run', exact: true });
  for (let repeat = 0; repeat < 2; repeat++) {
    await run.click();
    await expect(page.locator('[data-summary]')).toHaveText('Run complete');
  }
  expect(await page.evaluate(() => window.workerStarts)).toBe(2);
  await page.clock.fastForward(10000);
  expect(await page.evaluate(() => window.workerStops)).toBe(2);
  await expect(page.locator('.cm-content')).toContainText('Hello from Pawn!');
  await run.click();
  await expect(page.locator('[data-summary]')).toHaveText('Run complete');
  expect(await page.evaluate(() => window.workerStarts)).toBe(4);
});

async function startMessageHost(page) {
  await page.addInitScript(() => {
    if (location.port !== '7074') return;
    window.hostMessages = [];
    addEventListener('message', (event) => {
      if (
        event.origin !== 'http://127.0.0.1:7073' ||
        event.data?.protocol !== 'pawn-playground'
      )
        return;
      const index = [...document.querySelectorAll('iframe')].findIndex(
        (frame) => frame.contentWindow === event.source,
      );
      if (index >= 0) window.hostMessages.push({ ...event.data, index });
    });
    window.sendEmbed = (index, message) => {
      const instance = window.hostMessages.find(
        (entry) => entry.index === index && entry.type === 'ready',
      )?.instance;
      document.querySelectorAll('iframe')[index].contentWindow.postMessage(
        {
          protocol: 'pawn-playground',
          version: 1,
          instance,
          ...message,
        },
        'http://127.0.0.1:7073',
      );
    };
  });
}

async function hostReply(page, requestId, type, index = 0) {
  await expect
    .poll(() =>
      page.evaluate(
        ({ requestId, index }) =>
          window.hostMessages.find(
            (message) =>
              message.requestId === requestId && message.index === index,
          )?.type,
        { requestId, index },
      ),
    )
    .toBe(type);
}

test('real cross-origin messaging validates readiness, updates, replays and execution state', async ({
  page,
}) => {
  const parent = await parentServer(7074);
  try {
    await startMessageHost(page);
    await page.goto('http://127.0.0.1:7074/message');
    const frame = page.frameLocator('iframe');
    await expect(frame.locator('[data-placeholder]')).toContainText('Waiting');
    await expect(frame.locator('.cm-editor')).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.hostMessages.some((message) => message.type === 'ready'),
        ),
      )
      .toBe(true);

    await page.evaluate(() => {
      window.sendEmbed(0, {
        type: 'init',
        requestId: 1,
        version: 999,
        options: { code: 'main() {}' },
      });
      window.sendEmbed(0, {
        type: 'init',
        requestId: 2,
        options: { code: null },
      });
      window.sendEmbed(0, {
        type: 'init',
        requestId: 3,
        options: { code: 'main() {}', editable: true },
      });
    });
    await hostReply(page, 1, 'error');
    await hostReply(page, 2, 'error');
    await hostReply(page, 3, 'initialised');

    const editor = frame.locator('.cm-content');
    await editor.fill('main() { return 4; }');
    await page.evaluate(() => {
      window.sendEmbed(0, {
        type: 'init',
        requestId: 4,
        options: { code: 'stale' },
      });
      window.sendEmbed(0, { type: 'run', requestId: 5 });
      window.sendEmbed(0, { type: 'set-theme', requestId: 6, theme: 'dark' });
    });
    await hostReply(page, 4, 'error');
    await hostReply(page, 5, 'error');
    await hostReply(page, 6, 'updated');
    await expect(frame.locator('main')).toHaveAttribute('data-theme', 'dark');
    await expect(editor).toHaveText('main() { return 4; }');
    await expect(frame.locator('[data-results]')).toBeHidden();

    const frameDocument = page
      .frames()
      .find((child) => child.url() === embedURL);
    const instance = await page.evaluate(
      () =>
        window.hostMessages.find((message) => message.type === 'ready')
          .instance,
    );
    await frameDocument.evaluate((instance) => {
      const data = {
        protocol: 'pawn-playground',
        version: 1,
        instance,
        type: 'replace-source',
        requestId: 987,
        source: { code: 'forged' },
      };
      for (const [source, origin] of [
        [window, 'http://127.0.0.1:7074'],
        [window.parent, 'https://not-approved.example'],
      ]) {
        // Test each rejection independently of engine-specific WindowProxy conversion.
        window.dispatchEvent(
          Object.assign(new Event('message'), { source, origin, data }),
        );
      }
    }, instance);
    await expect(editor).toHaveText('main() { return 4; }');
    await page.evaluate(() => {
      window.sendEmbed(0, {
        type: 'replace-source',
        requestId: 7,
        source: { code: 'main() {}', filename: 'next.pwn' },
      });
      window.sendEmbed(0, {
        type: 'replace-source',
        requestId: 7,
        source: { code: 'replay' },
      });
    });
    await hostReply(page, 7, 'updated');
    await expect(editor).toHaveText('main() {}');
    await editor.fill('main() { return 2; }');
    await frame.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(editor).toHaveText('main() {}');

    await frame.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(frame.locator('[data-summary]')).toHaveText('Run complete');
    expect(
      await page.evaluate(() =>
        window.hostMessages
          .filter((message) => message.type.startsWith('execution-'))
          .map((message) => message.type),
      ),
    ).toEqual(['execution-started', 'execution-finished']);
    await editor.press('ControlOrMeta+a');
    await editor.pressSequentially('main() { while (true) {} }');
    await frame.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(frame.locator('[data-summary]')).toHaveText('Running…');
    await page.evaluate(() =>
      window.sendEmbed(0, { type: 'dispose', requestId: 8 }),
    );
    await hostReply(page, 8, 'updated');
    await expect(editor).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        window.hostMessages.some(
          (message) => message.type === 'execution-cancelled',
        ),
      ),
    ).toBe(true);
  } finally {
    await new Promise((resolve) => parent.close(resolve));
  }
});

test('uninitialised frames time out and malformed fragments show a source error', async ({
  page,
}) => {
  const parent = await parentServer(7074);
  try {
    await page.clock.install();
    await page.goto('http://127.0.0.1:7074/message');
    const frame = page.frameLocator('iframe');
    await expect(frame.locator('[data-placeholder]')).toContainText('Waiting');
    await page.clock.fastForward(15000);
    await expect(frame.locator('[data-placeholder]')).toContainText(
      'did not supply',
    );
    await expect(frame.locator('.cm-editor')).toHaveCount(0);
    await page.goto('/embed#v9:AAAA');
    await expect(page.locator('[data-placeholder]')).toContainText(
      'Unsupported',
    );
    await expect(page.locator('.cm-editor')).toHaveCount(0);
  } finally {
    await new Promise((resolve) => parent.close(resolve));
  }
});

test('Open in Playground transfers small and large edits from a sandboxed cross-origin frame', async ({
  page,
  context,
}) => {
  const parent = await parentServer(7074);
  const shareRequests = [];
  context.on('request', (request) => {
    if (request.url().includes('/api/share')) shareRequests.push(request.url());
  });
  try {
    await startMessageHost(page);
    await page.goto('http://127.0.0.1:7074/message');
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.hostMessages.some((message) => message.type === 'ready'),
        ),
      )
      .toBe(true);
    await page.evaluate(() =>
      window.sendEmbed(0, {
        type: 'init',
        requestId: 1,
        options: {
          code: 'main() {}',
          editable: true,
          filename: 'imported.pwn',
        },
      }),
    );
    await hostReply(page, 1, 'initialised');
    const frame = page.frameLocator('iframe');
    const open = frame.getByRole('button', {
      name: 'Open in Playground',
      exact: true,
    });
    for (const current of [
      'main() { return 9; }',
      '// ' + 'x'.repeat(3200) + '\nmain() { return 8; }',
    ]) {
      await frame.locator('.cm-content').fill(current);
      const opened = context.waitForEvent('page');
      await open.click();
      const preview = await opened;
      await expect(preview.locator('#active-document-name')).toHaveText(
        'imported.pwn',
      );
      expect(await preview.evaluate(() => window.PPG.getCurrentCode())).toBe(
        current,
      );
      await expect(
        preview.getByRole('button', { name: 'Save as document' }),
      ).toBeVisible();
      expect(await preview.evaluate(() => window.opener === null)).toBe(true);
      await expect(preview).toHaveURL('http://127.0.0.1:7073/');
      await preview.reload();
      await expect(preview.locator('#active-document-name')).toHaveText('demo');
      await preview.close();
    }
    expect(shareRequests).toEqual([]);
  } finally {
    await new Promise((resolve) => parent.close(resolve));
  }
});

test('fragment imports work with the installed service worker and save only on request', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', resolve, {
          once: true,
        }),
      );
    }
  });
  const savedBefore = await page.evaluate(() => localStorage.ppgDocuments);
  await page.goto(
    '/#import=' +
      encodePayload(
        { code: 'main() { return 3; }', filename: 'local.pwn' },
        true,
      ),
  );
  await expect(page.locator('#active-document-name')).toHaveText('local.pwn');
  await expect(page).toHaveURL('http://127.0.0.1:7073/');
  expect(await page.evaluate(() => localStorage.ppgDocuments)).toBe(
    savedBefore,
  );
  await page.getByRole('button', { name: 'Save as document' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('#new-doc-name').fill('local.pwn');
  await page.locator('#new-doc-confirm').click();
  await expect
    .poll(() => page.evaluate(() => localStorage.ppgDocuments))
    .toContain('local.pwn');
  await page.reload();
  await expect(page.locator('#active-document-name')).toHaveText('local.pwn');
});

test('two messaging instances accept independent initial configurations', async ({
  page,
}) => {
  const parent = await parentServer(7074);
  try {
    await startMessageHost(page);
    await page.goto('http://127.0.0.1:7074/message-two');
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.hostMessages.filter((message) => message.type === 'ready')
              .length,
        ),
      )
      .toBe(2);
    await page.evaluate(() => {
      window.sendEmbed(0, {
        type: 'init',
        requestId: 1,
        options: { code: 'main() {}', actions: 'compile' },
      });
      window.sendEmbed(1, {
        type: 'init',
        requestId: 1,
        options: { code: 'main() { return 8; }', editable: true },
      });
    });
    await hostReply(page, 1, 'initialised', 0);
    await hostReply(page, 1, 'initialised', 1);
    const first = page.frameLocator('iframe').first();
    const second = page.frameLocator('iframe').last();
    await expect(
      first.getByRole('button', { name: 'Run', exact: true }),
    ).toHaveCount(0);
    await expect(second.locator('.cm-content')).toHaveText(
      'main() { return 8; }',
    );
    await first.getByRole('button', { name: 'Compile', exact: true }).click();
    await expect(first.locator('[data-summary]')).toHaveText('Compiled');
    await expect(second.locator('[data-results]')).toBeHidden();
  } finally {
    await new Promise((resolve) => parent.close(resolve));
  }
});

test('a sandbox without popup permission keeps the original frame and offers Copy', async ({
  page,
}) => {
  const parent = await parentServer(7074);
  try {
    await page.goto('http://127.0.0.1:7074/no-popups');
    const frame = page.frameLocator('iframe');
    await frame.getByRole('button', { name: 'Open in Playground' }).click();
    await expect(frame.locator('[data-status]')).toContainText(
      'Use Copy source to try manually.',
    );
    const copy = frame.getByRole('button', { name: 'Copy source' });
    await expect(copy).toBeVisible();
    await frame.locator('.cm-content').evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async () => {
            throw new DOMException(
              'Clipboard permission denied',
              'NotAllowedError',
            );
          },
        },
      });
    });
    await copy.click();
    await expect(frame.locator('[data-status]')).toHaveText(
      'Copy unavailable. Select the source to copy it.',
    );
    await expect(frame.locator('.cm-content')).toContainText(
      'Hello from Pawn!',
    );
  } finally {
    await new Promise((resolve) => parent.close(resolve));
  }
});

test('large handoffs recover when the destination closes or times out', async ({
  page,
}) => {
  await configure(page, { code: '// ' + 'x'.repeat(3500) + '\nmain() {}' });
  await page.clock.install();
  await page.addInitScript(() => {
    window.openCount = 0;
    window.open = () => {
      window.openCount++;
      return { closed: window.openCount === 1 };
    };
  });
  await page.goto('/embed');
  const open = page.getByRole('button', { name: 'Open in Playground' });
  await open.click();
  await expect(open).toBeDisabled();
  await page.clock.fastForward(250);
  await expect(page.locator('[data-status]')).toContainText(
    'window was closed',
  );
  await open.click();
  await expect(open).toBeDisabled();
  await page.clock.fastForward(12000);
  await expect(page.locator('[data-status]')).toContainText(
    'Source transfer timed out',
  );
  await expect(page.locator('[data-status]')).toContainText('Copy source');
  await expect(open).toBeEnabled();
  expect(await page.evaluate(() => window.openCount)).toBe(2);
});

test('the import landing bypasses stale full-app HTML and editor precache', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', resolve, {
          once: true,
        }),
      );
    }
    const cacheName = (await caches.keys()).find((name) =>
      name.startsWith('pawn-playground-'),
    );
    const cache = await caches.open(cacheName);
    await cache.put(
      '/',
      new Response('Legacy workspace', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    await cache.put(
      '/js/ppg-editor.bundle.js',
      new Response('throw new Error("Legacy editor");', {
        headers: { 'Content-Type': 'text/javascript' },
      }),
    );
  });
  await page.goto(
    '/open#import=' +
      encodePayload({ code: 'main() {}', filename: 'after-upgrade.pwn' }, true),
  );
  await expect(page.locator('#active-document-name')).toHaveText(
    'after-upgrade.pwn',
  );
  await expect(page).toHaveURL('http://127.0.0.1:7073/');
  await expect(
    page.getByRole('button', { name: 'Save as document' }),
  ).toBeVisible();
});

test('malformed imports are consumed and a shared link takes precedence', async ({
  page,
  request,
}) => {
  await page.goto('/#import=v2:QQ');
  await expect(page.locator('#document-sync-status')).toContainText(
    'Unsupported',
  );
  await expect(page).toHaveURL('http://127.0.0.1:7073/');
  const response = await request.post('/api/share', {
    data: { code: 'main() { return 1; }' },
  });
  expect(response.ok()).toBe(true);
  const { url } = await response.json();
  await page.goto(
    url + '#import=' + encodePayload({ code: 'main() { return 2; }' }, true),
  );
  await expect(page.locator('#active-document-name')).toHaveText(
    'Shared snippet',
  );
  expect(await page.evaluate(() => window.PPG.getCurrentCode())).toBe(
    'main() { return 1; }',
  );
  await expect(page).toHaveURL('http://127.0.0.1:7073' + url);
});

test('an imported preview with a saved filename stays distinct and can be explicitly shared', async ({
  page,
}) => {
  const code = 'main() { return 17; }';
  const shares = [];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => {} },
    });
  });
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/share')
      shares.push(request.postDataJSON());
  });
  await page.goto(
    '/open#import=' + encodePayload({ code, filename: 'demo' }, true),
  );
  await expect(
    page.getByRole('button', { name: 'Save as document' }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.PPG.getCurrentCode())).toBe(code);
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.ppgDocuments).map(
        (document) => document.state.doc,
      ),
    ),
  ).not.toContain(code);
  expect(shares).toEqual([]);

  const saved = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/share',
  );
  await page.getByRole('button', { name: 'Share code via link' }).click();
  expect((await saved).ok()).toBe(true);
  expect(shares).toEqual([{ code }]);
});
