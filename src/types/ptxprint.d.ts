declare module 'ptxprint' {
  /** What to print */
  export type PrintRequest = {
    /**
     * The print session: the ID of the preview web view. Its files are deleted when the preview
     * closes.
     */
    sessionId: string;
    /** The project ID (the Paratext project GUID) */
    projectId: string;
    /** USFM book code, for example `JHN` */
    book: string;
    /** Print only this chapter. Leave out to print the whole book. */
    chapter?: number;
    /**
     * PTXprint configuration to print with, for example `Default`, or a template id to make a
     * configuration from
     */
    config: string;
  };

  /**
   * A layout the user can print with: one of the project's PTXprint configurations, or a PTXprint
   * template. Printing with a template makes a configuration with the template's id in the
   * project.
   */
  export type Layout = {
    /** Configuration name, or template id. Passed to PTXprint as `-c`. */
    id: string;
    /** Name to show */
    name: string;
    /** `config` is in the project already; `template` is made from a template on the next print */
    kind: 'config' | 'template';
    /** What the template is for. Empty for configurations. */
    description: string;
  };

  /** The result of printing a book with PTXprint */
  export type PrintResult = {
    /** What was printed */
    book: string;
    chapter?: number;
    config: string;
    /** `success` and `warning` have a PDF; `error` does not */
    status: 'success' | 'warning' | 'error';
    /** Short explanation for the user */
    message: string;
    /** PTXprint's exit code, if it ran */
    exitCode?: number | null;
    /** Full path to PTXprint's log file */
    logFile: string;
    /** The last lines of the log, for errors and warnings */
    logTail: string[];
    /** Full path to the PDF, in the session's temp folder. Deleted when the session ends. */
    pdfPath?: string;
    /** File name to suggest when the user saves the PDF */
    pdfName?: string;
  };

  /** Where a print run is up to */
  export type PrintRunStatus =
    | { state: 'running' }
    | { state: 'done'; result: PrintResult }
    /** No run with this ID, for example after a restart or when its session has ended */
    | { state: 'unknown' };

  /**
   * Sent when Project > Print is selected and the project's preview is already open, so the preview
   * prints the editor's current book
   */
  export type PrintRequestedEvent = {
    /** The preview web view that should print */
    webViewId: string;
    /** Tells repeats of the same request apart */
    requestId: string;
    book: string;
    chapter?: number;
  };
}

declare module 'papi-shared-types' {
  import type { Layout, PrintRequest, PrintRequestedEvent, PrintRunStatus } from 'ptxprint';

  export interface CommandHandlers {
    /**
     * Open a print preview tab for the project and book of the given Scripture editor web view. The
     * tab prints the current book with PTXprint, and lets the user pick a configuration or a single
     * chapter and print again.
     *
     * @param webViewId The ID of the web view the command was run from. The project and book are
     *   resolved from it.
     * @returns The ID of the preview web view, or `undefined` if no project was found
     */
    'ptxprint.printProject': (webViewId?: string) => Promise<string | undefined>;
    /**
     * List the layouts a project can print with: its PTXprint configurations (`Default` is always
     * included), then the PTXprint templates it has no configuration for yet.
     *
     * @param projectId The project ID
     * @returns The project's configurations, `Default` first, then templates
     */
    'ptxprint.getLayouts': (projectId: string) => Promise<Layout[]>;
    /**
     * Start printing with PTXprint. Prints of the same project run one at a time.
     *
     * @param request What to print
     * @returns The run ID. Pass it to `ptxprint.getPrintStatus`.
     */
    'ptxprint.startPrint': (request: PrintRequest) => Promise<string>;
    /**
     * Get where a print run started by `ptxprint.startPrint` is up to. Waits a few seconds for it
     * to finish, then answers `running`, so the request never runs into the platform's request
     * timeout. Call again until it is done.
     *
     * @param runId The run ID from `ptxprint.startPrint`
     */
    'ptxprint.getPrintStatus': (runId: string) => Promise<PrintRunStatus>;
    /**
     * Get a print run's PDF
     *
     * @param runId The run ID from `ptxprint.startPrint`
     * @returns The PDF, base64 encoded, or `undefined` if the run has no PDF
     */
    'ptxprint.getPdf': (runId: string) => Promise<string | undefined>;
    /**
     * Ask the user where to save a print run's PDF, and copy it there
     *
     * @param runId The run ID from `ptxprint.startPrint`
     * @returns The saved file's path, or `undefined` if the user cancelled
     */
    'ptxprint.savePdf': (runId: string) => Promise<string | undefined>;
  }

  export interface NetworkEvents {
    'ptxprint.printRequested': PrintRequestedEvent;
  }

  export interface SettingTypes {
    /**
     * Full path to the PTXprint program. Empty means the default: `C:\Program
     * Files\PTXprint\PTXprint.exe` on Windows, `ptxprint` on the PATH elsewhere.
     */
    'ptxprint.ptxprintPath': string;
  }
}
