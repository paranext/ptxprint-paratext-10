import papi, { logger } from '@papi/backend';
import type { PrintRequest, PrintResult } from 'ptxprint';
import {
  getCreateProcess,
  getExecutionToken,
  isWindows,
  joinPath,
  makeFolder,
  moveFile,
  ProjectFolder,
  readFileTail,
  readFileTailAndTime,
} from './node-helpers';

const LOG_TAIL_LINES = 20;

/** The PTXprint program to run: the setting if set, otherwise the platform default. */
export async function getPtxprintPath(): Promise<string> {
  const configured = (await papi.settings.get('ptxprint.ptxprintPath')).trim();
  if (configured) return configured;
  // TODO: use the PTXprint bundled with the extension (see TODO.md)
  return isWindows() ? 'C:\\Program Files\\PTXprint\\PTXprint.exe' : 'ptxprint';
}

/**
 * PTXprint's name for the PDF of some books: `<prj>_<config>_<books>_ptxp.pdf`, where `<books>` is
 * the book, or `<first>-<last>` for several (`baseTeXPDFnames` in ptx2pdf's `view.py`). A range of
 * chapters or verses gets the same name as its whole book.
 */
function getPtxprintPdfName(projectFolder: ProjectFolder, config: string, books: string[]) {
  const bookPart = books.length > 1 ? `${books[0]}-${books[books.length - 1]}` : books[0];
  return `${projectFolder.folderName}_${config}_${bookPart}_ptxp.pdf`;
}

/** Where PTXprint writes the PDF. PTXprint cannot report this, so it is built from its naming rule. */
function getPdfPath(projectFolder: ProjectFolder, config: string, books: string[]) {
  return joinPath(
    projectFolder.projectPath,
    'local',
    'ptxprint',
    getPtxprintPdfName(projectFolder, config, books),
  );
}

/** Start PTXprint with no user interface and wait for it to exit. */
async function spawnPtxprint(args: string[]): Promise<number | null> {
  const ptxprintPath = await getPtxprintPath();
  logger.info(`PTXprint: running ${ptxprintPath} ${args.map((arg) => `"${arg}"`).join(' ')}`);
  const child = getCreateProcess().spawn(getExecutionToken(), ptxprintPath, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    // PTXprint attaches to the console of the process that started it, if there is one (as when
    // Platform.Bible runs from a terminal), and writes its errors there. In the Windows code page
    // that write fails on most non-Latin text, and the failure hides the real error. Python's UTF-8
    // mode writes them as UTF-8.
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
  });
  child.stdin.end();
  // PTXprint.exe on Windows has no console and writes nothing here, but other builds may. Read the
  // streams so a full pipe cannot block it.
  child.stdout.resume();
  child.stderr.resume();
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
}

/** Lines of XeTeX's log read to find where typesetting stopped */
const TEX_LOG_TAIL_LINES = 200;

/**
 * Where XeTeX stopped, from the log PTXprint keeps for the run in the project:
 * `local/ptxprint/<config>/<prj>_<config>_<books>_ptxp.log`. XeTeX starts an error with `! `, then
 * shows the input it was reading.
 *
 * @param startedAt When the run started, in milliseconds since 1970. An older log is ignored.
 * @returns The error and the lines after it, or `undefined` if this run's log has no error
 */
export async function readTexError(
  projectFolder: ProjectFolder,
  config: string,
  books: string[],
  startedAt: number,
) {
  const texLog = joinPath(
    projectFolder.projectPath,
    'local',
    'ptxprint',
    config,
    getPtxprintPdfName(projectFolder, config, books).replace(/\.pdf$/, '.log'),
  );
  let lines: string[];
  try {
    const tail = await readFileTailAndTime(texLog, TEX_LOG_TAIL_LINES);
    // A log from an earlier run means XeTeX did not run this time
    if (tail.modified < startedAt) return undefined;
    lines = tail.lines;
  } catch {
    return undefined;
  }
  const start = lines.findIndex((line) => line.startsWith('! '));
  if (start < 0) return undefined;
  return { error: lines[start].slice(2).trim(), context: lines.slice(start, start + 6), texLog };
}

export async function readLogTail(logFile: string): Promise<string[]> {
  try {
    return await readFileTail(logFile, LOG_TAIL_LINES);
  } catch (error) {
    return [`Could not read the log: ${error}`];
  }
}

/** Where one print run keeps its files: a folder of its own and a base name for its files */
export type RunFiles = { folder: string; baseName: string };

/**
 * Print books, or a range of chapters or verses of one book, with PTXprint and return the result.
 * The log is written to the run's folder, and the PDF is moved there out of the project, so the
 * preview session can delete both when it ends. Exit codes are in ptx2pdf's
 * `docs/documentation/exitcodes.md`.
 */
export async function printBooks(
  projectFolder: ProjectFolder,
  { books, range, config }: Pick<PrintRequest, 'books' | 'range' | 'config'>,
  runFiles: RunFiles,
): Promise<PrintResult> {
  // PTXprint takes a space-separated book list, or one book and its range (`RUT 2-3`, `RUT 1:3-5`)
  const bookList = range && books.length === 1 ? `${books[0]} ${range}` : books.join(' ');
  const printed = { books, range, config };
  // PTXprint's default log file is relative to its working folder, which the platform sets to the
  // extension folder, so always give an absolute path.
  const logFile = joinPath(runFiles.folder, `${runFiles.baseName}.log`);
  const args = [
    '-P',
    '-q',
    // PTXprint writes the --logfile only when a log level is given
    '-l',
    'INFO',
    // One XeTeX pass, as PTXprint's Quick Run does (it still allows a second for margin notes).
    // Later passes only settle pictures, notes and page references, and a later run starts from
    // what this one worked out, so a draft is quicker and the next PDF settles the layout.
    '-R',
    '1',
    '-p',
    projectFolder.projectsRoot,
    '-c',
    config,
    '-b',
    bookList,
    '--logfile',
    logFile,
    projectFolder.folderName,
  ];

  let exitCode: number | null;
  // Coarse file times can round down, so allow a little earlier
  const startedAt = Date.now() - 2000;
  try {
    // PTXprint does not make the log file's folder, and stops with an error dialog if it is missing
    await makeFolder(runFiles.folder);
    exitCode = await spawnPtxprint(args);
  } catch (error) {
    return {
      ...printed,
      status: 'error',
      message: `Could not start PTXprint: ${error}. Check the "PTXprint program" setting.`,
      logFile,
      logTail: [],
    };
  }
  logger.info(`PTXprint: ${projectFolder.folderName} ${bookList} exited with code ${exitCode}`);

  const madePdf = exitCode === 0 || exitCode === 3 || exitCode === 5;
  if (!madePdf) {
    const messages: Record<number, string> = {
      1: 'PTXprint stopped before typesetting, without giving a reason. A setting in the configuration may be one it cannot use; Reset it from the … menu to try its defaults.',
      4: 'Typesetting finished, but the PDF could not be written. This is often a font problem.',
    };
    const texError = await readTexError(projectFolder, config, books, startedAt);
    if (texError)
      return {
        ...printed,
        status: 'error',
        message: `Typesetting stopped at a problem in the text: ${texError.error}`,
        exitCode,
        logFile: texError.texLog,
        logTail: texError.context,
      };
    return {
      ...printed,
      status: 'error',
      message:
        (typeof exitCode === 'number' && messages[exitCode]) ||
        `PTXprint stopped with exit code ${exitCode}.`,
      exitCode,
      logFile,
      logTail: await readLogTail(logFile),
    };
  }

  const pdfPath = joinPath(runFiles.folder, `${runFiles.baseName}.pdf`);
  try {
    await moveFile(getPdfPath(projectFolder, config, books), pdfPath);
  } catch (error) {
    return {
      ...printed,
      status: 'error',
      message: `PTXprint finished, but the PDF could not be read: ${error}`,
      exitCode,
      logFile,
      logTail: await readLogTail(logFile),
    };
  }
  return {
    ...printed,
    status: exitCode === 3 ? 'warning' : 'success',
    message:
      exitCode === 3
        ? 'The PDF was made, but a later processing step failed. Check the log.'
        : 'The PDF was made.',
    exitCode,
    logFile,
    logTail: exitCode === 3 ? await readLogTail(logFile) : [],
    pdfPath,
    // PTXprint's own name for the PDF, with the range added when there is one
    pdfName: range
      ? getPtxprintPdfName(projectFolder, config, books).replace(
          /_ptxp\.pdf$/,
          `_${range.replace(/[^\w-]/g, '.')}_ptxp.pdf`,
        )
      : getPtxprintPdfName(projectFolder, config, books),
  };
}
