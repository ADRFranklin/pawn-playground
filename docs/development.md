# Development checks

Install Go from `go.mod`, Node.js 22.13 or newer in the 22.x line, and Task. Install the pinned Go formatter and linter, then build the frontend and install the Chromium version in the package lockfile.

```sh
task tools:go
task editor
npx playwright install chromium
```

Put Go's binary directory on `PATH` before using the quality commands. On Linux CI, install Chromium's system dependencies with `npx playwright install --with-deps chromium`. To use an installed Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

| Command | What it does |
| --- | --- |
| `task fmt` | Formats handwritten Go and frontend sources. |
| `task fmt:check` | Checks both formatters without writing source. |
| `task lint` | Runs golangci-lint and ESLint. |
| `task test` | Builds assets, runs JavaScript tests, and runs Go tests with race detection. |
| `task test:browser` | Runs the Chromium suite, including real WASM and cross-origin embed tests. |
| `task check` | Runs formatting checks, lint, SDK declaration checks, Go vet and build, and all tests. |

The Go formatter uses gofumpt and goimports through the pinned golangci-lint version. ESLint checks correctness and Prettier formats JavaScript, declarations, CSS, and HTML. Follow the guides linked in [AGENTS.md](../AGENTS.md) for decisions the tooling does not enforce.

`npm run build` generates editor and SDK bundles, vendor files, icons, and the full-app service worker from handwritten files. The generated Emscripten glue, WASM binaries, and include data come from the existing Earthly compiler build. Maintain their source under `patches/`. Review generated changes separately when rebuilding the compiler.
