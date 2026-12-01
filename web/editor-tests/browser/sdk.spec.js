import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

const sdkOrigin = 'http://127.0.0.1:7073';
const hostOrigin = 'http://127.0.0.1:7074';
let host;

test.beforeAll(async () => {
  const fixture = await readFile(
    new URL('../fixtures/sdk.html', import.meta.url),
  );
  host = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(fixture);
  });
  await new Promise((resolve, reject) =>
    host.once('error', reject).listen(7074, '127.0.0.1', resolve),
  );
});

test.afterAll(async () => {
  if (host) await new Promise((resolve) => host.close(resolve));
});

test('the hosted module embeds independent examples and reports real execution across origins', async ({
  page,
  context,
}) => {
  const shares = [];
  context.on('request', (request) => {
    if (request.url().includes('/api/share')) shares.push(request.url());
  });
  const moduleResponse = page.waitForResponse(sdkOrigin + '/v1/embed.js');
  await page.goto(hostOrigin);
  expect((await moduleResponse).headers()['access-control-allow-origin']).toBe(
    '*',
  );
  await page.evaluate(() =>
    Promise.all([window.sdkDemo.run.ready, window.sdkDemo.compile.ready]),
  );

  const iframe = page.locator('#run iframe');
  await expect(iframe).toHaveAttribute('title', 'Pawn Playground – sdk.pwn');
  await expect(iframe).toHaveAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox',
  );
  await expect(iframe).toHaveAttribute('allow', 'clipboard-write');
  await expect(iframe).toHaveAttribute('width', '100%');
  await expect(iframe).toHaveAttribute('height', '240');
  const run = page.frameLocator('#run iframe');
  const compile = page.frameLocator('#compile iframe');
  await expect(page.locator('#compile iframe')).not.toHaveAttribute(
    'allow',
    /./,
  );
  await expect(run.locator('.cm-content')).not.toBeFocused();
  await run.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(run.locator('[data-output]')).toHaveText('Hello from the SDK');
  await compile.getByRole('button', { name: 'Compile', exact: true }).click();
  await expect(compile.locator('[data-summary]')).toHaveText('Compiled');
  await expect
    .poll(() => page.evaluate(() => window.sdkDemo.events))
    .toEqual([
      { state: 'started', action: 'run' },
      { state: 'finished', action: 'run', outcome: 'success' },
    ]);

  await run.locator('.cm-content').press('ControlOrMeta+a');
  await run.locator('.cm-content').pressSequentially('main() { return 2; }');
  await page.getByRole('button', { name: 'Dark theme' }).click();
  await expect(run.locator('main')).toHaveAttribute('data-theme', 'dark');
  await expect(run.locator('.cm-content')).toHaveText('main() { return 2; }');
  await page.getByRole('button', { name: 'Replace source' }).click();
  await expect(run.locator('[data-filename]')).toHaveText('replacement.pwn');
  await expect(run.locator('.cm-content')).toHaveText('main() {}');
  await expect(run.locator('[data-results]')).toBeHidden();
  const opened = context.waitForEvent('page');
  await run.getByRole('button', { name: 'Open in Playground' }).click();
  const preview = await opened;
  await expect(preview.locator('#active-document-name')).toHaveText(
    'replacement.pwn',
  );
  await preview.close();
  expect(shares).toEqual([]);
});

test('consumers can keep a static preview until intersection and dispose or recreate an embed', async ({
  page,
}) => {
  await page.goto(hostOrigin);
  await page.evaluate(() => window.sdkDemo.run.ready);
  await expect(page.locator('#lazy pre')).toBeVisible();
  await expect(page.locator('#lazy iframe')).toHaveCount(0);
  await page.locator('#lazy').scrollIntoViewIfNeeded();
  await expect(
    page.frameLocator('#lazy iframe').locator('.cm-content'),
  ).toHaveText('main() {}');
  await page.getByRole('button', { name: 'Recreate example' }).click();
  await page.evaluate(() => window.sdkDemo.run.ready);
  await expect(page.locator('#run iframe')).toHaveCount(1);
  await page.evaluate(() => {
    window.sdkDemo.run.dispose();
    window.sdkDemo.run.dispose();
  });
  await expect(page.locator('#run iframe')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.sdkDemo.run.setTheme('dark').catch((error) => error.message),
    ),
  ).toContain('disposed');
});

test('the SDK validates containers, queues early changes and settles updates on disposal', async ({
  page,
}) => {
  await page.goto(hostOrigin + '/?manual');
  await page.waitForFunction(() => window.sdkDemo);
  const errors = await page.evaluate(() => {
    const errors = [];
    for (const [target, options] of [
      ['[', { code: '' }],
      ['#missing', { code: '' }],
      ['#manual', { code: null }],
      ['#manual', { code: '', height: 10 }],
      ['#manual', { code: '', clipboard: 'yes' }],
    ]) {
      try {
        window.sdkDemo.embed(target, options);
      } catch (error) {
        errors.push(error.name);
      }
    }
    return errors;
  });
  expect(errors).toEqual([
    'SyntaxError',
    'TypeError',
    'TypeError',
    'RangeError',
    'TypeError',
  ]);
  await expect(page.locator('iframe')).toHaveCount(0);

  const duplicate = await page.evaluate(async () => {
    const handle = window.sdkDemo.embed('#manual', { code: 'main() {}' });
    window.handle = handle;
    let message;
    try {
      window.sdkDemo.embed('#manual', { code: '' });
    } catch (error) {
      message = error.message;
    }
    await Promise.all([
      handle.setTheme('light'),
      handle.setSource('main() { return 4; }', 'early.pwn'),
    ]);
    return message;
  });
  expect(duplicate).toContain('already has');
  const frame = page.frameLocator('#manual iframe');
  await expect(frame.locator('main')).toHaveAttribute('data-theme', 'light');
  await expect(frame.locator('.cm-content')).toHaveText('main() { return 4; }');
  const stopped = await page.evaluate(async () => {
    const update = window.handle.setTheme('dark');
    window.handle.dispose();
    return update.catch((error) => error.message);
  });
  expect(stopped).toContain('disposed');
  await expect(page.locator('#manual iframe')).toHaveCount(0);
});

test('disposal during initialization rejects readiness and releases the host message listener', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (location.port !== '7074') return;
    window.messageListeners = new Set();
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    window.addEventListener = (type, handler, options) => {
      if (type === 'message') window.messageListeners.add(handler);
      add(type, handler, options);
    };
    window.removeEventListener = (type, handler, options) => {
      if (type === 'message') window.messageListeners.delete(handler);
      remove(type, handler, options);
    };
  });
  await page.goto(hostOrigin + '/?manual');
  const result = await page.evaluate(async () => {
    const handle = window.sdkDemo.embed('#manual', { code: 'main() {}' });
    const before = window.messageListeners.size;
    const update = handle.setTheme('dark');
    handle.dispose();
    const settled = await Promise.allSettled([handle.ready, update]);
    return {
      before,
      after: window.messageListeners.size,
      states: settled.map((result) => result.status),
    };
  });
  expect(result).toEqual({
    before: 1,
    after: 0,
    states: ['rejected', 'rejected'],
  });
  await expect(page.locator('#manual iframe')).toHaveCount(0);
});

test('incompatible frames fail clearly and silent frames time out', async ({
  page,
}) => {
  await page.clock.install();
  await page.route(sdkOrigin + '/embed', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<script>parent.postMessage({protocol:'pawn-playground',version:9,instance:'test',type:'ready'},'${hostOrigin}')</script>`,
    }),
  );
  await page.goto(hostOrigin + '/?manual');
  const version = await page.evaluate(() =>
    window.sdkDemo
      .embed('#manual', { code: '' })
      .ready.catch((error) => error.message),
  );
  expect(version).toContain('incompatible');
  await page.unroute(sdkOrigin + '/embed');
  await page.route(sdkOrigin + '/embed', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>Silent</p>' }),
  );
  await page.evaluate(() => {
    window.readyError = window.sdkDemo
      .embed('#manual', { code: '' })
      .ready.catch((error) => error.message);
  });
  await page.clock.fastForward(20000);
  expect(await page.evaluate(() => window.readyError)).toContain(
    'did not initialise',
  );
  await expect(page.locator('#manual iframe')).toHaveCount(0);
});

test('public open creates a small unsaved preview and reports blocked and large requests', async ({
  page,
  context,
}) => {
  await page.goto(hostOrigin);
  const opened = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open source' }).click();
  const tab = await opened;
  await expect(tab.locator('#active-document-name')).toHaveText('opened.pwn');
  await expect(
    tab.getByRole('button', { name: 'Save as document' }),
  ).toBeVisible();
  expect(await tab.evaluate(() => window.opener === null)).toBe(true);
  await tab.close();

  await page.evaluate(() => {
    window.open = () => null;
  });
  await page.getByRole('button', { name: 'Open source' }).click();
  await expect
    .poll(() => page.evaluate(() => window.sdkDemo.openError))
    .toContain('blocked');
  expect(
    await page.evaluate(() =>
      window.sdkDemo
        .open({ code: 'x'.repeat(5000) })
        .catch((error) => error.message),
    ),
  ).toContain('Open in Playground');
  await expect(page.locator('#direct')).toHaveAttribute('href', /\/embed#v1:/);
});

test('initialization rejection removes the frame and allows another attempt', async ({
  page,
}) => {
  await page.route(sdkOrigin + '/embed', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<script>
      addEventListener('message', event => {
        if (event.data.type !== 'init') return;
        parent.postMessage({protocol:'pawn-playground',version:1,instance:'fixture',
          requestId:event.data.requestId,type:'error',message:'Rejected by fixture'},'${hostOrigin}');
      });
      parent.postMessage({protocol:'pawn-playground',version:1,instance:'fixture',type:'ready'},'${hostOrigin}');
    </script>`,
    }),
  );
  await page.goto(hostOrigin + '/?manual');
  const rejection = await page.evaluate(() =>
    window.sdkDemo
      .embed('#manual', { code: '' })
      .ready.catch((error) => error.message),
  );
  expect(rejection).toBe('Rejected by fixture');
  await expect(page.locator('#manual iframe')).toHaveCount(0);
  await page.unroute(sdkOrigin + '/embed');
  await page.evaluate(
    () => window.sdkDemo.embed('#manual', { code: 'main() {}' }).ready,
  );
  await expect(
    page.frameLocator('#manual iframe').locator('.cm-content'),
  ).toHaveText('main() {}');
});

test('update replies are correlated and unmatched replies cannot prevent a deadline', async ({
  page,
}) => {
  await page.clock.install();
  await page.route(sdkOrigin + '/embed', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<script>
      function send(type, requestId) {
        parent.postMessage({protocol:'pawn-playground',version:1,instance:'fixture',type,requestId},'${hostOrigin}');
      }
      addEventListener('message', event => {
        const {type, requestId} = event.data;
        if (type === 'init') send('initialised', requestId);
        if (type === 'set-theme') send('updated', requestId + 100);
        if (type === 'replace-source') send('updated', requestId);
      });
      send('ready');
    </script>`,
    }),
  );
  await page.goto(hostOrigin + '/?manual');
  await page.evaluate(async () => {
    const handle = window.sdkDemo.embed('#manual', { code: '' });
    await handle.ready;
    window.themeResult = handle
      .setTheme('dark')
      .catch((error) => error.message);
    await handle.setSource('main() {}');
  });
  await page.clock.fastForward(10000);
  expect(await page.evaluate(() => window.themeResult)).toContain(
    'did not acknowledge set-theme',
  );
  await expect(page.locator('#manual iframe')).toHaveCount(1);
});

test('disposing an SDK instance during a real run removes its active frame', async ({
  page,
}) => {
  await page.goto(hostOrigin + '/?manual');
  await page.evaluate(async () => {
    window.sdkDemo.active = window.sdkDemo.embed('#manual', {
      code: 'main() { while (true) {} }',
      onExecution: (event) => window.sdkDemo.events.push(event),
    });
    await window.sdkDemo.active.ready;
  });
  const frame = page.frameLocator('#manual iframe');
  await frame.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(frame.locator('[data-summary]')).toHaveText('Running…');
  await page.evaluate(() => window.sdkDemo.active.dispose());
  await expect(page.locator('#manual iframe')).toHaveCount(0);
  await page.evaluate(
    () => window.sdkDemo.embed('#manual', { code: 'main() {}' }).ready,
  );
  await expect(
    page.frameLocator('#manual iframe').locator('.cm-content'),
  ).toHaveText('main() {}');
});
