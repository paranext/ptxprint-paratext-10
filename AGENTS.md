# PTXprint for Paratext 10

A Platform.Bible extension that makes PDFs of a Paratext project with PTXprint, run headless. Read `PRODUCT.md` before changing what the user sees; open work is in `TODO.md`.

## Running and checking

- `../paranext-core` must be an installed, built paranext-core checkout; a junction to one works (`scripts/start-core.cjs` starts the core from the junction's real folder). Start the app with `npm run dev`, which also stops processes left from an earlier run.
- The app's log is `%APPDATA%\Electron\logs\main.log`. Extension messages carry the `[exth]` tag; ours start with `PTXprint:`.
- A change is done when `npx tsc --noEmit -p tsconfig.json` and `-p e2e/tsconfig.json`, `npm run lint`, `npm run format:check`, `npm test` and `npm run build` are all clean. CI runs format, lint and tests. Errors inside `../paranext-core/lib/*/dist` mean that checkout is not installed; they are not ours.

## Tests

Vitest, set up as in paranext-core's `extensions/`: tests sit beside the code as `*.test.ts`, and `vitest.config.ts` points `@papi/backend` at the stand-in in `__test-mocks__`. Helper scripts are tested by running them with Node on a project in a temp folder (`src/fs-helper.test.ts`).

The end-to-end test in `e2e/` (Playwright) launches the app with the extension, makes PDFs of Ruth from the sample WEB project through the Export PDF panel, and checks them by their content, not against a saved copy. Run it with `npm run test:e2e` after `npm run build`, with Platform.Bible closed; `e2e/README.md` says what it needs. CI runs it in `.github/workflows/e2e.yml`. Type-check its folder with `npx tsc --noEmit -p e2e/tsconfig.json`.

## The extension sandbox

The extension host has no `fs` and no `child_process.fork`. File and OS work goes through `public/helpers`: Node scripts run as `process.execPath` with `ELECTRON_RUN_AS_NODE=1`, and PowerShell scripts for dialogs, fonts and opening files. `src/node-helpers.ts` is the only caller; add a helper mode there rather than reaching for Node APIs in `src`. Test a helper by running it directly with `node public/helpers/<script> <mode> ...` on a copy of a project.

## PTXprint

- Its source is in `../ptx2pdf` (`python/lib/ptxprint`). The installed `PTXprint.exe` is a frozen build: it writes nothing to stdout, and a Python traceback goes to the `--logfile`.
- Headless quirks we found are in `docs/ptxprint-issues.md`; add new ones there.
- When a PDF fails, XeTeX's own error is in `<project>/local/ptxprint/<config>/<prj>_<config>_<books>_ptxp.log`, on the first line starting with `! `. PTXprint's `--logfile` often shows only a traceback or nothing.
- `ptxprint.cfg` keys are PTXprint's widget values (`modelmap.py`). A missing key and an empty one mean different things: an empty `document/fontregular` stops PTXprint without a PDF, a missing one makes it use the project's default font. Write the cfg only through the `fs-helper.js` modes, which keep every other line as it was.
- Running PTXprint writes into the project's `local/ptxprint` folder. Delete PDFs you make there while testing.

## Repo conventions

- Every string the panel shows is a key in `src/export/strings.ts` with English text in `contributions/localizedStrings.json`. Placeholders are `{name}`, filled with `formatReplacementString`.
- Lint bans `null` (use `undefined`; JSON `null` only at a helper boundary, with a disable comment) and requires destructured props in components.
- Files use LF line endings. Python's text-mode writes on Windows produce CRLF, so write with `newline=''` or normalise afterwards.
