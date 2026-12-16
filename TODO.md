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
- [ ] Unsaved editor changes are not in the project folder. Decide whether Print saves first.

## Preview tab

- [ ] Show live progress while PTXprint runs (for example by reading the end of the log file every second). It only says "Printing with PTXprint..." for now.
- [ ] Print reuses the project's preview tab and docks it to the right of the editor. Check this holds when the user has moved the tab, or opens Print from a second editor.
- [ ] The Layout list shows the project's PTXprint configurations. There is no way yet to make or change one in Paratext; that needs the PTXprint program.
- [ ] PTXprint still writes its working files (`.tex`, logs, picture lists) under `local/ptxprint/<config>/` in the project. Only the PDF is moved out, into the preview session's temp folder (`%TEMP%\ptxprint-paratext-10\<web view id>`), which is deleted when the preview closes and when the extension starts.
- [ ] Save PDF uses the OS dialog from a separate process: PowerShell and Windows Forms on Windows (`public/helpers/save-dialog.ps1`), `osascript` on macOS and `zenity` on Linux. macOS and Linux are untested. It is not modal to the Paratext window. Ask the platform team for a papi Save As dialog, then use that instead.
- [ ] Switching books in the editor does not reprint (a whole book can take a minute). The preview says it shows another book and waits for Print. Revisit once prints are faster.
- [ ] The PDF goes to the web view as one base64 string. Check that a whole-Bible PDF (tens of MB) still works, or send it in pieces.
- [ ] Localize the preview's strings and the tab title.
- [ ] Add zoom, and print the PDF to a printer from the preview (open question for Martin).
- [ ] Add a Cancel button. Make sure no PTXprint process stays open when Paratext closes.
