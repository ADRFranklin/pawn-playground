import { test, expect } from '@playwright/test';

const simpleProgram =
  '#include <open.mp>\nmain()\n{\n\tprintf("CM6 works!\\n");\n\treturn 0;\n}\n';

test('CM6 editing, diagnostics, folding, keymaps, compilation, and output panels', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('.cm-editor')).toBeVisible();
  await expect(page.locator('.cm-editor .cm-def')).toContainText('main');
  expect(await page.evaluate(() => typeof window.CodeMirror)).toBe('undefined');
  await expect(page.locator('.cm-editor .cm-number').first()).toHaveCSS(
    'color',
    'rgb(232, 186, 136)',
  );
  await page.locator('#run').click();
  await expect(page.locator('#compile-status')).toHaveText('Done', {
    timeout: 20000,
  });
  await expect(page.locator('.program-output')).toContainText('items[4] = 16');

  await page.locator('#compile-macros').click();
  await expect(page.locator('.macro-stepper')).toBeVisible({ timeout: 20000 });
  await expect(
    page.locator('.compiler-output-macros .repl-line').first(),
  ).toBeVisible();

  await page.evaluate((code) => window.PPG.setCurrentCode(code), simpleProgram);
  for (const [button, output, token] of [
    ['#compile-lst', '.compiler-output-lst', '.cm-keyword'],
    ['#compile-asm', '.compiler-output-asm', '.cm-atom'],
  ]) {
    await page.locator(button).click();
    await expect(page.locator(output)).toBeVisible({ timeout: 20000 });
    await expect(page.locator(output + ' ' + token).first()).toBeVisible();
  }

  await page.evaluate(() =>
    window.PPG.setEditorErrors([
      { startLine: 3, endLine: 3, type: 'error', message: 'Test diagnostic' },
    ]),
  );
  await expect(page.locator('.cm-lintRange-error')).toHaveCount(1);
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' ');
  await expect(page.locator('.cm-lintRange-error')).toHaveCount(0);

  await page
    .locator('.cm-foldGutter .cm-gutterElement')
    .filter({ hasText: '−' })
    .first()
    .click();
  await expect(page.locator('.cm-foldPlaceholder')).toBeVisible();
  await page.locator('.cm-foldPlaceholder').click();
  await expect(page.locator('.cm-foldPlaceholder')).toHaveCount(0);

  for (const keymap of ['vscode', 'sublime', 'emacs', 'vim', 'default']) {
    await page.getByRole('button', { name: 'Editor settings' }).click();
    await page.locator(`[data-keymap="${keymap}"]`).click();
    await expect(page.locator(`[data-keymap="${keymap}"]`)).toHaveAttribute(
      'aria-current',
      'true',
    );
    await page.locator('.cm-content').click();
    await page.keyboard.press('Alt+Shift+C');
    await expect(page.locator('#compile-status')).toHaveText('OK', {
      timeout: 20000,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.cm-editor')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('CM5 saves import; document edits, selections, and undo survive switching and reload', async ({
  page,
}) => {
  const legacy = [
    {
      name: 'legacy',
      uid: 123,
      value: 'main() {}',
      cursor: { line: 0, ch: 4 },
      selection: {
        ranges: [{ anchor: { line: 0, ch: 4 }, head: { line: 0, ch: 4 } }],
        primIndex: 0,
      },
    },
  ];
  await page.addInitScript((saved) => {
    if (!localStorage.ppgDocuments) {
      localStorage.ppgDocuments = JSON.stringify(saved);
      localStorage.ppgActiveDoc = '123';
    }
  }, legacy);
  await page.goto('/');
  expect(await page.evaluate(() => window.PPG.getCurrentCode())).toBe(
    'main() {}',
  );
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' // saved');
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.ppgDocuments)[0].state.doc ===
      window.PPG.getCurrentCode(),
  );
  await page.locator('.sidebar .new-doc').click();
  await page.locator('#new-doc-name').fill('second');
  await page.locator('#new-doc-confirm').click();
  await expect(
    page.locator('.document-list .active .doc-item-name'),
  ).toHaveText('second');
  await page.evaluate((code) => window.PPG.setCurrentCode(code), simpleProgram);
  await page
    .locator('.doc-item-name')
    .filter({ hasText: /^legacy$/ })
    .click();
  expect(await page.evaluate(() => window.PPG.getCurrentCode())).toBe(
    'main() {} // saved',
  );
  await page.reload();
  await expect(page.locator('.cm-editor')).toBeVisible();
  expect(await page.evaluate(() => window.PPG.getCurrentCode())).toBe(
    'main() {} // saved',
  );
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => window.PPG.getCurrentCode())).toBe(
    'main() {}',
  );
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.ppgDocumentsLegacyBackup),
    ),
  ).toEqual(legacy);
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.ppgDocuments)[0].state.doc,
    ),
  ).toBeDefined();
});

test('document changes synchronise across tabs using the application save keys', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate((code) => window.PPG.setCurrentCode(code), simpleProgram);
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.ppgDocuments)[0].state.doc ===
      window.PPG.getCurrentCode(),
  );
  const revision = await page.evaluate(() => localStorage.ppgSaveRevision);
  const other = await page.context().newPage();
  await other.goto('/');
  await expect(other.locator('.cm-editor')).toBeVisible();
  expect(await other.evaluate(() => localStorage.ppgSaveRevision)).toBe(
    revision,
  );
  await other.evaluate(() =>
    window.PPG.setCurrentCode(window.PPG.getCurrentCode() + '// synced\n'),
  );
  await page.waitForFunction(() =>
    window.PPG.getCurrentCode().endsWith('// synced\n'),
  );
  await other.close();
});

test('workspace navigation, mobile documents, and output resizing stay usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const output = page.locator('.output');
  await page.getByRole('button', { name: 'Expand output' }).click();
  const initial = await output.boundingBox();
  const grip = await output.locator('.separator').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 60);
  await page.mouse.up();
  await expect(output).toHaveCSS('height', `${initial.height + 60}px`);
  await page.reload();
  await page.getByRole('button', { name: 'Expand output' }).click();
  await expect(output).toHaveCSS('height', `${initial.height + 60}px`);

  await page.setViewportSize({ width: 320, height: 480 });
  await expect(page.locator('.sidebar')).toBeHidden();
  const sidebarToggle = page.getByRole('button', { name: 'Toggle sidebar' });
  await sidebarToggle.click();
  await expect(
    page.getByRole('link', { name: 'New document' }),
  ).toBeInViewport();
  await expect(
    page.getByRole('button', { name: 'Close documents' }),
  ).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(
    page
      .getByRole('dialog', { name: 'Documents' })
      .getByRole('button', { name: 'Actions for demo' }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(sidebarToggle).toBeFocused();
  await expect(page.locator('#run')).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole('button', { name: 'Editor settings' }),
  ).toBeInViewport({ ratio: 1 });
  const compilerMenu = page.getByRole('button', { name: 'Compiler outputs' });
  await expect(compilerMenu).toBeInViewport({ ratio: 1 });
  const macroAction = page.getByRole('button', {
    name: 'Show macro expansions',
  });
  await expect(macroAction).toBeHidden();
  await compilerMenu.click();
  await expect(macroAction).toBeInViewport({ ratio: 1 });
  await macroAction.click();
  await expect(page.getByRole('tab', { name: 'Macros' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('.status-bar')).toBeInViewport({ ratio: 1 });
  expect(
    (await page.locator('.editor').boundingBox()).height,
  ).toBeGreaterThanOrEqual(100);
});

test('results survive tool and document changes, and diagnostics navigate to the matching source', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('#run').click();
  await expect(page.locator('.program-output')).toContainText('Hello, world!');
  await page.locator('#compile-lst').click();
  const listing = page.locator('.compiler-output-lst');
  await expect(listing).not.toBeEmpty();
  const listingText = await listing.textContent();
  const listingScroller = page.locator('#panel-lst .scroller');
  await listingScroller.evaluate((element) => {
    element.scrollTop = 120;
  });

  await page.locator('#compile-macros').click();
  await expect(page.locator('.macro-stepper')).toBeVisible();
  await expect(page.locator('#panel-macros .output-gutter')).toContainText('2');
  await page.getByRole('tab', { name: 'Output' }).click();
  await expect(page.locator('.program-output')).toContainText('Hello, world!');
  await expect(page.locator('.macro-stepper')).toBeHidden();
  await page.getByRole('tab', { name: 'LST' }).click();
  expect((await listing.textContent()) === listingText).toBe(true);
  expect(await listingScroller.evaluate((element) => element.scrollTop)).toBe(
    120,
  );

  await page.locator('.new-doc').click();
  await page.locator('#new-doc-name').fill('broken');
  await page.locator('#new-doc-confirm').click();
  await expect(page.locator('.program-output')).toBeEmpty();
  await page.evaluate(() =>
    window.PPG.setCurrentCode('main() {\n    unknown_function();\n}'),
  );
  await page.locator('#compile-asm').click();
  await expect(page.getByRole('tab', { name: /Build/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const diagnostic = page.getByRole('button', {
    name: /broken:2.*unknown_function/,
  });
  await diagnostic.click();
  await expect(
    page.getByRole('textbox', { name: 'Pawn source code' }),
  ).toBeFocused();
  await expect(page.locator('.cm-activeLine')).toContainText(
    'unknown_function',
  );
  await expect(page.locator('.compiler-output')).toContainText(
    'unknown_function',
  );
  await page.evaluate(() => window.PPG.setCurrentCode('main() {}'));
  await expect(diagnostic).toBeDisabled();
  await expect(page.locator('#panel-build .result-note')).toHaveText(
    'Source changed. Run or Compile to refresh diagnostics.',
  );
  await page.getByRole('link', { name: 'demo' }).click();
  expect((await listing.textContent()) === listingText).toBe(true);
});

test('output collapse, keyboard resizing, and result tabs work on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'Expand output' }),
  ).toBeVisible();
  await expect(page.locator('.output-gutter').first()).toBeEmpty();
  await page.locator('#run').click();
  await expect(page.locator('.program-output')).toContainText('Hello, world!');
  const resize = page.getByRole('separator', { name: 'Resize output' });
  const output = page.locator('.output');
  const initial = await output.boundingBox();
  await resize.focus();
  await page.keyboard.press('ArrowUp');
  await expect(output).toHaveCSS('height', `${initial.height + 24}px`);
  await page.getByRole('button', { name: 'Collapse output' }).click();
  await expect(page.locator('.program-output')).toBeHidden();

  const outputTab = page.getByRole('tab', { name: 'Output' });
  await outputTab.focus();
  await page.keyboard.press('ArrowRight');
  const build = page.getByRole('tab', { name: /Build/ });
  await expect(build).toBeFocused();
  await expect(build).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: /Build/ })).toBeVisible();
  await expect(output).toHaveCSS('height', `${initial.height + 24}px`);
});

async function pauseRunner(page) {
  await page.addInitScript(() => {
    const Worker = window.Worker;
    window.Worker = function (url, options) {
      if (url !== '/js/pawn-runner-worker.js') return new Worker(url, options);
      return {
        postMessage({ id }) {
          window.finishPawnRun = () =>
            this.onmessage({
              data: { id, exitCode: 0, stdout: 'Run finished' },
            });
        },
      };
    };
  });
}

test('a running program can finish while another compiler result is open', async ({
  page,
}) => {
  await pauseRunner(page);
  await page.goto('/');
  await page.locator('#run').click();
  await expect(page.locator('#compile-status')).toHaveText('Running…');
  await page.locator('#compile-asm').click();
  const assembly = page.getByRole('tab', { name: 'ASM' });
  await expect(assembly).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => window.finishPawnRun());
  await expect(page.locator('.program-output')).toHaveText('Run finished');
  await expect(assembly).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Output' }).click();
  await expect(page.locator('.program-output')).toBeVisible();
});

test('finished runs respect an explicit collapse and retain their historical status', async ({
  page,
}) => {
  await pauseRunner(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Expand output' }).click();
  await page.locator('#run').click();
  const status = page.locator('#compile-status');
  await expect(status).toHaveText('Running…');
  await page.getByRole('button', { name: 'Collapse output' }).click();
  await page.evaluate(() => window.finishPawnRun());
  await expect(status).toHaveText('Done');
  await expect(
    page.getByRole('button', { name: 'Expand output' }),
  ).toBeVisible();
  await expect(page.locator('.program-output')).toBeHidden();

  await page.evaluate(() =>
    window.PPG.setCurrentCode('main() { unknown_function(); }'),
  );
  await page.locator('#compile').click();
  await expect(status).toHaveText('1 error');
  await page.getByRole('tab', { name: 'Output' }).click();
  await expect(status).toHaveText('1 error');
  await expect(page.locator('#panel-output .result-note')).toContainText(
    'Done',
  );
  await expect(page.locator('.program-output')).toHaveText('Run finished');
});

test('short viewports retain editing space and let users open results on demand', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 230 });
  await page.goto('/');
  await page.locator('#run').click();
  await expect(page.locator('#compile-status')).toHaveText('Done');
  const toggle = page.locator('.output-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const editor = page.locator('.editor');
  expect((await editor.boundingBox()).height).toBeGreaterThanOrEqual(45);
  await page.getByRole('button', { name: 'View output' }).click();
  await expect(page.locator('.program-output')).toContainText('Hello, world!');
  await expect(toggle).toBeFocused();
  const output = await page.locator('.output').boundingBox();
  const status = await page.locator('.status-bar').boundingBox();
  expect(output.y + output.height).toBeLessThanOrEqual(status.y);
  await toggle.click();
  await expect(editor).toBeInViewport();
});

test('tablet Documents stays a drawer and hands off focus when it docks', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 800 });
  await page.goto('/');
  const sidebar = page.locator('#documents-sidebar');
  const title = page.locator('#active-document-toggle');
  const toggle = page.getByRole('button', { name: 'Toggle sidebar' });
  await expect(sidebar).toBeHidden();
  expect(
    (await page.locator('.source-pane').boundingBox()).width,
  ).toBeGreaterThan(720);
  await page.setViewportSize({ width: 899, height: 800 });
  await title.focus();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(
    page.getByRole('button', { name: 'Switch document' }),
  ).toBeFocused();
  await expect(title).toBeHidden();
  await expect(sidebar).toBeVisible();
  await page.setViewportSize({ width: 899, height: 800 });
  await toggle.click();
  await expect(
    page.getByRole('button', { name: 'Close documents' }),
  ).toBeFocused();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.setViewportSize({ width: 899, height: 800 });
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(sidebar).toBeHidden();
});

test('short screens keep the document footer visible and trade result tabs for Find', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 230 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Toggle sidebar' }).click();
  await page.getByRole('link', { name: 'New document' }).click();
  const dialog = page.getByRole('dialog', { name: 'New document' });
  await expect(dialog.getByRole('button', { name: 'Create' })).toBeInViewport({
    ratio: 1,
  });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({
    ratio: 1,
  });
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'Compiler outputs' }).click();
  await page.getByRole('button', { name: 'Generate LST output' }).click();
  await page.getByRole('button', { name: 'View output' }).click();
  const tabs = page.getByRole('tablist', { name: 'Compiler results' });
  const listing = page.locator('#panel-lst .scroller');
  const previousHeight = (await listing.boundingBox()).height;
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(tabs).toBeHidden();
  expect((await listing.boundingBox()).height).toBeGreaterThan(previousHeight);
  await page
    .getByRole('searchbox', { name: 'Find in result' })
    .fill('ITEMS[5]');
  await expect(page.locator('#result-match-count')).toHaveText('1 / 1');
  await page.getByRole('button', { name: 'Close find' }).click();
  await expect(tabs).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Find', exact: true }),
  ).toBeFocused();
});

test('compiler menu resets when widening and Macros retains readable minimum height', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const compilerMenu = page.getByRole('button', { name: 'Compiler outputs' });
  await compilerMenu.click();
  await expect(compilerMenu).toHaveAttribute('aria-expanded', 'true');
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(page.locator('#compiler-menu')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  const macroAction = page.locator('#compile-macros');
  const macroBox = await macroAction.boundingBox();
  const runBox = await page.locator('#run').boundingBox();
  expect(macroBox.y + macroBox.height / 2).toBe(runBox.y + runBox.height / 2);
  await macroAction.click();
  await expect(page.locator('.macro-stepper')).toBeVisible();
  await page.getByRole('separator', { name: 'Resize output' }).focus();
  await page.keyboard.press('Home');
  const listing = page.locator('#panel-macros .scroller');
  expect((await listing.boundingBox()).height).toBeGreaterThanOrEqual(84);
});

test('a shared preview saves a local copy and keeps its new share link available', async ({
  page,
  request,
}) => {
  const originalCode = 'main() {}';
  const editedCode = '#include <console>\nmain() { print("local edit"); }';
  const original = await request.post('/api/share', {
    data: { code: originalCode },
  });
  expect(original.ok()).toBe(true);
  const { url: originalURL } = await original.json();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          if (!window.allowCopy)
            throw new DOMException('Denied', 'NotAllowedError');
          window.copiedShare = text;
        },
      },
    });
  });
  const shares = [];
  page.on('request', (sent) => {
    if (
      sent.method() === 'POST' &&
      new URL(sent.url()).pathname === '/api/share'
    )
      shares.push(sent.postDataJSON());
  });

  await page.goto(originalURL);
  const header = page.locator('.source-header');
  await expect(
    header.getByText('Shared preview', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.sidebar')).toBeHidden();
  await page.evaluate((code) => window.PPG.setCurrentCode(code), editedCode);
  await expect
    .poll(() => page.evaluate(() => localStorage.ppgDocuments ?? ''))
    .not.toContain('local edit');

  await header.getByRole('button', { name: 'Save copy' }).click();
  const saveDialog = page.getByRole('dialog', { name: 'Save as document' });
  await expect(
    saveDialog.getByText('The copy stays in this browser.', { exact: false }),
  ).toBeVisible();
  const name = saveDialog.getByRole('textbox', { name: 'Document name' });
  await name.fill('demo');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    saveDialog.getByText('A document with that name already exists.'),
  ).toBeVisible();
  await name.fill('Local copy');
  await saveDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    header.getByText('Shared preview', { exact: true }),
  ).toBeHidden();
  await expect(
    header.getByRole('button', { name: 'Local copy' }),
  ).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Local copy created.' }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await page.waitForFunction(() =>
    localStorage.ppgDocuments?.includes('local edit'),
  );
  await page.reload();
  await expect(
    header.getByRole('button', { name: 'Local copy' }),
  ).toBeVisible();

  const share = page.getByRole('button', { name: 'Share code via link' });
  await share.click();
  const dialog = page.getByRole('dialog', { name: 'Share code' });
  const status = dialog.getByRole('status');
  await expect(status).toHaveText(
    'Clipboard unavailable. Select and copy the link.',
  );
  const link = dialog.getByRole('textbox', { name: 'Share link' });
  await expect(link).toBeFocused();
  const url = await link.inputValue();
  expect(url).not.toContain(originalURL);
  await expect(dialog.getByRole('link', { name: 'Open link' })).toHaveAttribute(
    'href',
    url,
  );

  await page.evaluate(() => {
    window.allowCopy = true;
  });
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(status).toHaveText('Link copied.');
  expect(await page.evaluate(() => window.copiedShare)).toBe(url);
  const opened = page.context().waitForEvent('page');
  await dialog.getByRole('link', { name: 'Open link' }).click();
  const shared = await opened;
  await shared.waitForURL(url);
  await expect(
    shared.getByText('Shared preview', { exact: true }),
  ).toBeVisible();
  await expect(
    shared.getByRole('textbox', { name: 'Pawn source code' }),
  ).toContainText('local edit');
  await shared.close();
  expect(shares).toEqual([{ code: editedCode }]);
  await page.keyboard.press('Escape');
  await expect(share).toBeFocused();
  expect(
    await (
      await request.get('/api/share/' + originalURL.split('/').at(-1))
    ).json(),
  ).toEqual({ code: originalCode });
});

test('shared code opens as a runnable preview and saves as a separate document', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    await page.route('**/api/share/shared-test', (route) =>
      route.fulfill({ json: { code: simpleProgram } }),
    );
    await page.goto(baseURL);
    await page.evaluate(() =>
      window.PPG.setCurrentCode('main() { /* original draft */ }'),
    );
    await page.waitForFunction(() =>
      localStorage.ppgDocuments?.includes('original draft'),
    );
    await page.goto(baseURL + '/s/shared-test');
    await expect(page.locator('#active-document-name')).toHaveText(
      'Shared snippet',
    );
    await page.locator('#run').click();
    await expect(page.locator('.program-output')).toContainText('CM6 works!');
    const readDocuments = () =>
      page.evaluate(() =>
        JSON.parse(localStorage.ppgDocuments).map((doc) => [
          doc.name,
          doc.state.doc,
        ]),
      );
    expect(await readDocuments()).toEqual([
      ['demo', 'main() { /* original draft */ }'],
    ]);
    await page.getByRole('button', { name: 'Save copy' }).click();
    await page.locator('#new-doc-name').fill('shared copy');
    await page.locator('#new-doc-confirm').click();
    await expect.poll(readDocuments).toEqual([
      ['demo', 'main() { /* original draft */ }'],
      ['shared copy', simpleProgram],
    ]);
    await expect(page).toHaveURL(baseURL + '/');
  } finally {
    await context.close();
  }
});

test('pending edits in two tabs are preserved as independent conflict copies', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.waitForFunction(() => !!localStorage.ppgDocuments);
  const other = await context.newPage();
  await other.goto('/');
  const updates = [
    [page, 'main() { /* first tab */ }'],
    [other, 'main() { /* other tab */ }'],
  ];
  // Hold the application save lock until both editors have unsaved text.
  await page.evaluate(() => {
    navigator.locks.request(
      'pawn-playground-documents',
      () =>
        new Promise((resolve) => {
          window.releaseDocumentSave = resolve;
        }),
    );
  });
  await page.waitForFunction(
    () => typeof window.releaseDocumentSave === 'function',
  );
  await Promise.all(
    updates.map(([tab, code]) =>
      tab.evaluate((source) => window.PPG.setCurrentCode(source), code),
    ),
  );
  await page.evaluate(() => window.releaseDocumentSave());
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.ppgDocuments)
          .map((doc) => doc.state.doc)
          .sort(),
      ),
    )
    .toEqual(updates.map(([, code]) => code).sort());
  await expect(
    page.locator('.doc-item-name').filter({ hasText: 'conflict copy' }),
  ).toHaveCount(1);
});

test('jumping from an overlay reveals the source and returns to the same diagnostic', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 320, height: 230 });
  await page.goto('/');
  await page.evaluate(() =>
    window.PPG.setCurrentCode(
      ['main() {', '  unknown_function();', '}'].join('\n'),
    ),
  );
  await page.locator('#compile').click();
  await expect(page.locator('#compile-status')).toHaveText('1 error');
  await page.getByRole('tab', { name: /Build/ }).click();
  const diagnostic = page.getByRole('button', {
    name: /demo:2.*unknown_function/,
  });
  await diagnostic.click();
  await expect(
    page.getByRole('button', { name: 'Expand output' }),
  ).toBeVisible();
  await expect(page.locator('.cm-activeLine')).toContainText(
    'unknown_function',
  );
  await page.getByRole('button', { name: 'Back to diagnostic' }).click();
  await expect(diagnostic).toBeFocused();
  await expect(page.locator('.build-log')).not.toHaveAttribute('open');
  await page.getByText('Raw log', { exact: true }).click();
  await expect(page.locator('.compiler-output')).toContainText(
    'unknown_function',
  );
  await page.getByRole('button', { name: 'Copy log' }).click();
  await expect(page.locator('.copy-build-status')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    'unknown_function',
  );
});

test('Run diagnostics distinguish edited source from the next successful result', async ({
  page,
}) => {
  const run = page.getByRole('button', { name: 'Run', exact: true });
  const status = page.locator('#compile-status');
  const editor = page.getByRole('textbox', { name: 'Pawn source code' });
  const build = page.getByRole('tabpanel', { name: /Build/ });
  const badge = page.locator('#build-tab-badge');

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 320, height: 230 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.locator('#panel-output .result-empty')).toHaveText(
      'Run to see program output.',
    );
    await page.evaluate(() =>
      window.PPG.setCurrentCode(
        '#include <console>\nmain() {\n    unknown_function("fixed");\n}',
      ),
    );
    await run.click();
    await expect(status).toHaveText('1 error');
    await expect(badge).toHaveText('1');
    if (viewport.height === 230)
      await page.getByRole('button', { name: 'View output' }).click();

    const diagnostic = build.getByRole('button', {
      name: /demo:3.*unknown_function/,
    });
    await diagnostic.click();
    await expect(editor).toBeFocused();
    await expect(page.locator('.cm-activeLine')).toContainText(
      'unknown_function',
    );
    await editor.press('Shift+End');
    await page.keyboard.insertText('    print("fixed");');
    await expect(page.locator('.cm-activeLine')).toContainText(
      'print("fixed")',
    );
    await expect(status).toHaveText('Source changed');
    await expect(badge).toBeHidden();

    await page.getByRole('button', { name: 'Back to build' }).click();
    await expect(build).toBeFocused();
    await expect(diagnostic).toBeDisabled();
    await expect(build.locator('.result-note')).toHaveText(
      'Source changed. Run or Compile to refresh diagnostics.',
    );

    await run.click();
    await expect(status).toHaveText('Done');
    await expect(page.locator('.program-output')).toHaveText('fixed');
    await expect(page.locator('.cm-lintRange-error')).toHaveCount(0);
  }
});

test('a late compiler result preserves the current tab and focus', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Worker = window.Worker;
    window.Worker = function (url, options) {
      if (url !== '/js/pawn-compiler-worker.js')
        return new Worker(url, options);
      return {
        postMessage({ id }) {
          window.finishCompile = () =>
            this.onmessage({
              data: {
                id,
                exitCode: 0,
                stdout: '',
                stderr: '',
                lst: 'main() {}',
              },
            });
        },
      };
    };
  });
  await page.goto('/');
  await page.locator('#compile-lst').click();
  await page.getByRole('tab', { name: 'Output' }).click();
  const output = page.getByRole('tabpanel', { name: 'Output' });
  await output.focus();
  await page.evaluate(() => window.finishCompile());
  const listing = page.getByRole('tab', { name: 'LST' });
  await expect(listing).toHaveAttribute('aria-description', 'New result');
  await expect(output).toBeFocused();
  await listing.click();
  await expect(listing).not.toHaveAttribute('aria-description');
  await expect(page.locator('.compiler-output-lst')).toHaveText('main() {}');
});

test('the document header opens the mobile drawer and output can dock right on wide screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  for (const name of ['Switch document', 'Editor settings']) {
    const target = await page.getByRole('button', { name }).boundingBox();
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(36);
  }
  const documentName = page.getByRole('button', { name: 'demo', exact: true });
  await documentName.click();
  await expect(page.getByRole('dialog', { name: 'Documents' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(documentName).toBeFocused();

  await page.setViewportSize({ width: 1440, height: 900 });
  const dock = page.getByRole('button', { name: 'Dock output right' });
  await expect(dock.locator('.bi-arrow-bar-right')).toBeVisible();
  await dock.click();
  await expect(
    page
      .getByRole('button', { name: 'Dock output below' })
      .locator('.bi-arrow-bar-down'),
  ).toBeVisible();
  const separator = page.getByRole('separator', { name: 'Resize output' });
  await expect(separator).toHaveAttribute('aria-orientation', 'vertical');
  const pane = page.locator('.output');
  const editor = await page.locator('.source-pane').boundingBox();
  const output = await pane.boundingBox();
  expect(output.x).toBeGreaterThan(editor.x + editor.width);
  await separator.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(pane).toHaveCSS('width', `${output.width + 24}px`);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(separator).toHaveAttribute('aria-orientation', 'horizontal');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(pane).toHaveCSS('width', `${output.width + 24}px`);
  const dockBelow = page.getByRole('button', { name: 'Dock output below' });
  await dockBelow.focus();
  await page.setViewportSize({ width: 1099, height: 900 });
  await expect(
    page.getByRole('button', { name: 'Collapse output' }),
  ).toBeFocused();
  await expect(separator).toHaveAttribute('aria-orientation', 'horizontal');
  await page.setViewportSize({ width: 1440, height: 900 });
  await dockBelow.click();
  await expect(separator).toHaveAttribute('aria-orientation', 'horizontal');
});

test('the desktop Documents toggle recovers editor width and remembers its state', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 780 });
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Toggle sidebar' });
  const editor = page.locator('.editor');
  const initial = await editor.boundingBox();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.sidebar')).toBeHidden();
  expect((await editor.boundingBox()).width - initial.width).toBeGreaterThan(
    180,
  );
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 390, height: 844 });
  await toggle.click();
  await expect(page.getByRole('dialog', { name: 'Documents' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1100, height: 780 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(page.getByRole('link', { name: 'New document' })).toBeVisible();
  await page.setViewportSize({ width: 768, height: 820 });
  await expect(
    page.getByRole('button', { name: 'Editor settings' }),
  ).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole('button', { name: 'Compiler outputs' }),
  ).toBeInViewport({ ratio: 1 });
});

test('drawer actions stay visible and a remote save preserves document row focus', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    if (localStorage.ppgDocuments) return;
    localStorage.ppgDocuments = JSON.stringify(
      Array.from({ length: 40 }, (_, index) => ({
        name: 'Document ' + (index + 1),
        uid: index + 1,
        value: 'main() {}',
      })),
    );
  });
  await page.goto('/');
  await page.waitForFunction(() => localStorage.ppgEditorVersion === '6');
  const other = await context.newPage();
  await other.goto('/');
  await page.getByRole('button', { name: 'Toggle sidebar' }).click();
  const last = page.locator('.document-list [data-doc-id="40"]');
  await last.scrollIntoViewIfNeeded();
  await last.focus();
  await expect(last).toBeInViewport();
  await expect(
    page.getByRole('button', { name: 'Close documents' }),
  ).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('link', { name: 'New document' })).toBeInViewport(
    { ratio: 1 },
  );

  await other.evaluate(() =>
    window.PPG.setCurrentCode('main() { /* sync focus */ }'),
  );
  await page.waitForFunction(() =>
    window.PPG.getCurrentCode().includes('sync focus'),
  );
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await page.getByRole('link', { name: 'New document' }).click();
  await expect(page.locator('#new-doc-modal')).toBeVisible();
  await other.close();
});

test('right-docked output collapses to a rail without losing resize preference', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Dock output right' }).click();
  const pane = page.locator('.output');
  const initial = await pane.boundingBox();
  const editor = page.locator('.editor');
  const initialEditor = await editor.boundingBox();
  await page.getByRole('button', { name: 'Collapse output' }).click();
  const rail = await pane.boundingBox();
  expect(rail.width).toBe(36);
  expect(rail.x + rail.width).toBe(initial.x + initial.width);
  expect(rail.height).toBe(initial.height);
  expect((await editor.boundingBox()).height).toBe(initialEditor.height);
  await expect(
    page.getByRole('button', { name: 'Expand output' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(pane).toHaveCSS('width', `${initial.width}px`);
});

test('line wrap is remembered and applied when switching documents', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const scroller = page.locator('.cm-scroller');
  const wraps = () =>
    scroller.evaluate((element) => element.scrollWidth <= element.clientWidth);
  await expect.poll(wraps).toBe(false);
  const settings = page.getByRole('button', { name: 'Editor settings' });
  await settings.click();
  const wrapButton = page.getByRole('button', { name: 'Wrap lines' });
  await wrapButton.click();
  await expect(page.locator('#wrap-lines')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(wraps).toBe(true);
  await page.getByRole('button', { name: 'Toggle sidebar' }).click();
  await page.getByRole('link', { name: 'New document' }).click();
  await page.locator('#new-doc-name').fill('wrap test');
  await page.getByLabel('Start with').selectOption('demo');
  await page.locator('#new-doc-confirm').click();
  await expect(page.locator('#new-doc-modal')).toBeHidden();
  await expect.poll(wraps).toBe(true);
  await page.reload();
  await settings.click();
  await expect(wrapButton).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(wraps).toBe(true);
});

test('compiler shortcuts work from the output panel and leave dialog input alone', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'New document' }).click();
  await expect(page.locator('#new-doc-name')).toBeFocused();
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#compile-status')).toHaveText('ready');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Output' }).click();
  await page.getByRole('tabpanel', { name: 'Output' }).focus();
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#compile-status')).toHaveText('Done');
  await page.keyboard.press('Alt+Shift+A');
  await expect(page.getByRole('tab', { name: 'ASM' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('document actions support context click, keyboard rename, and delete confirmation', async ({
  page,
}) => {
  await page.goto('/');
  const source = await page.evaluate(() => window.PPG.getCurrentCode());
  await page
    .getByRole('link', { name: 'demo', exact: true })
    .click({ button: 'right' });
  const rename = page.getByRole('button', { name: 'Rename', exact: true });
  await expect(rename).toBeFocused();
  await expect(page.locator('#delete-doc-modal')).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('dialog', { name: 'Rename document' }),
  ).toBeVisible();
  await expect(page.locator('#new-doc-name')).toHaveValue('demo');
  await page.locator('#new-doc-name').fill('renamed');
  await page
    .getByRole('dialog', { name: 'Rename document' })
    .getByRole('button', { name: 'Rename' })
    .click();
  await expect(page.locator('#active-document-name')).toHaveText('renamed');
  expect(await page.evaluate(() => window.PPG.getCurrentCode())).toBe(source);
  await page.waitForFunction(
    () => JSON.parse(localStorage.ppgDocuments)[0].name === 'renamed',
  );
  const actions = page.getByRole('button', { name: 'Actions for renamed' });
  await expect(actions).toBeFocused();
  await page.keyboard.press('Enter');
  await page
    .locator('.document-actions')
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(page.locator('#delete-doc-modal')).toBeVisible();
  await page
    .locator('#delete-doc-modal')
    .getByRole('button', { name: 'Cancel' })
    .click();
  await expect(
    page.getByRole('link', { name: 'renamed', exact: true }),
  ).toBeVisible();
});

test('listing numbers stay pinned and result search finds literal text and copies the listing', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1100, height: 780 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Dock output right' }).click();
  await page.locator('#compile-lst').click();
  const listing = page.locator('.compiler-output-lst');
  await expect(listing).not.toBeEmpty();
  const scroller = page.locator('#panel-lst .scroller');
  const gutter = page.locator('#panel-lst .output-gutter');
  await expect(gutter).toBeVisible();
  const lines = (await listing.textContent()).replace(/\n$/, '').split('\n');
  const numbers = (await gutter.textContent()).split('\n');
  expect(numbers).toEqual(lines.map((_, index) => String(index + 1)));
  expect(
    await gutter.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  const initial = await gutter.boundingBox();
  await scroller.evaluate((element) => {
    element.scrollLeft = 160;
  });
  expect(await scroller.evaluate((element) => element.scrollLeft)).toBe(160);
  expect((await gutter.boundingBox()).x).toBe(initial.x);

  await page.getByRole('tabpanel', { name: 'LST' }).focus();
  await page.keyboard.press('Control+f');
  const query = page.getByRole('searchbox', { name: 'Find in result' });
  await query.fill('ITEMS[5]');
  await expect(page.locator('#result-match-count')).toHaveText('1 / 1');
  expect(
    await scroller.evaluate((element) => element.scrollTop),
  ).toBeGreaterThan(0);
  await query.fill('#file');
  const count = page.locator('#result-match-count');
  await expect(count).toHaveText(/^1 \/ \d+$/);
  await query.press('Enter');
  await expect(count).toHaveText(/^2 \/ \d+$/);
  await query.press('Shift+Enter');
  await expect(count).toHaveText(/^1 \/ \d+$/);
  await query.press('Escape');
  await expect(
    page.getByRole('button', { name: 'Find', exact: true }),
  ).toBeFocused();
  await page.getByRole('button', { name: 'Copy result' }).click();
  await expect(page.locator('#copy-result-status')).toHaveText('Result copied');
  expect(
    (await page.evaluate(() => navigator.clipboard.readText())) ===
      (await listing.textContent()),
  ).toBe(true);
});

test('copying Macros uses the source displayed at the current step', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const source = await page.evaluate(() => window.PPG.getCurrentCode());
  await page.locator('#compile-macros').click();
  const copy = page.getByRole('button', { name: 'Copy result' });
  await copy.click();
  await expect(page.locator('#copy-result-status')).toHaveText('Result copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    source,
  );
  await page.getByRole('button', { name: 'Next macro step' }).click();
  await copy.click();
  await expect(page.locator('#copy-result-status')).toHaveText('Result copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).not.toBe(
    source,
  );
});

test('Macros uses a full-height Results view when the workspace is too short', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 230 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Compiler outputs' }).click();
  await page.getByRole('button', { name: 'Show macro expansions' }).click();
  await expect(page.getByRole('tab', { name: 'Macros' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('button', { name: 'Expand output' }).click();
  const results = page.getByRole('dialog', { name: 'Results' });
  await expect(results).toHaveAttribute('aria-modal', 'true');
  const listing = page.locator('#panel-macros .scroller');
  expect((await listing.boundingBox()).height).toBeGreaterThanOrEqual(70);
  await expect(
    page.getByRole('button', { name: 'Next macro step' }),
  ).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole('button', { name: 'Back to editor' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(results).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Expand output' }),
  ).toBeFocused();
  await expect(
    page.getByRole('textbox', { name: 'Pawn source code' }),
  ).toBeVisible();
});

test('Find keeps its match on refocus and tab changes while a late compile stays in the background', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Worker = window.Worker;
    window.Worker = function (url, options) {
      const worker = new Worker(url, options);
      if (url === '/js/pawn-compiler-worker.js') {
        const post = worker.postMessage.bind(worker);
        worker.postMessage = (data) => {
          if (data.mode === 1) window.releaseListing = () => post(data);
          else post(data);
        };
      }
      return worker;
    };
  });
  await page.goto('/');
  await page.locator('#run').click();
  await expect(page.locator('#compile-status')).toHaveText('Done');
  await page.locator('#compile-lst').click();
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  const query = page.getByRole('searchbox', { name: 'Find in result' });
  await query.fill('items');
  await query.press('Enter');
  const count = page.locator('#result-match-count');
  await expect(count).toHaveText('2 / 5');
  await page.evaluate(() => window.releaseListing());
  const listingTab = page.getByRole('tab', { name: 'LST' });
  await expect(listingTab).toHaveAttribute('aria-description', 'New result');
  const outputTab = page.getByRole('tab', { name: 'Output' });
  await expect(outputTab).toHaveAttribute('aria-selected', 'true');
  await expect(query).toBeFocused();
  await query.press('Control+f');
  await expect(count).toHaveText('2 / 5');

  await listingTab.click();
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(query).toHaveValue('');
  await query.fill('ITEMS[5]');
  await expect(count).toHaveText('1 / 1');
  await outputTab.click();
  await expect(query).toHaveValue('items');
  await expect(count).toHaveText('2 / 5');
  await listingTab.click();
  await expect(query).toHaveValue('ITEMS[5]');
});

test('Ctrl+F on the collapsed right rail opens Find and keeps the current match', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Dock output right' }).click();
  await page.locator('#run').click();
  await expect(page.locator('#compile-status')).toHaveText('Done');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  const query = page.getByRole('searchbox', { name: 'Find in result' });
  await query.fill('items');
  await query.press('Enter');
  await page.getByRole('button', { name: 'Collapse output' }).click();
  await page.keyboard.press('Control+f');
  await expect(query).toBeFocused();
  await expect(query).toHaveValue('items');
  await expect(page.locator('#result-match-count')).toHaveText('2 / 5');
});

test('the document picker filters and switches files while the desktop sidebar is hidden', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (localStorage.ppgDocuments) return;
    localStorage.ppgDocuments = JSON.stringify(
      Array.from({ length: 40 }, (_, index) => ({
        uid: index + 1,
        name: 'Document ' + (index + 1),
        value: 'main() { /* ' + (index + 1) + ' */ }',
      })),
    );
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Toggle sidebar' }).click();
  await expect(page.locator('.sidebar')).toBeHidden();
  const trigger = page.getByRole('button', { name: 'Switch document' });
  await trigger.click();
  const filter = page.getByRole('searchbox', { name: 'Filter documents' });
  await expect(filter).toBeFocused();
  await filter.fill('missing');
  await expect(page.getByText('No matching documents.')).toBeVisible();
  await filter.fill('document 3');
  await filter.press('ArrowDown');
  await expect(
    page.getByRole('button', { name: 'Document 3', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(
    page.getByRole('button', { name: 'Document 30', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#active-document-name')).toHaveText('Document 30');
  await expect(
    page.getByRole('textbox', { name: 'Pawn source code' }),
  ).toBeFocused();
  await expect(page.locator('.sidebar')).toBeHidden();
  await trigger.click();
  await expect(filter).toBeFocused();
  await filter.press('Escape');
  await expect(trigger).toBeFocused();
});

test('open.mp services exposes the same links and keyboard behavior on desktop and mobile', async ({
  page,
}) => {
  const trigger = page.getByRole('button', { name: 'open.mp services' });
  const menu = page.getByRole('navigation', { name: 'open.mp services' });
  const destinations = [
    ['Main website', 'https://open.mp/'],
    ['Documentation', 'https://open.mp/docs'],
    ['Server browser', 'https://open.mp/servers'],
    ['Packages', 'https://packages.open.mp/'],
    ['Pawn Playground', 'https://code.open.mp/'],
    ['Model Viewer', 'https://models.open.mp/'],
    ['Forum', 'https://forum.open.mp/'],
  ];
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(menu).toBeInViewport({ ratio: 1 });
    const links = menu.getByRole('link');
    await expect(links).toHaveCount(destinations.length);
    for (const [index, [label, url]] of destinations.entries()) {
      const link = links.nth(index);
      await expect(link).toHaveAccessibleName(label);
      await expect(link).toHaveAttribute('href', url);
      await expect(link).toBeFocused();
      if (index < destinations.length - 1) await link.press('Tab');
    }
    await expect(
      menu.getByRole('link', { name: 'Pawn Playground' }),
    ).toHaveAttribute('aria-current', 'location');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(menu).toBeHidden();

    await trigger.press('ArrowUp');
    await expect(links.last()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(links.nth(destinations.length - 2)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(links.last()).toBeFocused();
    await page.keyboard.press('Escape');

    await trigger.click();
    await page.locator('.app-brand').click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await trigger.click();
    await page.keyboard.press('Shift+Tab');
    await expect(trigger).toBeFocused();
    await links.last().focus();
    await page.keyboard.press('Tab');
    await expect(menu).toBeHidden();
  }

  await trigger.click();
  await expect(menu.getByRole('link', { name: 'Main website' })).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(trigger).toBeFocused();
  await expect(menu).toBeHidden();

  await page.goto('/embed');
  await expect(trigger).toHaveCount(0);
});

test('the Share icon renders without the icon font', async ({ page }) => {
  await page.route('**/vendor/bootstrap-icons.css', (route) => route.abort());
  await page.goto('/');
  const share = page.getByRole('button', { name: 'Share code via link' });
  const icon = share.locator('svg');
  await expect(icon).toBeVisible();
  const box = await icon.boundingBox();
  expect(box.width).toBe(14);
  expect(box.height).toBe(14);
  await expect(icon.locator('path')).toHaveCSS(
    'fill',
    await share.evaluate((button) => getComputedStyle(button).color),
  );
});

test('the topbar keeps Share and services together and preserves focus across layouts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 939, height: 800 });
  await page.goto('/');
  const navbar = page.locator('.app-navbar');
  const run = page.getByRole('button', { name: 'Run', exact: true });
  const share = page.getByRole('button', { name: 'Share code via link' });
  const service = page.getByRole('button', { name: 'open.mp services' });
  const brandService = navbar
    .locator(':scope > .toolbar-right')
    .getByRole('button', { name: 'open.mp services' });
  await expect(brandService).toBeVisible();
  const stacked = await page.locator('.editor').boundingBox();
  const stackedRun = await run.boundingBox();
  expect(stackedRun.y).toBeGreaterThan((await navbar.boundingBox()).height);
  expect((await service.boundingBox()).y).toBe((await share.boundingBox()).y);
  const stackedShare = await share.boundingBox();
  expect(stackedShare.y + stackedShare.height).toBeLessThan(stackedRun.y);
  await run.focus();
  await page.setViewportSize({ width: 940, height: 800 });
  await expect(
    navbar.getByRole('button', { name: 'Run', exact: true }),
  ).toBeFocused();
  expect(
    (await page.locator('.editor').boundingBox()).height - stacked.height,
  ).toBeGreaterThanOrEqual(40);
  await expect(share).toHaveText('');
  await expect(service).toBeInViewport({ ratio: 1 });
  expect((await run.boundingBox()).height).toBe(stackedRun.height);
  const macros = await page.locator('#compile-macros').boundingBox();
  expect(macros.x + macros.width).toBeLessThan((await share.boundingBox()).x);
  await page.setViewportSize({ width: 1080, height: 800 });
  await expect(
    navbar.getByRole('button', { name: 'Run', exact: true }),
  ).toBeFocused();
  await expect(service).toBeInViewport({ ratio: 1 });
  expect(
    (await share.boundingBox()).x + (await share.boundingBox()).width,
  ).toBeLessThan((await service.boundingBox()).x);
  await page.setViewportSize({ width: 375, height: 844 });
  await expect(run).toBeFocused();
  await expect(share).toBeInViewport({ ratio: 1 });
  await expect(brandService).toBeVisible();
  await service.focus();
  await page.setViewportSize({ width: 821, height: 800 });
  await expect(brandService).toBeFocused();
  await page.setViewportSize({ width: 940, height: 800 });
  await expect(
    page
      .locator('.toolbar-right')
      .getByRole('button', { name: 'open.mp services' }),
  ).toBeFocused();
  await page.setViewportSize({ width: 939, height: 800 });
  await expect(brandService).toBeFocused();
  await expect(share).toBeInViewport({ ratio: 1 });
  await expect(service).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 480, height: 844 });
  await page.setViewportSize({ width: 390, height: 800 });
  const outputs = page.getByRole('button', { name: 'Compiler outputs' });
  await expect(outputs).toBeInViewport({ ratio: 1 });
  await expect(share).toBeInViewport({ ratio: 1 });
  expect((await share.boundingBox()).y).toBeLessThan(
    (await outputs.boundingBox()).y,
  );
});

test('the narrow toolbar keeps Share above the compiler outputs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto('/');
  await page.addStyleTag({
    content:
      '@media (max-width: 340px) { .toolbar .toolbar-btn { letter-spacing: 1.5px; } }',
  });
  const outputs = page.getByRole('button', { name: 'Compiler outputs' });
  const menu = page.locator('#compiler-actions');
  const share = page.getByRole('button', { name: 'Share code via link' });
  const navbar = page.locator('.app-navbar');

  for (const width of [320, 375, 389, 390, 480]) {
    await page.setViewportSize({ width, height: 650 });
    await expect(
      navbar.getByRole('button', { name: 'Share code via link' }),
    ).toBeVisible();
    await expect(share).toBeInViewport({ ratio: 1 });
    for (const button of [
      page.getByRole('button', { name: 'Toggle sidebar' }),
      page.getByRole('button', { name: 'Run', exact: true }),
      page.getByRole('button', { name: 'Compile', exact: true }),
      outputs,
    ]) {
      await expect(button).toBeInViewport({ ratio: 1 });
      if (width < 390) {
        const box = await button.boundingBox();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
      }
    }
    await outputs.press('ArrowDown');
    await expect(menu).toBeInViewport({ ratio: 1 });
    const actions = menu.getByRole('button');
    await expect(actions).toHaveText(['LST', 'ASM', 'Macros']);
    await expect(actions.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(outputs).toBeFocused();
  }

  await share.focus();
  await page.setViewportSize({ width: 940, height: 650 });
  await expect(page.locator('.app-navbar .toolbar')).toBeVisible();
  await expect(share).toBeFocused();
  await page.setViewportSize({ width: 320, height: 650 });
  await expect(page.locator('.app-navbar + .toolbar')).toBeVisible();
  await expect(share).toBeFocused();

  await page.addStyleTag({
    content: '.toolbar .toolbar-btn { letter-spacing: 4px; }',
  });
  const run = page.getByRole('button', { name: 'Run', exact: true });
  expect((await outputs.boundingBox()).y).toBeGreaterThan(
    (await run.boundingBox()).y,
  );
  await expect(outputs).toBeInViewport({ ratio: 1 });
  await outputs.press('ArrowDown');
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole('button').first()).toBeFocused();
});

test('Shortcuts keeps key combinations together on desktop and scrolls on short phones', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Shortcuts' });
  await trigger.click();
  const menu = page.locator('.shortcut-list');
  await expect(menu).toHaveCSS('width', '400px');
  const rows = await menu
    .locator('dt, dd')
    .evaluateAll((list) =>
      list.map((row) => row.getBoundingClientRect().height),
    );
  expect(new Set(rows).size).toBe(1);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.setViewportSize({ width: 320, height: 230 });
  await trigger.click();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu).toBeFocused();
  await page.keyboard.press('ArrowDown');
  expect(await menu.evaluate((element) => element.scrollTop)).toBeGreaterThan(
    0,
  );
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByText('Find in results')).toBeInViewport({
    ratio: 0.98,
  });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Editor settings' }).click();
  const settings = page.locator('.editor-settings .dropdown-menu');
  await expect(settings).toBeInViewport({ ratio: 1 });
  const sublime = settings.getByRole('button', { name: 'Sublime' });
  await sublime.scrollIntoViewIfNeeded();
  await sublime.click();
  await expect(
    page.getByRole('button', { name: 'Editor settings' }),
  ).toBeFocused();
});

test('a short phone keeps the shared document name visible with both contextual actions', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 230 },
    serviceWorkers: 'block',
  });
  try {
    const page = await context.newPage();
    await page.route('**/api/share/compact-actions', (route) =>
      route.fulfill({
        json: { code: ['main() {', '  unknown_function();', '}'].join('\n') },
      }),
    );
    await page.goto(baseURL + '/s/compact-actions');
    const filename = page.getByRole('button', {
      name: 'Shared snippet',
      exact: true,
    });
    await expect(filename).toBeVisible();
    await page.locator('#compile').click();
    await expect(page.locator('#compile-status')).toHaveText('1 error');
    await page.getByRole('tab', { name: /Build/ }).click();
    const diagnostic = page.getByRole('button', {
      name: /Shared snippet:2.*unknown_function/,
    });
    await diagnostic.click();
    expect(
      await filename.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    const actions = page.getByRole('button', { name: 'Document actions' });
    await expect(actions).toBeInViewport({ ratio: 1 });
    await actions.click();
    const save = page.getByRole('button', { name: 'Save copy' });
    await expect(save).toBeVisible();
    await page.setViewportSize({ width: 650, height: 230 });
    await expect(save).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.getByRole('button', { name: 'Dock output right' }).click();
    await expect(actions).toBeVisible();
    const desktopFilename = page.locator('#active-document-name');
    expect(
      await desktopFilename.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await page.getByRole('button', { name: 'Collapse output' }).click();
    await page.setViewportSize({ width: 390, height: 230 });
    expect(
      await filename.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await actions.click();
    await page.getByRole('button', { name: 'Back to diagnostic' }).click();
    await expect(diagnostic).toBeFocused();
    await page.getByText('Raw log', { exact: true }).click();
    await expect(page.locator('.compiler-output')).toContainText('/input.p(2)');
  } finally {
    await context.close();
  }
});

test('unread markers leave result tab widths unchanged in the narrow right dock', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 780 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Dock output right' }).click();
  await page.getByRole('separator', { name: 'Resize output' }).focus();
  await page.keyboard.press('Home');
  await page.evaluate(() =>
    window.PPG.setCurrentCode('main() { unknown_function(); }'),
  );
  await page.locator('#compile').click();
  await expect(page.locator('#compile-status')).toHaveText('1 error');
  const strip = page.locator('.output-tabs');
  const dimensions = () =>
    strip.evaluate((element) => [element.clientWidth, element.scrollWidth]);
  const before = await dimensions();
  await strip
    .locator('[role="tab"]')
    .evaluateAll((tabs) =>
      tabs.forEach((tab) => tab.classList.add('result-unread')),
    );
  expect(await dimensions()).toEqual(before);
  await expect(page.getByRole('tab', { name: 'Macros' })).toBeInViewport({
    ratio: 1,
  });
});

test('new document submission waits for the dialog and starts with a minimal runnable file', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const demo = await page.evaluate(() => window.PPG.getCurrentCode());
  const transition = await page.addStyleTag({
    content:
      '#new-doc-modal.fade .modal-dialog { transition-duration: 1s !important; }',
  });
  const newDocument = page.getByRole('link', { name: 'New document' });
  const dialog = page.getByRole('dialog', { name: 'New document' });
  const name = page.getByRole('textbox', { name: 'Document name' });
  await newDocument.click();
  await expect(dialog).toBeVisible();
  await name.fill('minimal');
  await name.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#active-document-name')).toHaveText('minimal');
  await expect(
    page.getByRole('textbox', { name: 'Pawn source code' }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.PPG.getCurrentCode())).toBe(
    'main() {\n}\n',
  );
  await page.locator('#run').click();
  await expect(page.locator('#compile-status')).toHaveText('Done');

  await transition.evaluate((style) => style.remove());
  await newDocument.click();
  await expect(name).toBeFocused();
  await page.getByLabel('Start with').selectOption('demo');
  await name.fill('example copy');
  await name.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#active-document-name')).toHaveText(
    'example copy',
  );
  expect(await page.evaluate(() => window.PPG.getCurrentCode())).toBe(demo);
});

test('closing a shared preview returns to the saved document and the workspace URL', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    await page.route('**/api/share/close-preview-test', (route) =>
      route.fulfill({ json: { code: simpleProgram } }),
    );
    await page.goto(baseURL + '/s/close-preview-test');
    await expect(page.locator('#active-document-name')).toHaveText(
      'Shared snippet',
    );
    await page.evaluate(() =>
      window.PPG.setCurrentCode('main() { /* temporary edit */ }'),
    );
    const actions = page.getByRole('button', {
      name: 'Actions for Shared snippet',
    });
    const dialog = page.getByRole('dialog', { name: 'Close preview' });
    await actions.click();
    await page.getByRole('button', { name: 'Close preview' }).click();
    await expect(dialog).toContainText(
      'Any unsaved edits to this preview will be lost.',
    );
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/s\/close-preview-test$/);
    expect(await page.evaluate(() => window.PPG.getCurrentCode())).toContain(
      'temporary edit',
    );
    await actions.click();
    await page.getByRole('button', { name: 'Close preview' }).click();
    await dialog.getByRole('button', { name: 'Close preview' }).click();
    await expect(page).toHaveURL(baseURL + '/');
    await expect(page.locator('#active-document-name')).toHaveText('demo');
    await page.reload();
    await expect(page.locator('#active-document-name')).toHaveText('demo');
    await expect(
      page.getByRole('link', { name: 'Shared snippet' }),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});
