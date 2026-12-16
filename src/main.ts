import papi, { logger } from '@papi/backend';
import type {
  ExecutionActivationContext,
  IWebViewProvider,
  OpenWebViewOptions,
  SavedWebViewDefinition,
  ScrollGroupScrRef,
  SingleMethodDocumentation,
  WebViewDefinition,
} from '@papi/core';
import { getErrorMessage, newGuid } from 'platform-bible-utils';
import type {
  ConfigSettings,
  Layout,
  LockResult,
  MiniSettings,
  PrintRequest,
  PrintResult,
  PrintRunStatus,
} from 'ptxprint';
import { fontValues, needsProjectFont, toCfgValues, toConfigSettings } from './config-settings';
import {
  copyFile,
  createPtxprintConfig,
  deletePtxprintConfig,
  findProjectFolder,
  getTempDir,
  initializeNodeHelpers,
  joinPath,
  listInstalledFonts,
  listPtxprintConfigs,
  listPtxprintTemplates,
  lockPtxprintConfig,
  openFile,
  readFileBase64,
  readProjectDefaultFont,
  readPtxprintConfig,
  removePaths,
  resetPtxprintConfig,
  showSavePdfDialog,
  writePtxprintConfig,
} from './node-helpers';
import { getPtxprintPath, printBooks, readLogTail, RunFiles } from './ptxprint';
import exportWebView from './export.web-view?inline';
import tailwindStyles from './tailwind.css?inline';

const EXPORT_WEB_VIEW_TYPE = 'ptxprint.export';
const DEFAULT_CONFIG = 'Default';
const TITLE_KEY = '%ptxprint_export_tabTitle%';

/** How long `getPrintStatus` waits for a run to finish before answering `running` */
const STATUS_WAIT_MS = 10_000;

/** A print run. Its PDF and log are in its session's temp folder. */
type PrintRun = {
  sessionId: string;
  files: RunFiles;
  result: Promise<PrintResult>;
};

/**
 * Print runs by run ID. A print session is one export web view: when it prints again its earlier
 * runs are deleted, and when it closes all its files are. The web view holds only the run ID.
 */
const printRuns = new Map<string, PrintRun>();

/** Run IDs of each session, by session ID (the export web view's ID) */
const sessions = new Map<string, string[]>();

let tempRootPromise: Promise<string> | undefined;

/** This extension's temp folder. Each session has a folder in it. */
function getTempRoot(): Promise<string> {
  tempRootPromise ??= getTempDir().then((tempDir) => joinPath(tempDir, 'ptxprint-paratext-10'));
  return tempRootPromise;
}

/**
 * Deletes what earlier runs of the app left in the temp folder (after a crash, say). Prints wait
 * for it, so it cannot delete a new run's files.
 */
let startupCleanup: Promise<void> = Promise.resolve();

/** Delete a run's files once it has finished, and forget it */
async function discardRun(runId: string) {
  const run = printRuns.get(runId);
  if (!run) return;
  printRuns.delete(runId);
  await run.result;
  const { folder, baseName } = run.files;
  await removePaths(joinPath(folder, `${baseName}.pdf`), joinPath(folder, `${baseName}.log`));
}

/** End a print session: forget its runs and delete its folder */
async function endSession(sessionId: string) {
  const runIds = sessions.get(sessionId) ?? [];
  sessions.delete(sessionId);
  const finishing = runIds.map((runId) => printRuns.get(runId)?.result);
  runIds.forEach((runId) => printRuns.delete(runId));
  await Promise.all(finishing);
  await removePaths(joinPath(await getTempRoot(), sessionId));
  logger.debug(`PTXprint: ended print session ${sessionId}`);
}

/**
 * The last job queued for each project. Prints and configuration changes of one project run one at
 * a time, because they read and write the same files.
 */
const lastJobByProject = new Map<string, Promise<unknown>>();

/** Run `job` after the project's earlier jobs, whether they succeeded or not */
function queueForProject<T>(projectId: string, job: () => Promise<T>): Promise<T> {
  const previous = lastJobByProject.get(projectId) ?? Promise.resolve();
  const next = previous.then(job, job);
  lastJobByProject.set(
    projectId,
    next.catch(() => undefined),
  );
  return next;
}

/** What the export web view is opened with. Saved in its web view state. */
interface ExportOptions extends OpenWebViewOptions {
  projectId?: string;
  /** The editor's scroll group, so the panel knows which book the editor is on */
  scrollGroupScrRef?: ScrollGroupScrRef;
}

const exportWebViewProvider: IWebViewProvider = {
  async getWebView(
    savedWebView: SavedWebViewDefinition,
    openWebViewOptions: ExportOptions,
  ): Promise<WebViewDefinition | undefined> {
    if (savedWebView.webViewType !== EXPORT_WEB_VIEW_TYPE)
      throw new Error(
        `${EXPORT_WEB_VIEW_TYPE} provider received request to provide a ${savedWebView.webViewType} web view`,
      );
    const projectId = openWebViewOptions.projectId ?? savedWebView.projectId;
    const title = projectId
      ? await papi.localization.getLocalizedProjectTitle({ localizeKey: TITLE_KEY, projectId })
      : savedWebView.title;
    return {
      ...savedWebView,
      title: title ?? 'PTXprint',
      projectId,
      scrollGroupScrRef: openWebViewOptions.scrollGroupScrRef ?? savedWebView.scrollGroupScrRef,
      content: exportWebView,
      styles: tailwindStyles,
    };
  },
};

/** Resolve the project id and scroll group of the web view the menu item was chosen in */
async function getProjectFromWebView(
  webViewId: string | undefined,
): Promise<{ projectId: string; scrollGroupScrRef?: ScrollGroupScrRef } | undefined> {
  if (!webViewId) return undefined;
  const webViewDefinition = await papi.webViews.getOpenWebViewDefinition(webViewId);
  const projectId = webViewDefinition?.projectId;
  if (!projectId) return undefined;
  return { projectId, scrollGroupScrRef: webViewDefinition.scrollGroupScrRef };
}

/**
 * Give a configuration with no body font the project's default font, as PTXprint's window would.
 * Run headless, PTXprint stops without a PDF instead (see {@link needsProjectFont}).
 */
async function giveConfigProjectFont(projectPath: string, config: string) {
  const cfg = await readPtxprintConfig(projectPath, config);
  if (!needsProjectFont(config, cfg)) return;
  const font = await readProjectDefaultFont(projectPath);
  if (!font) return;
  if (!cfg.exists) await createPtxprintConfig(projectPath, config);
  await writePtxprintConfig(projectPath, config, fontValues(font));
  logger.info(`PTXprint: gave configuration ${config} the project's font, ${font}`);
}

/** Find the project folder, then print. Never rejects: failures become error results. */
async function runPrint(request: PrintRequest, files: RunFiles): Promise<PrintResult> {
  try {
    const projectFolder = await findProjectFolder(request.projectId);
    await giveConfigProjectFont(projectFolder.projectPath, request.config);
    return await printBooks(projectFolder, request, files);
  } catch (error) {
    logger.error(`PTXprint: printing ${JSON.stringify(request)} failed: ${getErrorMessage(error)}`);
    return {
      books: request.books,
      range: request.range,
      config: request.config,
      status: 'error',
      message: `Could not make the PDF: ${getErrorMessage(error)}`,
      logFile: '',
      logTail: [],
    };
  }
}

async function startPrint(request: PrintRequest): Promise<string> {
  // The session ID names a temp folder, so it must be a plain ID
  if (!/^[\w-]+$/.test(request.sessionId))
    throw new Error(`Not a valid print session ID: ${request.sessionId}`);
  if (!request.books.length || request.books.some((book) => !/^[A-Z0-9]{3}$/.test(book)))
    throw new Error(`Not a valid book list: ${request.books.join(' ')}`);
  if (request.range && (request.books.length !== 1 || !/^[\d:\-, ]+$/.test(request.range)))
    throw new Error(`Not a valid range: ${request.range}`);
  await startupCleanup;

  // A session shows one PDF at a time, so the earlier ones' files can go
  const earlierRunIds = sessions.get(request.sessionId) ?? [];
  earlierRunIds.forEach((runId) => {
    discardRun(runId).catch((error) =>
      logger.warn(`PTXprint: could not delete run ${runId}: ${getErrorMessage(error)}`),
    );
  });

  const runId = newGuid();
  const files: RunFiles = {
    folder: joinPath(await getTempRoot(), request.sessionId),
    baseName: runId,
  };
  const result = queueForProject(request.projectId, () => runPrint(request, files));
  printRuns.set(runId, { sessionId: request.sessionId, files, result });
  sessions.set(request.sessionId, [runId]);
  return runId;
}

async function getPrintStatus(runId: string): Promise<PrintRunStatus> {
  const run = printRuns.get(runId);
  if (!run) return { state: 'unknown' };
  let timer: number | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, STATUS_WAIT_MS);
  });
  const result = await Promise.race([run.result, timeout]);
  clearTimeout(timer);
  if (result) return { state: 'done', result };
  // Show PTXprint's latest log line while it works. The log may not exist yet.
  const logFile = joinPath(run.files.folder, `${run.files.baseName}.log`);
  const lastLines = await readLogTail(logFile).catch(() => []);
  const progress = lastLines.at(-1)?.replace(/^.*?(INFO|WARNING|ERROR)\s*[:-]?\s*/, '');
  return { state: 'running', progress: progress?.slice(0, 200) };
}

/** The finished result of a run that made a PDF, or an error saying why there is none */
async function getPdfResult(runId: string): Promise<PrintResult & { pdfPath: string }> {
  const run = printRuns.get(runId);
  if (!run) throw new Error('This PDF is no longer available. Create it again.');
  const result = await run.result;
  if (!result.pdfPath) throw new Error('This run did not make a PDF.');
  return { ...result, pdfPath: result.pdfPath };
}

async function getPdf(runId: string): Promise<string | undefined> {
  return readFileBase64((await getPdfResult(runId)).pdfPath);
}

async function savePdf(runId: string): Promise<string | undefined> {
  const { pdfPath, pdfName } = await getPdfResult(runId);
  const destination = await showSavePdfDialog(pdfName ?? 'print.pdf');
  if (!destination) return undefined;
  await copyFile(pdfPath, destination);
  logger.info(`PTXprint: saved ${pdfPath} to ${destination}`);
  return destination;
}

async function openPdf(runId: string): Promise<void> {
  await openFile((await getPdfResult(runId)).pdfPath, 'open');
}

async function printPdf(runId: string): Promise<void> {
  await openFile((await getPdfResult(runId)).pdfPath, 'print');
}

async function getLayouts(projectId: string): Promise<Layout[]> {
  let configs: string[] = [];
  try {
    configs = await listPtxprintConfigs((await findProjectFolder(projectId)).projectPath);
  } catch (error) {
    logger.warn(`PTXprint: could not list configurations of project ${projectId}: ${error}`);
  }
  let templates: Layout[] = [];
  try {
    templates = (await listPtxprintTemplates(await getPtxprintPath())).map((template) => ({
      ...template,
      kind: 'template',
    }));
  } catch (error) {
    logger.warn(`PTXprint: could not list PTXprint templates: ${error}`);
  }

  // PTXprint makes `Default` on the first print if it does not exist yet
  const configNames = [
    DEFAULT_CONFIG,
    ...configs.filter((config) => config !== DEFAULT_CONFIG).sort((a, b) => a.localeCompare(b)),
  ];
  const configLayouts: Layout[] = configNames.map((name) => ({
    id: name,
    // A configuration made from a template keeps the template's id; show the template's name
    name: templates.find((template) => template.id === name)?.name ?? name,
    kind: 'config',
    description: '',
  }));
  const newTemplates = templates
    .filter((template) => !configNames.includes(template.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...configLayouts, ...newTemplates];
}

async function getProjectPath(projectId: string) {
  return (await findProjectFolder(projectId)).projectPath;
}

async function getConfigSettings(projectId: string, config: string): Promise<ConfigSettings> {
  const { exists, values } = await readPtxprintConfig(await getProjectPath(projectId), config);
  return toConfigSettings(exists, values);
}

async function saveConfigSettings(
  projectId: string,
  config: string,
  settings: MiniSettings,
): Promise<void> {
  await queueForProject(projectId, async () => {
    const projectPath = await getProjectPath(projectId);
    const current = await readPtxprintConfig(projectPath, config);
    if (!current.exists)
      throw new Error(
        `The configuration ${config} has no settings yet. Create a PDF with it first.`,
      );
    const saved = toConfigSettings(true, current.values);
    if (saved.locked)
      throw new Error(`The configuration ${config} is locked. Unlock it to change its settings.`);
    await writePtxprintConfig(projectPath, config, toCfgValues(settings, saved.settings.bodyFont));
  });
  logger.info(`PTXprint: saved settings of ${config} in project ${projectId}`);
}

async function resetConfig(projectId: string, config: string): Promise<void> {
  await queueForProject(projectId, async () =>
    resetPtxprintConfig(await getProjectPath(projectId), config),
  );
}

async function deleteConfig(projectId: string, config: string): Promise<void> {
  if (config === DEFAULT_CONFIG) throw new Error('The Default configuration cannot be deleted.');
  await queueForProject(projectId, async () =>
    deletePtxprintConfig(await getProjectPath(projectId), config),
  );
}

async function lockConfig(
  projectId: string,
  config: string,
  password: string,
): Promise<LockResult> {
  if (config === DEFAULT_CONFIG) throw new Error('The Default configuration cannot be locked.');
  return queueForProject(projectId, async () =>
    lockPtxprintConfig(await getProjectPath(projectId), config, password),
  );
}

let fontsPromise: Promise<string[]> | undefined;

/** The installed fonts, listed once per session. A failed listing is tried again next time. */
function getFonts(): Promise<string[]> {
  fontsPromise ??= listInstalledFonts().catch((error) => {
    fontsPromise = undefined;
    throw error;
  });
  return fontsPromise;
}

async function exportPdf(webViewId?: string): Promise<string | undefined> {
  const project = await getProjectFromWebView(webViewId);
  if (!project) {
    logger.warn(`PTXprint: no project found for web view ${webViewId}`);
    return undefined;
  }
  const { projectId, scrollGroupScrRef } = project;
  const options: ExportOptions = { projectId, scrollGroupScrRef };
  // Open beside the editor the menu item was chosen in, reusing the project's panel if it is open.
  // The panel shares the editor's scroll group, so it knows the editor's book without being told.
  return papi.webViews.openWebView(
    EXPORT_WEB_VIEW_TYPE,
    { type: 'panel', direction: 'right', targetTabId: webViewId },
    { ...options, existingId: '?', existingProjectId: projectId },
  );
}

/** A command's documentation for the network: its summary, its string parameters and its result */
function describe(
  summary: string,
  params: [string, string][],
  result: string,
): SingleMethodDocumentation {
  return {
    method: {
      summary,
      params: params.map(([name, paramSummary]) => ({
        name,
        required: true,
        summary: paramSummary,
        schema: { type: 'string' },
      })),
      result: { name: 'return value', summary: result, schema: {} },
    },
  };
}

const PROJECT_ID: [string, string] = ['projectId', 'The project ID'];
const CONFIG: [string, string] = ['config', 'The PTXprint configuration name'];
const RUN_ID: [string, string] = ['runId', 'The run ID from ptxprint.startPrint'];

export async function activate(context: ExecutionActivationContext) {
  logger.debug('PTXprint is activating!');
  initializeNodeHelpers(context);

  // Nothing from an earlier run of the app is still on screen, so its temp files can all go
  startupCleanup = getTempRoot()
    .then((root) => removePaths(root))
    .catch((error) =>
      logger.warn(`PTXprint: could not delete old temp files: ${getErrorMessage(error)}`),
    );

  // Closing the export panel ends its print session and deletes its PDFs
  const closeSubscription = papi.webViews.onDidCloseWebView(({ webView }) => {
    if (webView.webViewType !== EXPORT_WEB_VIEW_TYPE) return;
    endSession(webView.id).catch((error) =>
      logger.warn(`PTXprint: could not end print session ${webView.id}: ${getErrorMessage(error)}`),
    );
  });

  const registrations = await Promise.all([
    papi.webViewProviders.registerWebViewProvider(EXPORT_WEB_VIEW_TYPE, exportWebViewProvider),
    papi.commands.registerCommand(
      'ptxprint.exportPdf',
      exportPdf,
      describe(
        'Open the PTXprint export panel beside a Scripture editor',
        [['webViewId', 'The ID of the web view the command was run from']],
        'The ID of the export web view, or undefined if no project was found',
      ),
    ),
    papi.commands.registerCommand(
      'ptxprint.getLayouts',
      getLayouts,
      describe(
        "List a project's PTXprint configurations and PTXprint's templates",
        [PROJECT_ID],
        'Configurations, Default first, then templates',
      ),
    ),
    papi.commands.registerCommand(
      'ptxprint.getConfigSettings',
      getConfigSettings,
      describe("Read a configuration's Mini-level settings", [PROJECT_ID, CONFIG], 'The settings'),
    ),
    papi.commands.registerCommand(
      'ptxprint.saveConfigSettings',
      saveConfigSettings,
      describe(
        "Save a configuration's Mini-level settings",
        [PROJECT_ID, CONFIG, ['settings', 'The settings']],
        'Nothing',
      ),
    ),
    papi.commands.registerCommand(
      'ptxprint.resetConfig',
      resetConfig,
      describe("Reset a configuration to PTXprint's defaults", [PROJECT_ID, CONFIG], 'Nothing'),
    ),
    papi.commands.registerCommand(
      'ptxprint.deleteConfig',
      deleteConfig,
      describe('Delete a configuration and its working files', [PROJECT_ID, CONFIG], 'Nothing'),
    ),
    papi.commands.registerCommand(
      'ptxprint.lockConfig',
      lockConfig,
      describe(
        'Lock or unlock a configuration with a password',
        [PROJECT_ID, CONFIG, ['password', 'The password']],
        'Whether it is locked, and whether the password was wrong',
      ),
    ),
    papi.commands.registerCommand(
      'ptxprint.getFonts',
      getFonts,
      describe('List the font families installed on this computer', [], 'Font family names'),
    ),
    papi.commands.registerCommand(
      'ptxprint.startPrint',
      startPrint,
      describe(
        'Start making a PDF with PTXprint',
        [['request', 'Project ID, books, optional range and configuration']],
        'The run ID, for ptxprint.getPrintStatus',
      ),
    ),
    papi.commands.registerCommand(
      'ptxprint.getPrintStatus',
      getPrintStatus,
      describe(
        'Get where a PTXprint run is up to, waiting a few seconds for it to finish',
        [RUN_ID],
        'running with progress, done with the result, or unknown',
      ),
    ),
    papi.commands.registerCommand(
      'ptxprint.getPdf',
      getPdf,
      describe("Get a PTXprint run's PDF, base64 encoded", [RUN_ID], 'The PDF, base64 encoded'),
    ),
    papi.commands.registerCommand(
      'ptxprint.savePdf',
      savePdf,
      describe(
        "Ask where to save a copy of a PTXprint run's PDF, and copy it there",
        [RUN_ID],
        'The saved path, or undefined if the user cancelled',
      ),
    ),
    papi.commands.registerCommand(
      'ptxprint.openPdf',
      openPdf,
      describe("Open a PTXprint run's PDF in the computer's PDF program", [RUN_ID], 'Nothing'),
    ),
    papi.commands.registerCommand(
      'ptxprint.printPdf',
      printPdf,
      describe(
        "Print a PTXprint run's PDF through the computer's PDF program",
        [RUN_ID],
        'Nothing',
      ),
    ),
  ]);

  context.registrations.add(...registrations, closeSubscription);
}

export async function deactivate() {
  logger.debug('PTXprint is deactivating!');
  return true;
}
