import papi, { logger } from '@papi/backend';
import type {
  ExecutionActivationContext,
  IWebViewProvider,
  OpenWebViewOptions,
  SavedWebViewDefinition,
  ScrollGroupScrRef,
  WebViewDefinition,
} from '@papi/core';
import { getErrorMessage, newGuid, PlatformEventEmitter } from 'platform-bible-utils';
import type {
  Layout,
  PrintRequest,
  PrintRequestedEvent,
  PrintResult,
  PrintRunStatus,
} from 'ptxprint';
import {
  copyFile,
  findProjectFolder,
  getTempDir,
  initializeNodeHelpers,
  joinPath,
  listPtxprintConfigs,
  listPtxprintTemplates,
  readFileBase64,
  removePaths,
  showSavePdfDialog,
} from './node-helpers';
import { getPtxprintPath, printBook, RunFiles } from './ptxprint';
import previewWebView from './preview.web-view?inline';
import tailwindStyles from './tailwind.css?inline';

const PREVIEW_WEB_VIEW_TYPE = 'ptxprint.preview';
const DEFAULT_CONFIG = 'Default';

/** How long `getPrintStatus` waits for a run to finish before answering `running` */
const STATUS_WAIT_MS = 10_000;

/** A print run. Its PDF and log are in its session's temp folder. */
type PrintRun = {
  sessionId: string;
  files: RunFiles;
  result: Promise<PrintResult>;
};

/**
 * Print runs by run ID. A print session is one preview web view: when it prints again its earlier
 * runs are deleted, and when it closes all its files are. The preview holds only the run ID.
 */
const printRuns = new Map<string, PrintRun>();

/** Run IDs of each session, by session ID (the preview web view's ID) */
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
 * The last print queued for each project. Prints of one project run one at a time, because they
 * write the same files.
 */
const lastPrintByProject = new Map<string, Promise<unknown>>();

/** What the preview web view is opened with. Saved in its web view state. */
interface PreviewOptions extends OpenWebViewOptions {
  projectId?: string;
  book?: string;
  /** The chapter the editor was on, offered when printing one chapter */
  chapter?: number;
  title?: string;
  /** The editor's scroll group, so the preview knows which book the editor is on */
  scrollGroupScrRef?: ScrollGroupScrRef;
  /** Set when opened from Project > Print: the preview prints `book` once for this request */
  printRequestId?: string;
}

const previewWebViewProvider: IWebViewProvider = {
  async getWebView(
    savedWebView: SavedWebViewDefinition,
    openWebViewOptions: PreviewOptions,
  ): Promise<WebViewDefinition | undefined> {
    if (savedWebView.webViewType !== PREVIEW_WEB_VIEW_TYPE)
      throw new Error(
        `${PREVIEW_WEB_VIEW_TYPE} provider received request to provide a ${savedWebView.webViewType} web view`,
      );
    const { projectId, book, chapter, title, scrollGroupScrRef, printRequestId } =
      openWebViewOptions;
    // Opened from Project > Print: the preview prints this book once. An open preview gets the same
    // request through the `ptxprint.printRequested` event instead, because the platform does
    // not ask the provider again when it reuses a web view.
    const printRequest: Omit<PrintRequestedEvent, 'webViewId'> | undefined =
      printRequestId && book ? { requestId: printRequestId, book, chapter } : undefined;
    return {
      ...savedWebView,
      title: title ?? savedWebView.title ?? 'PTXprint',
      projectId: projectId ?? savedWebView.projectId,
      scrollGroupScrRef: scrollGroupScrRef ?? savedWebView.scrollGroupScrRef,
      content: previewWebView,
      styles: tailwindStyles,
      state: {
        ...savedWebView.state,
        ...(printRequest ? { printRequest } : {}),
      },
    };
  },
};

/** Resolve the project id and current verse of the web view the Print menu item was selected in. */
async function getProjectFromWebView(webViewId: string | undefined): Promise<
  | {
      projectId: string;
      book?: string;
      chapter?: number;
      scrollGroupScrRef?: ScrollGroupScrRef;
    }
  | undefined
> {
  if (!webViewId) return undefined;
  const webViewDefinition = await papi.webViews.getOpenWebViewDefinition(webViewId);
  const projectId = webViewDefinition?.projectId;
  if (!projectId) return undefined;

  const { scrollGroupScrRef } = webViewDefinition;
  const scrRef =
    typeof scrollGroupScrRef === 'number'
      ? await papi.scrollGroups.getScrRef(scrollGroupScrRef)
      : scrollGroupScrRef;
  return { projectId, book: scrRef?.book, chapter: scrRef?.chapterNum, scrollGroupScrRef };
}

/** Find the project folder, then print. Never rejects: failures become error results. */
async function runPrint(request: PrintRequest, files: RunFiles): Promise<PrintResult> {
  try {
    const projectFolder = await findProjectFolder(request.projectId);
    return await printBook(projectFolder, request, files);
  } catch (error) {
    logger.error(`PTXprint: printing ${JSON.stringify(request)} failed: ${getErrorMessage(error)}`);
    return {
      book: request.book,
      chapter: request.chapter,
      config: request.config,
      status: 'error',
      message: `Could not print: ${getErrorMessage(error)}`,
      logFile: '',
      logTail: [],
    };
  }
}

async function startPrint(request: PrintRequest): Promise<string> {
  // The session ID names a temp folder, so it must be a plain ID
  if (!/^[\w-]+$/.test(request.sessionId))
    throw new Error(`Not a valid print session ID: ${request.sessionId}`);
  await startupCleanup;

  // A session shows one print at a time, so the earlier ones' files can go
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
  const previous = lastPrintByProject.get(request.projectId) ?? Promise.resolve();
  const result = previous.then(() => runPrint(request, files));
  lastPrintByProject.set(request.projectId, result);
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
  return result ? { state: 'done', result } : { state: 'running' };
}

/** The finished result of a run that made a PDF, or an error saying why there is none */
async function getPdfResult(runId: string): Promise<PrintResult & { pdfPath: string }> {
  const run = printRuns.get(runId);
  if (!run) throw new Error('This print is no longer available. Print again.');
  const result = await run.result;
  if (!result.pdfPath) throw new Error('This print did not make a PDF.');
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

/** Tells an open preview to print. Set up in `activate`. */
let printRequestedEmitter: PlatformEventEmitter<PrintRequestedEvent> | undefined;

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

async function printProject(webViewId?: string): Promise<string | undefined> {
  const project = await getProjectFromWebView(webViewId);
  if (!project) {
    logger.warn(`PTXprint: no project found for web view ${webViewId}`);
    return undefined;
  }
  const { projectId, book, chapter, scrollGroupScrRef } = project;
  if (!book) {
    logger.warn(`PTXprint: could not tell which book is open in web view ${webViewId}`);
    return undefined;
  }

  const projectName =
    (await papi.projectDataProviders
      .get('platform.base', projectId)
      .then((pdp) => pdp.getSetting('platform.name'))
      .catch(() => undefined)) ?? projectId;
  const requestId = newGuid();
  const options: PreviewOptions = {
    projectId,
    book,
    chapter,
    title: `Print: ${projectName}`,
    scrollGroupScrRef,
    printRequestId: requestId,
  };
  // Open beside the editor Print was selected in, reusing the project's preview if it is open
  const previewId = await papi.webViews.openWebView(
    PREVIEW_WEB_VIEW_TYPE,
    { type: 'panel', direction: 'right', targetTabId: webViewId },
    { ...options, existingId: '?', existingProjectId: projectId },
  );
  // A reused preview did not get the options above, so tell it what to print. A new one ignores
  // this, because it has the same request ID in its state.
  if (previewId) printRequestedEmitter?.emit({ webViewId: previewId, requestId, book, chapter });
  return previewId;
}

export async function activate(context: ExecutionActivationContext) {
  logger.debug('PTXprint is activating!');
  initializeNodeHelpers(context);

  // Nothing from an earlier run of the app is still on screen, so its temp files can all go
  startupCleanup = getTempRoot()
    .then((root) => removePaths(root))
    .catch((error) =>
      logger.warn(`PTXprint: could not delete old temp files: ${getErrorMessage(error)}`),
    );

  const printRequestedEmitterPromise = papi.network.createNetworkEventEmitterAsync(
    'ptxprint.printRequested',
    {
      notification: {
        summary: 'Asks an open PTXprint preview to print a book',
        params: [],
      },
    },
  );

  // Closing a preview ends its print session
  const closeSubscription = papi.webViews.onDidCloseWebView(({ webView }) => {
    if (webView.webViewType !== PREVIEW_WEB_VIEW_TYPE) return;
    endSession(webView.id).catch((error) =>
      logger.warn(`PTXprint: could not end print session ${webView.id}: ${getErrorMessage(error)}`),
    );
  });

  const previewProviderPromise = papi.webViewProviders.registerWebViewProvider(
    PREVIEW_WEB_VIEW_TYPE,
    previewWebViewProvider,
  );

  const printProjectPromise = papi.commands.registerCommand('ptxprint.printProject', printProject, {
    method: {
      summary: 'Open a print preview for the project and book of a Scripture editor',
      params: [
        {
          name: 'webViewId',
          required: false,
          summary: 'The ID of the web view the command was run from',
          schema: { type: 'string' },
        },
      ],
      result: {
        name: 'return value',
        summary: 'The ID of the preview web view, or undefined if no project was found',
        schema: { type: ['string', 'null'] },
      },
    },
  });

  const getLayoutsPromise = papi.commands.registerCommand('ptxprint.getLayouts', getLayouts, {
    method: {
      summary: "List a project's PTXprint configurations and PTXprint's templates",
      params: [
        {
          name: 'projectId',
          required: true,
          summary: 'The project ID',
          schema: { type: 'string' },
        },
      ],
      result: {
        name: 'return value',
        summary: 'Configurations, Default first, then templates',
        schema: { type: 'array', items: { type: 'object' } },
      },
    },
  });

  const startPrintPromise = papi.commands.registerCommand('ptxprint.startPrint', startPrint, {
    method: {
      summary: 'Start printing a book or one chapter with PTXprint',
      params: [
        {
          name: 'request',
          required: true,
          summary: 'Project ID, book, optional chapter, and PTXprint configuration name',
          schema: { type: 'object' },
        },
      ],
      result: {
        name: 'return value',
        summary: 'The run ID, for ptxprint.getPrintStatus',
        schema: { type: 'string' },
      },
    },
  });

  const getPrintStatusPromise = papi.commands.registerCommand(
    'ptxprint.getPrintStatus',
    getPrintStatus,
    {
      method: {
        summary: 'Get where a PTXprint run is up to, waiting a few seconds for it to finish',
        params: [
          {
            name: 'runId',
            required: true,
            summary: 'The run ID from ptxprint.startPrint',
            schema: { type: 'string' },
          },
        ],
        result: {
          name: 'return value',
          summary: 'running, done with the result, or unknown',
          schema: { type: 'object' },
        },
      },
    },
  );

  const getPdfPromise = papi.commands.registerCommand('ptxprint.getPdf', getPdf, {
    method: {
      summary: "Get a PTXprint run's PDF, base64 encoded",
      params: [
        {
          name: 'runId',
          required: true,
          summary: 'The run ID from ptxprint.startPrint',
          schema: { type: 'string' },
        },
      ],
      result: {
        name: 'return value',
        summary: 'The PDF, base64 encoded',
        schema: { type: ['string', 'null'] },
      },
    },
  });

  const savePdfPromise = papi.commands.registerCommand('ptxprint.savePdf', savePdf, {
    method: {
      summary: "Ask the user where to save a PTXprint run's PDF, and copy it there",
      params: [
        {
          name: 'runId',
          required: true,
          summary: 'The run ID from ptxprint.startPrint',
          schema: { type: 'string' },
        },
      ],
      result: {
        name: 'return value',
        summary: 'The saved path, or undefined if the user cancelled',
        schema: { type: ['string', 'null'] },
      },
    },
  });

  printRequestedEmitter = await printRequestedEmitterPromise;

  context.registrations.add(
    await previewProviderPromise,
    await printProjectPromise,
    await getLayoutsPromise,
    await startPrintPromise,
    await getPrintStatusPromise,
    await getPdfPromise,
    await savePdfPromise,
    printRequestedEmitter,
    closeSubscription,
  );
}

export async function deactivate() {
  logger.debug('PTXprint is deactivating!');
  return true;
}
