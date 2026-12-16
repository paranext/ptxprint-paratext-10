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
 * Where PTXprint writes the PDF. PTXprint cannot report this, so it is built from PTXprint's naming
 * rule: `<project>/local/ptxprint/<prj>_<config>_<books>_ptxp.pdf`. A single chapter (`-b "JHN 3"`)
 * gets the same name as its whole book.
 */
function getPdfPath(projectFolder: ProjectFolder, config: string, book: string) {
  return joinPath(
    projectFolder.projectPath,
    'local',
    'ptxprint',
    `${projectFolder.folderName}_${config}_${book}_ptxp.pdf`,
  );
}

/** Start PTXprint with no user interface on one book and wait for it to exit. */
async function spawnPtxprint(args: string[]): Promise<number | null> {
  const ptxprintPath = await getPtxprintPath();
  logger.info(`PTXprint: running ${ptxprintPath} ${args.map((arg) => `"${arg}"`).join(' ')}`);
  const child = getCreateProcess().spawn(getExecutionToken(), ptxprintPath, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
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

async function readLogTail(logFile: string): Promise<string[]> {
  try {
    return await readFileTail(logFile, LOG_TAIL_LINES);
  } catch (error) {
    return [`Could not read the log: ${error}`];
  }
}

/** Where one print run keeps its files: a folder of its own and a base name for its files */
export type RunFiles = { folder: string; baseName: string };

/**
 * Print a book, or one chapter of it, with PTXprint and return the result. The log is written to
 * the run's folder, and the PDF is moved there out of the project, so the preview session can
 * delete both when it ends. Exit codes are in ptx2pdf's `docs/documentation/exitcodes.md`.
 */
export async function printBook(
  projectFolder: ProjectFolder,
  { book, chapter, config }: Pick<PrintRequest, 'book' | 'chapter' | 'config'>,
  runFiles: RunFiles,
): Promise<PrintResult> {
  const books = chapter ? `${book} ${chapter}` : book;
  const printed = { book, chapter, config };
  // PTXprint's default log file is relative to its working folder, which the platform sets to the
  // extension folder, so always give an absolute path.
  const logFile = joinPath(runFiles.folder, `${runFiles.baseName}.log`);
  const args = [
    '-P',
    '-q',
    // PTXprint writes the --logfile only when a log level is given
    '-l',
    'INFO',
    '-p',
    projectFolder.projectsRoot,
    '-c',
    config,
    '-b',
    books,
    '--logfile',
    logFile,
    projectFolder.folderName,
  ];

  let exitCode: number | null;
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
  logger.info(`PTXprint: ${projectFolder.folderName} ${books} exited with code ${exitCode}`);

  const madePdf = exitCode === 0 || exitCode === 3 || exitCode === 5;
  if (!madePdf) {
    const messages: Record<number, string> = {
      1: 'PTXprint could not make a PDF.',
      4: 'Typesetting finished, but the PDF could not be written. This is often a font problem.',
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
    await moveFile(getPdfPath(projectFolder, config, book), pdfPath);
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
    // PTXprint's own name for the PDF, with the chapter added when there is one
    pdfName: `${projectFolder.folderName}_${config}_${book}${chapter ? `_${chapter}` : ''}_ptxp.pdf`,
  };
}
