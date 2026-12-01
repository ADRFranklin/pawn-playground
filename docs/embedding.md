# Embed Pawn Playground

Use the hosted SDK to add browser-based Pawn examples to a page. The pilot allows frames on `https://open.mp`, `https://packages.open.mp`, and `https://forum.open.mp`.

## Quick start

```html
<div id="pawn-example"></div>
<p id="pawn-status" role="status"></p>

<script type="module">
  import { embed } from 'https://code.open.mp/v1/embed.js';

  const example = embed('#pawn-example', {
    code: '#include <console>\nmain() { print("Hello from Pawn!"); }',
    filename: 'hello.pwn',
  });

  example.ready.catch((error) => {
    document.querySelector('#pawn-status').textContent = error.message;
  });
</script>
```

Add `editable: true` to allow edits. Use `actions: 'compile'` for compile-only examples or `actions: 'both'` to show both controls. Execution starts when the reader uses a control.

## Options

| Option | Default or limit |
| --- | --- |
| `code` | Required. Up to 64 KiB of UTF-8 source. |
| `filename` | Optional single-line label, up to 128 characters. |
| `editable` | `false` |
| `lineNumbers` | `true` |
| `actions` | `'run'`. Also accepts `'compile'` and `'both'`. |
| `theme` | `'auto'` follows the OS. Also accepts `'light'` and `'dark'`. |
| `showOutput` | `false`. Results open as needed. |

Managed embeds also accept these options.

| Option | Default or limit |
| --- | --- |
| `height` | 320 pixels. Accepts integers from 160 to 1200. |
| `title` | Pawn Playground, with the filename when supplied. |
| `clipboard` | `false`. Set to `true` to delegate clipboard writing. |
| `onExecution` | Optional callback. Receives `state` and `action`, plus `outcome` on completion. |

## Updating and removing an embed

`embed(target, options)` accepts a selector or a connected HTML element. Invalid input or an occupied mount throws synchronously. Use a dedicated mount for each example.

| Member | Behaviour |
| --- | --- |
| `ready` | Resolves after initialization. Rejects on failure, disposal, or a 20-second timeout. |
| `setTheme(theme)` | Changes the theme and preserves edits. |
| `setSource(code, filename?)` | Replaces the source and Reset baseline, clears results, and cancels active execution. Omit the filename to clear the label. |
| `dispose()` | Removes the iframe and rejects pending updates. Safe to call more than once. |

Updates wait for readiness and have 10 seconds to receive an acknowledgement after sending. Execution events contain only status metadata.

For pages with several examples, keep a static preview outside each mount. Use an `IntersectionObserver` to call `embed()` near the viewport, and hide the preview only after `ready` resolves. Disconnect the observer and dispose of the embed when the page or component is removed.

## Direct iframes and opening the full Playground

Use `embedURL(options)` with the core options to generate a direct iframe URL of up to 2,048 characters. Use managed `embed()` for larger examples.

```html
<iframe
  title="Pawn example"
  src="https://code.open.mp/embed#v1:eyJjb2RlIjoibWFpbigpIHt9IiwiZmlsZW5hbWUiOiJleGFtcGxlLnB3biJ9"
  sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
  width="600"
  height="320"
></iframe>
```

Add `allow="clipboard-write"` if you want to delegate clipboard writing. Call `open({ code, filename })` from a click handler to open a small example as an unsaved preview. For larger source or current inline edits, use **Open in Playground** inside the embed.

## Hosting and TypeScript

If your site uses a Content Security Policy, allow `https://code.open.mp` in `script-src` for module imports and `frame-src` for the iframe. The SDK and type declarations support cross-origin requests. Frames follow the pilot allowlist above.

If TypeScript cannot resolve URL imports, download the declarations to `types/pawn-playground.d.ts` and add this entry under `compilerOptions.paths` in `tsconfig.json`. [Download embed.d.ts](https://code.open.mp/v1/embed.d.ts)

```json
{
  "https://code.open.mp/v1/embed.js": ["./types/pawn-playground.d.ts"]
}
```

[Low-level protocol reference](embed-protocol.md)
