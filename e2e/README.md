# End-to-end test

`export-pdf.spec.ts` does what a translator does: it opens the sample WEB project in the Scripture editor at Ruth 1:1, chooses Project › Export or print › PDF…, and chooses Create PDF. Then it changes the page size to A4 in one column, saves, makes the PDF again, and closes the panel.

## How the PDF is judged

Not by comparing it to a saved copy: that breaks on every PTXprint, XeTeX or font update, and PDFs carry dates and IDs that change each run. `pdf-checks.ts` reads facts from the PDF with pdf.js, and the test checks each against what a useful print of Ruth must be:

| Check                | Passes when                                                                  |
| -------------------- | ---------------------------------------------------------------------------- |
| Page size            | Every page is the configuration's size, to 0.5 mm (A5, then A4)              |
| Page count           | In a range for Ruth: catches blank and runaway output                        |
| Text in order        | At least 99% of the words of Ruth, read from the project's own SFM, in order |
| First and last verse | Ruth 1:1 and 4:22 are there                                                  |
| Fonts                | Charis SIL is used, and no character came out as U+FFFD                      |
| Columns              | Most pages have lines starting near the middle (two columns), or do not      |
| The panel            | It says "Created …", and shows one page image per page of the PDF            |

On a PDF from the sample project all 2,461 words of Ruth are found in order; the same PDF scores 0% against John. Nothing here catches a PDF that is right but looks bad, so the test attaches both PDFs and the panel's page images to its report for a person to look at.

`pdf-checks.test.ts` tests the checks themselves on small PDFs written by hand, with `npm test`.

## Running it

It needs:

- paranext-core installed and built beside this repo (or at `PARANEXT_CORE_DIR`), as for `npm run dev`
- the extension built: `npm run build`
- PTXprint: on Windows the installed `PTXprint.exe`; elsewhere `ptxprint` on the `PATH`
- the fonts the sample project uses: Charis SIL and Ezra SIL
- Platform.Bible not running: the test starts its own, and only one can hold the app's ports

Then `npm run test:e2e`. The first run builds core's main and preload bundles, its renderer and its bundled extensions, so it takes several minutes.

The app runs in development, and loads its window from port 1212. The test serves core's built renderer there, not core's dev server, which also runs webpack watchers that take more memory than a CI runner has; a dev server already running is used as it is. With a Debug build of core's C# (`dotnet build c-sharp/ParanextDataProvider.csproj`), the app runs it without `dotnet watch`, for the same reason. It runs the app with a profile, project folder and temp folder of its own, and deletes them after. It sets a few settings in core's `dev-appdata/data/settings.json` so the first-run wizard stays away, and puts the file back after; a run that was killed puts it back at the start of the next run. Its output is in `e2e/test-results`, `e2e/playwright-report` (with the PDFs and page images) and `e2e/logs`.

## In CI

`.github/workflows/e2e.yml` runs it on Ubuntu for pull requests that change the extension, and by hand. It tests against paranext-core's `main` and PTXprint from a ptx2pdf release tag (`PTX2PDF_TAG`). The PDFs, page images and a Playwright trace are in the run's `e2e-results` artifact. See `docs/ptxprint-issues.md` for what installing PTXprint on Linux needs.
