# Development checks

Use the Go version in `go.mod`, a Node.js version allowed by `package.json`, and Task. Add Go’s binary directory to `PATH` (`GOBIN` if set, otherwise `$(go env GOPATH)/bin`).

```sh
task tools:go
task editor
npx playwright install chromium
task check
```

On Linux, use `npx playwright install --with-deps chromium` if browser libraries are missing. To use an existing Chromium binary, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

| Command | What it does |
| --- | --- |
| `task fmt` | Formats handwritten Go and frontend files. |
| `task fmt:check` | Checks formatting. |
| `task lint` | Runs golangci-lint and ESLint. |
| `task test` | Runs JavaScript unit tests and Go race tests. |
| `task test:browser` | Runs the Chromium tests. |
| `task check` | Runs all checks, including SDK types, Go vet, and the Go build. |

`npm run build` generates web assets. Update the compiler sources through `patches/` and rebuild the Emscripten assets with `earthly +compiler-wasm`.
