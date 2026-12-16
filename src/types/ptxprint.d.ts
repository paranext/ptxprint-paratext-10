declare module 'ptxprint' {
  /** What to make a PDF of */
  export type PrintRequest = {
    /**
     * The print session: the ID of the export web view. Its files are deleted when the web view
     * closes.
     */
    sessionId: string;
    /** The project ID (the Paratext project GUID) */
    projectId: string;
    /** USFM book codes, for example `['JHN']`, in canonical order */
    books: string[];
    /**
     * Chapters or verses of the one book in `books`, in PTXprint's form, for example `2-3` or
     * `1:3-5`. Leave out to print whole books.
     */
    range?: string;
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

  /** The result of making a PDF with PTXprint */
  export type PrintResult = {
    /** What was printed */
    books: string[];
    range?: string;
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
    /** PTXprint's file name for the PDF, shown to the user and suggested when saving a copy */
    pdfName?: string;
  };

  /** Where a print run is up to */
  export type PrintRunStatus =
    | {
        state: 'running';
        /** The last line PTXprint wrote to its log, if any yet */
        progress?: string;
      }
    | { state: 'done'; result: PrintResult }
    /** No run with this ID, for example after a restart or when its session has ended */
    | { state: 'unknown' };

  /**
   * The settings PTXprint shows at its Mini view level, from a configuration's ptxprint.cfg. Each
   * is stored under PTXprint's own key (`modelmap.py`).
   */
  export type MiniSettings = {
    /** `paper/pagesize`, for example `148mm, 210mm (A5)` */
    pageSize: string;
    /** `paper/fontfactor`: the base font size in points */
    fontSize: number;
    /** `paper/columns`: two-column layout */
    twoColumns: boolean;
    /** `paper/ifverticalrule`: a vertical rule in the gutter between columns */
    verticalRule: boolean;
    /** The family of `document/fontregular`. Empty when no font is chosen. */
    bodyFont: string;
  };

  /** A configuration's settings, as the export panel shows them */
  export type ConfigSettings = {
    /** False until the configuration's first PDF makes its ptxprint.cfg */
    exists: boolean;
    /** Locked with a password in PTXprint: its settings cannot be changed */
    locked: boolean;
    settings: MiniSettings;
  };

  /** The answer to locking or unlocking a configuration */
  export type LockResult = { locked: boolean; wrongPassword?: boolean };
}

declare module 'papi-shared-types' {
  import type {
    ConfigSettings,
    Layout,
    LockResult,
    MiniSettings,
    PrintRequest,
    PrintRunStatus,
  } from 'ptxprint';

  export interface CommandHandlers {
    /**
     * Open the export panel for the project and book of the given Scripture editor web view, beside
     * it. Nothing is printed until the user chooses Create PDF. If the panel is open already, it
     * follows the editor's current book.
     *
     * @param webViewId The ID of the web view the command was run from. The project and book are
     *   resolved from it.
     * @returns The ID of the export web view, or `undefined` if no project was found
     */
    'ptxprint.exportPdf': (webViewId?: string) => Promise<string | undefined>;
    /**
     * List the layouts a project can print with: its PTXprint configurations (`Default` is always
     * included), then the PTXprint templates it has no configuration for yet.
     *
     * @param projectId The project ID
     * @returns The project's configurations, `Default` first, then templates
     */
    'ptxprint.getLayouts': (projectId: string) => Promise<Layout[]>;
    /**
     * Read a configuration's Mini-level settings
     *
     * @param projectId The project ID
     * @param config The configuration name
     */
    'ptxprint.getConfigSettings': (projectId: string, config: string) => Promise<ConfigSettings>;
    /**
     * Save a configuration's Mini-level settings into its ptxprint.cfg. Fails if the configuration
     * has no ptxprint.cfg yet or is locked.
     *
     * @param projectId The project ID
     * @param config The configuration name
     * @param settings The settings to save
     */
    'ptxprint.saveConfigSettings': (
      projectId: string,
      config: string,
      settings: MiniSettings,
    ) => Promise<void>;
    /**
     * Reset a configuration to PTXprint's defaults, as PTXprint's Reset does. Its name stays.
     *
     * @param projectId The project ID
     * @param config The configuration name
     */
    'ptxprint.resetConfig': (projectId: string, config: string) => Promise<void>;
    /**
     * Delete a configuration and its working files. PDFs already made from it stay. `Default`
     * cannot be deleted.
     *
     * @param projectId The project ID
     * @param config The configuration name
     */
    'ptxprint.deleteConfig': (projectId: string, config: string) => Promise<void>;
    /**
     * Lock an unlocked configuration with a password, or unlock a locked one. `Default` cannot be
     * locked.
     *
     * @param projectId The project ID
     * @param config The configuration name
     * @param password The password
     */
    'ptxprint.lockConfig': (
      projectId: string,
      config: string,
      password: string,
    ) => Promise<LockResult>;
    /** The font families installed on this computer, sorted */
    'ptxprint.getFonts': () => Promise<string[]>;
    /**
     * Start making a PDF with PTXprint. Prints of the same project run one at a time.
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
     * Ask the user where to save a copy of a print run's PDF, and copy it there
     *
     * @param runId The run ID from `ptxprint.startPrint`
     * @returns The saved file's path, or `undefined` if the user cancelled
     */
    'ptxprint.savePdf': (runId: string) => Promise<string | undefined>;
    /**
     * Open a print run's PDF in the computer's PDF program
     *
     * @param runId The run ID from `ptxprint.startPrint`
     */
    'ptxprint.openPdf': (runId: string) => Promise<void>;
    /**
     * Print a print run's PDF on paper, through the computer's PDF program
     *
     * @param runId The run ID from `ptxprint.startPrint`
     */
    'ptxprint.printPdf': (runId: string) => Promise<void>;
  }

  export interface SettingTypes {
    /**
     * Full path to the PTXprint program. Empty means the default: `C:\Program
     * Files\PTXprint\PTXprint.exe` on Windows, `ptxprint` on the PATH elsewhere.
     */
    'ptxprint.ptxprintPath': string;
  }
}
