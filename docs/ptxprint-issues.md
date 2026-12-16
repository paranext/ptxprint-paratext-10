# PTXprint issues found while building the Paratext 10 extension

Notes to discuss with the PTXprint developers. Found with PTXprint 3.1.13 on Windows, running headless (`-P`) on the WEB sample project in Paratext 10.

## 1. First headless run writes a broken config

The first Print on a project fails with exit code 1 and no PDF.

**To reproduce**

1. Use a project with no `shared/ptxprint/` folder.
2. Run:

   ```
   PTXprint.exe -P -q -l INFO -p "<projects folder>" -b 3JN --logfile "<log>" WEB
   ```

3. PTXprint creates `shared/ptxprint/Default/ptxprint.cfg`. Its `[texpert]` section has a line `<option> = None` for every TeXpert option (77 lines here).
4. The generated `.tex` contains `\TextBorderMode=None`. XeTeX stops:

   ```
   ! Missing number, treated as zero.
   l.482 \TextBorderMode=N
                          one
   ```

Removing the `= None` lines from `ptxprint.cfg` makes the next run succeed (exit code 0, PDF written).

**Cause** (`python/lib/ptxprint/texpert.py`, `TeXpert.saveConfig`)

With no GUI, `view.get(n)` returns `None` for the TeXpert widgets. `saveConfig` turns `None` into the default only for checkbox options (`c_`). For spinner (`s_`) and combo box (`fcb_`) options, `None != default` is true, so it saves the text `None`. On the next load, `loadConfig` reads `"None"` back as the value, and `generateTeX` writes `\TextBorderMode=None`.

**Possible fix:** in `saveConfig`, skip any option whose value is `None`, as `generateTeX` already does.

## 2. Projects in `_projectsById` are not found

`python/lib/ptxprint/project.py` (`ProjectList.addTreedir`) looks for a `_projectById` folder. Paratext's folder is `_projectsById` (`projectsByIdDirName` in ParatextData; Paratext 10 mirrors it in `c-sharp/Projects/LocalParatextProjects.cs`). So PTXprint never looks inside it. The extension can work around this by passing `-p <projects folder>/_projectsById`.

## 3. Headless use from another program

These are not bugs, but they affect running PTXprint from the extension:

- `--logfile` is written only when `-l <level>` is also given.
- `PTXprint.exe` is built without a console (`console=False` in `ptxprint.spec`), so it writes nothing to stdout or stderr.
- A bad command line shows the usage text in a dialog box. The process waits until someone closes it, so a caller sees a hang rather than an error. With `-P`, could command-line errors go to the log and the exit code instead?
- Is there a way to ask PTXprint for the path of the PDF it wrote, rather than building `<project>/local/ptxprint/<prj>_<config>_<books>_ptxp.pdf` by hand?
- If the `--logfile` folder does not exist, PTXprint stops with an "Unhandled exception in script" dialog (`FileNotFoundError` from `open(args.logfile, "w")` in `python/lib/ptxprint/main.py`, `_main`, about line 381), even with `-P`. The process waits until someone closes the dialog. The extension now makes the folder first. Could PTXprint make the folder, or fall back to its default log and carry on?

## 4. An error message about non-Latin text crashes PTXprint

When typesetting fails, PTXprint prints the end of XeTeX's log (`runjob.py`, `done_job`, through `view.py`'s `doError`). `main.py` always calls `attach_console()`, which attaches to the console of the process that started PTXprint, if it has one, and reopens stdout on `CONOUT$` in the Windows code page. When the log holds text that code page cannot write (here Syriac, in the WEB sample's GEN), `print` raises `UnicodeEncodeError` (`encodings/cp1252.py`). The traceback replaces the real error in the log. Seen when Paratext 10 is started from a terminal, as in development.

- Could `attach_console()` open `CONOUT$` with `encoding="utf-8", errors="replace"`?
- In `main.py`, frozen builds set `sys.stdio = StreamLogger(...)`. `sys.stdio` looks like a typo for `sys.stdout`; with it fixed, these messages would go to the log.
- The extension now starts PTXprint with `PYTHONUTF8=1` and `PYTHONIOENCODING=utf-8`, which helps only if the frozen build reads those variables. It also reads XeTeX's own log (`local/ptxprint/<config>/<prj>_<config>_<books>_ptxp.log`) for the first `! ` line, so the user sees the real error either way.
