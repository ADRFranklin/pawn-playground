# Embed Pawn Playground

Use the hosted ES module to show editable or read-only examples that compile and run in the reader’s browser. Keep the Pawn source with your website. The pilot allows frames on `https://open.mp`, `https://packages.open.mp`, and `https://forum.open.mp`.

## Runnable, compile-only, and editable examples

```html
<div id="hello"></div>
<div id="compile"></div>
<div id="editable"></div>
<button id="theme" type="button">Dark theme</button>
<button id="replace" type="button">Replace example</button>
<button id="open" type="button">Open in Playground</button>
<button id="remove" type="button">Remove examples</button>
<p id="playground-status" role="status"></p>

<script type="module">
  import {embed, open} from "https://code.open.mp/v1/embed.js";

  const code = '#include <console>\nmain() { print("Hello from Pawn!"); }';
  const status = document.getElementById("playground-status");
  const report = error => { status.textContent = error.message; };

  const hello = embed("#hello", {code, filename: "hello.pwn", clipboard: true});
  const compile = embed("#compile", {code, actions: "compile"});
  const editable = embed("#editable", {
    code,
    editable: true,
    onExecution(event) {
      if (event.state === "finished") status.textContent = event.outcome;
    }
  });

  Promise.all([hello.ready, compile.ready, editable.ready]).catch(report);
  document.getElementById("theme").onclick = () => editable.setTheme("dark").catch(report);
  document.getElementById("replace").onclick = () =>
    editable.setSource("main() {}", "replacement.pwn").catch(report);
  document.getElementById("open").onclick = () => open({code, filename: "hello.pwn"}).catch(report);
  document.getElementById("remove").onclick = () => {
    for (const instance of [hello, compile, editable]) instance.dispose();
  };
</script>
```

## Options and lifecycle

| Option | Default |
|---|---|
| `code` | Required string, up to 64 KiB of UTF-8 |
| `filename` | Optional single-line label, up to 128 characters |
| `editable` | `false` |
| `lineNumbers` | `true` |
| `actions` | `run`. Also accepts `compile` and `both`. |
| `theme` | `auto` follows the OS preference. Use `light` or `dark` to match a site theme. |
| `showOutput` | `false`. Results open as needed. |
| `height` | 320 pixels. Set an integer from 160 through 1200. The frame is responsive in width and scrolls internally. |
| `title` | Pawn Playground, with the filename when supplied |
| `clipboard` | `false`. Set `true` to delegate clipboard writing to the iframe. |
| `onExecution` | Optional callback receiving `state` and `action`. Finished events also include `outcome`. |

`embed()` accepts a selector or a connected HTML element. It appends one frame to the container. An invalid selector, missing element, invalid configuration, or duplicate frame throws synchronously. Use a dedicated container and keep the static source outside it if you want a fallback.

`ready` resolves after the iframe acknowledges initialization. It rejects on setup failure, disposal, or a 20-second deadline. `setTheme(theme)` and `setSource(code, filename?)` wait for readiness and resolve when their update is acknowledged. Updates have a 10-second deadline. Theme changes preserve edits. Source replacement sets the new Reset baseline, clears prior results, and cancels active execution. Omit the filename to clear the label. Call `dispose()` before removing an example. It removes the frame and rejects outstanding updates. Repeated disposal is safe.

Execution starts when the reader uses the iframe controls. The event callback receives no source or output.

## Lazy activation

Keep a static code preview visible, then call `embed()` when its mount point approaches the viewport. The SDK’s readiness deadline starts when you call it. Keep the preview if setup fails.

```html
<pre id="preview"><code>main() {}</code></pre>
<div id="interactive"></div>
<script type="module">
  import {embed} from "https://code.open.mp/v1/embed.js";

  const preview = document.getElementById("preview");
  let playground;
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    playground = embed("#interactive", {code: preview.textContent});
    playground.ready.then(() => { preview.hidden = true; }).catch(console.error);
  }, {rootMargin: "200px"});
  observer.observe(preview);

  // Call both from your route or component cleanup.
  // observer.disconnect();
  // playground?.dispose();
</script>
```

## Direct iframe and full Playground links

Use `embedURL({code, filename, theme, actions, editable, lineNumbers, showOutput})` to generate a small fragment URL for a static iframe. For example:

```html
<iframe title="Pawn example"
  src="https://code.open.mp/embed#v1:eyJjb2RlIjoibWFpbigpIHt9IiwiZmlsZW5hbWUiOiJleGFtcGxlLnB3biJ9"
  sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
  allow="clipboard-write" width="600" height="320"></iframe>
```

The generated URL budget is 2,048 characters. Use managed `embed()` for larger examples. Call `open({code, filename})` directly from a click handler to open a small example as an unsaved preview. It rejects oversized URLs before opening a window. For larger examples up to the source limit, use **Open in Playground** inside the embed, which also transfers current inline edits.

## Hosting and TypeScript

Allow `https://code.open.mp` in the host page’s CSP `script-src` for module imports and `frame-src` for embeds. The module and declarations are publicly readable across origins. Frame permissions still follow the pilot allowlist. Clipboard delegation and popups depend on browser support and host policy. This release has been tested in Chromium.

The ES module lives at `/v1/embed.js` and its declarations at `/v1/embed.d.ts`. The URL identifies the public major version. Compatible fixes may update the module at that URL. It is cacheable for five minutes and must then be revalidated.

For TypeScript projects that cannot resolve types for URL imports automatically, download [embed.d.ts](https://code.open.mp/v1/embed.d.ts) to `types/pawn-playground.d.ts` and add this mapping to `compilerOptions.paths` in `tsconfig.json`:

```json
{
  "https://code.open.mp/v1/embed.js": ["./types/pawn-playground.d.ts"]
}
```

```ts
import {embed, type EmbedInstance, type ExecutionEvent} from "https://code.open.mp/v1/embed.js";

function mountExample(container: HTMLElement): EmbedInstance {
  const onExecution = (event: ExecutionEvent) => {
    if (event.state === "finished") console.log(event.outcome);
  };
  const instance = embed(container, {code: "main() {}", onExecution});
  void instance.ready.catch(console.error);
  return instance;
}
```

[Low-level protocol reference](embed-protocol.md)
