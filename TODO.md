# TODO

## Repo and release setup

- [ ] Hide or remove the Template Info section of `README.md`.
- [ ] Fill in the tested Platform.Bible version in `.github/assets/release-body.md`.
- [ ] ptx2pdf's own license may matter if PTXprint is bundled (see below).

## Bundling PTXprint

- [ ] Bundle the PTXprint program inside the released extension, and add a dev setup step (for example `npm run fetch-ptxprint`) that downloads a pinned version into a git-ignored folder. ptx2pdf CI only publishes the Inno Setup installer (Windows) and a DMG (macOS) to software.sil.org; there is no portable zip yet.
- [ ] `PTXprint.exe` is built windowed (`console=False` in `ptxprint.spec`), so it probably writes nothing to stdout. Read progress and errors from `--logfile` instead (written only when `-l` is given).
- [ ] A bad command line makes the windowed `PTXprint.exe` show its usage text in a dialog, which blocks the run until someone closes it. Add a time limit (`-to` for XeTeX, plus our own for the whole process).
- [ ] PTXprint 3.1.13 bug, blocks the first Print on any project (written up in `docs/ptxprint-issues.md`): the first headless run writes a new `shared/ptxprint/Default/ptxprint.cfg` with `<option> = None` for every `[texpert]` setting, because `TeXpert.saveConfig` (`python/lib/ptxprint/texpert.py`) only treats `None` as "not set" for checkbox options. The next step writes `\TextBorderMode=None` into the `.tex`, and XeTeX stops with "Missing number" (exit code 1). Fix in ptx2pdf. Removing the `= None` lines from the config is a manual workaround.
- [ ] Confirmed by a hand run on WEB 3JN: the PDF is `<project>/local/ptxprint/<folder>_<config>_<books>_ptxp.pdf` (here `WEB_Default_3JN_ptxp.pdf`). A `..._ptxp.prepress.pdf` is written beside it.

## Project folder lookup

- [ ] Ask the Paratext engineering contact for a supported API that gives a project's folder on disk (core has `ProjectDetails.HomeDirectory` in C#, but nothing exposes it to extensions). Then remove `public/helpers/find-project-folder.js`, which scans the folders itself and copies core's folder rules.
- [ ] Report to paranext-core: `createProcess.fork` always fails in the extension host with `process._linkedBinding is not allowed in extensions`. Electron's `fork` wrapper calls `process._linkedBinding`, which `extension-sandbox.util.ts` blocks. We work around it with `spawn` of `process.execPath` and `ELECTRON_RUN_AS_NODE=1`, which breaks if packaged builds turn off Electron's RunAsNode fuse.
- [ ] PTXprint bug: `python/lib/ptxprint/project.py` looks for `_projectById`, but Paratext's folder is `_projectsById`. Projects stored there are not found by name. Fix in ptx2pdf, or always pass `-p <root>/_projectsById` for those projects (the helper already returns that root).
- [ ] Unsaved editor changes are not in the project folder. Decide whether Create PDF saves first.

## Export panel

- [ ] Progress shows PTXprint's last log line. Check it reads well for a whole Bible, or map log lines to steps.
- [ ] Project › Export or print › PDF reuses the project's export panel and docks it to the right of the editor. Check this holds when the user has moved the tab, or opens it from a second editor.
- [ ] Only the Mini view level's settings are in the panel (page size, base font size, two columns, vertical rule, body font). Higher levels list PTXprint's tabs with a "not in Paratext yet" note.
- [ ] A configuration with no `ptxprint.cfg` yet shows PTXprint's defaults read-only until its first PDF; settings are not written before PTXprint has fitted the configuration. Check with the PTXprint team that this is right.
- [ ] Templates are a removable group in the Configuration list, pending the APM's decision.
- [ ] PTXprint still writes its working files (`.tex`, logs, picture lists) under `local/ptxprint/<config>/` in the project. Only the PDF is moved out, into the panel's temp folder (`%TEMP%\ptxprint-paratext-10\<web view id>`), which is deleted when the panel closes and when the extension starts. Save a copy… is how to keep it.
- [ ] Save a copy… uses the OS dialog from a separate process: PowerShell and Windows Forms on Windows (`public/helpers/save-dialog.ps1`), `osascript` on macOS and `zenity` on Linux. macOS and Linux are untested. It is not modal to the Paratext window. Ask the platform team for a papi Save As dialog, then use that instead.
- [ ] Open PDF and Print… hand the PDF to the computer's PDF program (`public/helpers/open-file.ps1` on Windows). Print… falls back to opening the PDF when the program has no Print verb. Untested on macOS and Linux.
- [ ] Switching books in the editor does not make a new PDF (a whole book can take a minute). The panel dims the old PDF and offers "Create PDF of <book>" or "Keep showing <book>".
- [ ] The PDF goes to the web view as one base64 string. Check that a whole-Bible PDF (tens of MB) still works, or send it in pieces.
- [ ] Book names are English (`Canon.bookIdToEnglishName`). Use the project's localized book names once the panel can read them.
- [ ] Translate the panel's strings (English only in `contributions/localizedStrings.json`). RTL layout is not checked.
- [ ] Add zoom to the PDF pane.
- [ ] PTXprint runs with `-R 1` (one XeTeX pass, like its Quick Run). A configuration's first PDF, or the first after a settings change, can have pictures or notes not yet settled; the next PDF settles them. Decide whether a final, fully settled PDF needs its own button.
- [ ] Add a Cancel button. Make sure no PTXprint process stays open when Paratext closes.
