import { WebViewProps } from '@papi/core';
import papi, { logger } from '@papi/frontend';
import { useLocalizedStrings, useProjectSetting } from '@papi/frontend/react';
import { Canon } from '@sillsdev/scripture';
import { Alert, AlertDescription, AlertTitle, Button, Spinner } from 'platform-bible-react';
import {
  formatReplacementString,
  getChaptersForBook,
  getErrorMessage,
  isPlatformError,
} from 'platform-bible-utils';
import type { ConfigSettings, Layout, MiniSettings, PrintRequest, PrintResult } from 'ptxprint';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_MINI_SETTINGS } from './config-settings';
import PdfPages from './export/pdf-pages';
import { exampleRanges, parseRange } from './export/range';
import SettingsPane, { Check, CONTROL_IDS, ViewLevel } from './export/settings-pane';
import { ALL_STRING_KEYS, ExportStringKey } from './export/strings';

const DEFAULT_CONFIG = 'Default';
/** Narrower than this, the panel shows the PDF or the settings, with a switch between them */
const SIDE_BY_SIDE_WIDTH = 720;

type Pane = 'pdf' | 'settings';
type RunState = 'running' | 'done' | 'unknown' | 'failed';

function bookName(book: string) {
  return Canon.bookIdToEnglishName(book) || book;
}

/** The books a project has, from its booksPresent setting (one character per book, `1` if present) */
function booksIn(booksPresent: string): string[] {
  const books: string[] = [];
  for (let i = 0; i < booksPresent.length; i += 1)
    if (booksPresent[i] === '1') books.push(Canon.bookNumberToId(i + 1));
  return books;
}

function sameSettings(a: MiniSettings, b: MiniSettings) {
  return (
    a.pageSize === b.pageSize &&
    a.fontSize === b.fontSize &&
    a.twoColumns === b.twoColumns &&
    a.verticalRule === b.verticalRule &&
    a.bodyFont === b.bodyFont
  );
}

function LogDetails({ result, t }: { result: PrintResult; t: (key: ExportStringKey) => string }) {
  if (!result.logTail.length && !result.logFile) return undefined;
  return (
    <details className="tw:mt-2">
      <summary className="tw:cursor-pointer tw:text-sm">{t('%ptxprint_details%')}</summary>
      {result.logTail.length > 0 && (
        <pre className="tw:mt-2 tw:max-h-80 tw:overflow-auto tw:whitespace-pre-wrap tw:rounded tw:bg-muted tw:p-2 tw:text-xs">
          {result.logTail.join('\n')}
        </pre>
      )}
      {result.logFile && (
        <p className="tw:mt-2 tw:select-all tw:text-xs tw:text-muted-foreground">
          {formatReplacementString(t('%ptxprint_logFile%'), { path: result.logFile })}
        </p>
      )}
    </details>
  );
}

globalThis.webViewComponent = function PtxprintExport({
  id: webViewId,
  projectId,
  useWebViewState,
  useWebViewScrollGroupScrRef,
}: WebViewProps) {
  const [localizedStrings] = useLocalizedStrings(ALL_STRING_KEYS);
  const t = useCallback((key: ExportStringKey) => localizedStrings[key] ?? key, [localizedStrings]);

  // The panel shares the editor's scroll group, so this is the book the editor is on
  const [scrRef] = useWebViewScrollGroupScrRef();
  const editorBook = scrRef.book;

  const [booksPresentSetting] = useProjectSetting(projectId, 'platformScripture.booksPresent', '');
  const [chapterVerseSetting] = useProjectSetting(
    projectId,
    'platformScripture.chapterVerseSeparator',
    ':',
  );
  const [rangeSetting] = useProjectSetting(projectId, 'platformScripture.verseRangeSeparator', '-');
  const booksPresent = isPlatformError(booksPresentSetting) ? '' : booksPresentSetting;
  const separators = useMemo(
    () => ({
      chapterVerse: isPlatformError(chapterVerseSetting) ? ':' : chapterVerseSetting,
      range: isPlatformError(rangeSetting) ? '-' : rangeSetting,
    }),
    [chapterVerseSetting, rangeSetting],
  );

  // Kept while the panel is open, and when the app restores it
  const [chosenBooks, setChosenBooks] = useWebViewState<string[] | undefined>(
    'chosenBooks',
    undefined,
  );
  const [rangeText, setRangeText] = useWebViewState<string>('range', '');
  const [config, setConfig] = useWebViewState<string>('config', DEFAULT_CONFIG);
  const [viewLevel, setViewLevel] = useWebViewState<ViewLevel>('viewLevel', 'mini');
  const [tab, setTab] = useWebViewState<string>('tab', 'layout');
  const [pane, setPane] = useWebViewState<Pane>('pane', 'settings');
  /** The latest print run */
  const [runId, setRunId] = useWebViewState<string | undefined>('runId', undefined);
  /** The run whose PDF is shown: the latest one that made a PDF */
  const [pdfRunId, setPdfRunId] = useWebViewState<string | undefined>('pdfRunId', undefined);
  /** The user chose to keep showing this run's PDF while the editor is on another book */
  const [keptRunId, setKeptRunId] = useWebViewState<string | undefined>('keptRunId', undefined);

  const [layouts, setLayouts] = useState<Layout[]>([]);
  const [layoutsVersion, setLayoutsVersion] = useState(0);
  const [configSettings, setConfigSettings] = useState<ConfigSettings>();
  const [draft, setDraft] = useState<MiniSettings>(DEFAULT_MINI_SETTINGS);
  const [fonts, setFonts] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [showSaved, setShowSaved] = useState(false);
  const [check, setCheck] = useState<Check>();
  const [error, setError] = useState<string>();
  const [busyNote, setBusyNote] = useState<string>();

  const [runState, setRunState] = useState<RunState>();
  const [progress, setProgress] = useState<string>();
  const [latestResult, setLatestResult] = useState<PrintResult>();
  const [pdfResult, setPdfResult] = useState<PrintResult>();
  const [pdfBase64, setPdfBase64] = useState<string>();
  const [savedCopy, setSavedCopy] = useState<string>();
  const [isSavingCopy, setIsSavingCopy] = useState(false);
  const [pdfError, setPdfError] = useState<string>();

  // Side by side when there is room
  // React refs start as null
  // eslint-disable-next-line no-null/no-null
  const rootRef = useRef<HTMLDivElement>(null);
  const [isNarrow, setIsNarrow] = useState(false);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const observer = new ResizeObserver(([entry]) =>
      setIsNarrow(entry.contentRect.width < SIDE_BY_SIDE_WIDTH),
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  // What to export: the editor's book, unless the user chose books
  const isFollowingEditor = chosenBooks === undefined;
  const presentBooks = useMemo(() => booksIn(booksPresent), [booksPresent]);
  const books = useMemo(() => {
    if (!chosenBooks) return editorBook ? [editorBook] : [];
    return [...chosenBooks].sort((a, b) => Canon.bookIdToNumber(a) - Canon.bookIdToNumber(b));
  }, [chosenBooks, editorBook]);
  const booksText = useMemo(() => {
    if (books.length === 1) return bookName(books[0]);
    if (books.length > 1 && books.length === presentBooks.length) return t('%ptxprint_books_all%');
    if (books.length > 1)
      return formatReplacementString(t('%ptxprint_books_count%'), { count: books.length });
    return '';
  }, [books, presentBooks, t]);

  // A range belongs to one book, so a new book starts without one
  const rangeBook = books.length === 1 ? books[0] : undefined;
  const previousRangeBook = useRef(rangeBook);
  useEffect(() => {
    if (previousRangeBook.current !== rangeBook && previousRangeBook.current !== undefined)
      setRangeText('');
    previousRangeBook.current = rangeBook;
  }, [rangeBook, setRangeText]);

  const parsedRange = useMemo(() => {
    if (!rangeBook) return { kind: 'empty' as const };
    const chapterCount = Math.max(0, getChaptersForBook(Canon.bookIdToNumber(rangeBook)));
    return parseRange(rangeText, separators, chapterCount);
  }, [rangeBook, rangeText, separators]);

  const changeBooks = useCallback(
    (newBooks: string[]) => {
      setCheck(undefined);
      if (newBooks.length === 1 && newBooks[0] === editorBook) setChosenBooks(undefined);
      else setChosenBooks(newBooks);
    },
    [editorBook, setChosenBooks],
  );

  // Configurations and templates. Printing with a template makes a configuration, and deleting one
  // removes it, so the list is read again after each.
  useEffect(() => {
    if (!projectId) return undefined;
    let isCurrent = true;
    (async () => {
      try {
        const projectLayouts = await papi.commands.sendCommand('ptxprint.getLayouts', projectId);
        if (isCurrent) setLayouts(projectLayouts);
      } catch (e) {
        logger.warn(`PTXprint: could not list configurations: ${getErrorMessage(e)}`);
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [projectId, layoutsVersion]);

  const shownLayouts = useMemo<Layout[]>(() => {
    const list: Layout[] = layouts.length
      ? layouts
      : [{ id: DEFAULT_CONFIG, name: DEFAULT_CONFIG, kind: 'config', description: '' }];
    if (list.some((layout) => layout.id === config)) return list;
    return [...list, { id: config, name: config, kind: 'config', description: '' }];
  }, [layouts, config]);
  const isTemplate = shownLayouts.find((layout) => layout.id === config)?.kind === 'template';

  // The configuration's settings
  const [settingsVersion, setSettingsVersion] = useState(0);
  useEffect(() => {
    if (!projectId) return undefined;
    let isCurrent = true;
    setConfigSettings(undefined);
    setShowSaved(false);
    if (isTemplate) {
      setConfigSettings({ exists: false, locked: false, settings: DEFAULT_MINI_SETTINGS });
      setDraft(DEFAULT_MINI_SETTINGS);
      return undefined;
    }
    (async () => {
      try {
        const settings = await papi.commands.sendCommand(
          'ptxprint.getConfigSettings',
          projectId,
          config,
        );
        if (!isCurrent) return;
        setConfigSettings(settings);
        setDraft(settings.settings);
      } catch (e) {
        logger.warn(`PTXprint: could not read ${config}: ${getErrorMessage(e)}`);
        if (isCurrent) setError(t('%ptxprint_error_generic%'));
      }
    })();
    return () => {
      isCurrent = false;
    };
    // `t` changing does not need the settings read again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, config, isTemplate, settingsVersion]);

  const isDirty = !!configSettings && !sameSettings(draft, configSettings.settings);

  // The installed fonts, for the body font
  useEffect(() => {
    let isCurrent = true;
    papi.commands
      .sendCommand('ptxprint.getFonts')
      .then((installed) => isCurrent && setFonts(installed))
      .catch((e) => logger.warn(`PTXprint: could not list fonts: ${getErrorMessage(e)}`));
    return () => {
      isCurrent = false;
    };
  }, []);

  const changeDraft = useCallback((change: Partial<MiniSettings>) => {
    setDraft((current) => ({ ...current, ...change }));
    setShowSaved(false);
    setCheck(undefined);
  }, []);

  /** Write the draft into the configuration. Returns false if it could not. */
  const saveSettings = useCallback(async () => {
    if (!projectId || !configSettings) return false;
    if (configSettings.locked) {
      setCheck({
        title: t('%ptxprint_check_locked_title%'),
        body: t('%ptxprint_check_locked_body%'),
      });
      return false;
    }
    setIsSaving(true);
    try {
      await papi.commands.sendCommand('ptxprint.saveConfigSettings', projectId, config, draft);
      setConfigSettings({ ...configSettings, settings: draft });
      setShowSaved(true);
      return true;
    } catch (e) {
      logger.error(`PTXprint: could not save ${config}: ${getErrorMessage(e)}`);
      setError(t('%ptxprint_error_generic%'));
      return false;
    } finally {
      setIsSaving(false);
    }
  }, [projectId, configSettings, config, draft, t]);

  const isRunning = runState === 'running';

  /** Checks that would make PTXprint fail, with the control that fixes each */
  const preflight = useCallback((): Check | undefined => {
    if (!books.length)
      return {
        title: t('%ptxprint_check_noBooks_title%'),
        body: t('%ptxprint_check_noBooks_body%'),
        controlId: 'books',
      };
    const missing = presentBooks.length
      ? books.find((book) => !presentBooks.includes(book))
      : undefined;
    if (missing)
      return {
        title: t('%ptxprint_check_missingBook_title%'),
        body: formatReplacementString(t('%ptxprint_check_missingBook_body%'), {
          book: bookName(missing),
        }),
        controlId: 'books',
      };
    if (parsedRange.kind === 'invalid')
      return {
        title: t('%ptxprint_check_badRange_title%'),
        body: formatReplacementString(t('%ptxprint_check_badRange_body%'), {
          examples: exampleRanges(separators),
        }),
        controlId: 'range',
      };
    return undefined;
  }, [books, presentBooks, parsedRange, separators, t]);

  const showCheck = useCallback(
    (found: Check) => {
      setCheck(found);
      setPane('settings');
      if (found.controlId === 'bodyFont') setTab('fontsScript');
      const controlId = found.controlId ? CONTROL_IDS[found.controlId] : undefined;
      // After the settings pane and tab are showing
      if (controlId) setTimeout(() => document.getElementById(controlId)?.focus(), 50);
    },
    [setPane, setTab],
  );

  const createPdf = useCallback(
    async (target: string[] = books) => {
      if (!projectId) return;
      if (isRunning) {
        setBusyNote(t('%ptxprint_busy%'));
        return;
      }
      setBusyNote(undefined);
      setError(undefined);
      const found = target === books ? preflight() : undefined;
      if (found) {
        showCheck(found);
        return;
      }
      setCheck(undefined);
      if (isDirty && configSettings?.exists && !(await saveSettings())) return;

      const request: PrintRequest = {
        sessionId: webViewId,
        projectId,
        books: target,
        config,
        ...(target === books && rangeBook && parsedRange.kind === 'ok'
          ? { range: parsedRange.ptxprint }
          : {}),
      };
      setRunState('running');
      setProgress(undefined);
      setLatestResult(undefined);
      setSavedCopy(undefined);
      setPane('pdf');
      try {
        setRunId(await papi.commands.sendCommand('ptxprint.startPrint', request));
      } catch (e) {
        logger.error(`PTXprint: could not start PTXprint: ${getErrorMessage(e)}`);
        setRunState(undefined);
        setError(t('%ptxprint_error_generic%'));
        setPane('settings');
      }
    },
    [
      projectId,
      isRunning,
      books,
      preflight,
      showCheck,
      isDirty,
      configSettings,
      saveSettings,
      webViewId,
      config,
      rangeBook,
      parsedRange,
      setPane,
      setRunId,
      t,
    ],
  );

  // Wait for the latest run. Each request waits a few seconds, well inside the platform's request
  // timeout however long PTXprint takes.
  useEffect(() => {
    if (!runId) return undefined;
    const poll = { isCurrent: true };
    setRunState('running');
    (async () => {
      try {
        let status = await papi.commands.sendCommand('ptxprint.getPrintStatus', runId);
        while (poll.isCurrent && status.state === 'running') {
          setProgress(status.progress);
          // eslint-disable-next-line no-await-in-loop
          status = await papi.commands.sendCommand('ptxprint.getPrintStatus', runId);
        }
        if (!poll.isCurrent) return;
        setBusyNote(undefined);
        if (status.state === 'unknown') {
          setRunState('unknown');
          return;
        }
        if (status.state !== 'done') return;
        setLatestResult(status.result);
        setRunState('done');
        if (status.result.pdfPath) setPdfRunId(runId);
        // A template may have become a configuration, and the configuration's file may be new
        setLayoutsVersion((version) => version + 1);
        setSettingsVersion((version) => version + 1);
      } catch (e) {
        logger.error(`PTXprint: could not get the PDF's progress: ${getErrorMessage(e)}`);
        if (poll.isCurrent) setRunState('failed');
      }
    })();
    return () => {
      poll.isCurrent = false;
    };
  }, [runId, setPdfRunId]);

  // The PDF to show
  useEffect(() => {
    if (!pdfRunId) return undefined;
    let isCurrent = true;
    setPdfError(undefined);
    (async () => {
      try {
        const status = await papi.commands.sendCommand('ptxprint.getPrintStatus', pdfRunId);
        if (!isCurrent || status.state !== 'done') return;
        setPdfResult(status.result);
        const pdf = await papi.commands.sendCommand('ptxprint.getPdf', pdfRunId);
        if (isCurrent) setPdfBase64(pdf);
      } catch (e) {
        logger.error(`PTXprint: could not load the PDF: ${getErrorMessage(e)}`);
        if (isCurrent) setPdfError(t('%ptxprint_error_generic%'));
      }
    })();
    return () => {
      isCurrent = false;
    };
    // `t` changing does not need the PDF loaded again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfRunId]);

  const pdfAction = useCallback(
    async (action: 'open' | 'print' | 'save') => {
      if (!pdfRunId) return;
      setPdfError(undefined);
      try {
        if (action === 'open') await papi.commands.sendCommand('ptxprint.openPdf', pdfRunId);
        else if (action === 'print') await papi.commands.sendCommand('ptxprint.printPdf', pdfRunId);
        else {
          setIsSavingCopy(true);
          const path = await papi.commands.sendCommand('ptxprint.savePdf', pdfRunId);
          if (path) setSavedCopy(path);
        }
      } catch (e) {
        logger.error(`PTXprint: could not ${action} the PDF: ${getErrorMessage(e)}`);
        setPdfError(t('%ptxprint_error_generic%'));
      } finally {
        setIsSavingCopy(false);
      }
    },
    [pdfRunId, t],
  );

  const runConfigCommand = useCallback(
    async (run: () => Promise<unknown>) => {
      setError(undefined);
      try {
        await run();
      } catch (e) {
        logger.error(`PTXprint: ${getErrorMessage(e)}`);
        setError(t('%ptxprint_error_generic%'));
      }
    },
    [t],
  );

  if (!projectId)
    return (
      <div className="tw:p-4 tw:text-foreground">
        <p>{t('%ptxprint_export_noProject%')}</p>
      </div>
    );

  // The editor moved to another book since this PDF was made
  const pdfBook = pdfResult?.books.length === 1 ? pdfResult.books[0] : undefined;
  const isBookChanged =
    !!pdfBook && isFollowingEditor && !!editorBook && pdfBook !== editorBook && !isRunning;
  const showBookPrompt = isBookChanged && keptRunId !== pdfRunId;
  const isLatestFailed = runState === 'done' && latestResult?.status === 'error';
  const isOutOfDate = isLatestFailed && !!pdfBase64;
  const isDimmed = isRunning || isOutOfDate || showBookPrompt;
  const fill = (key: ExportStringKey, values: Record<string, string | number>) =>
    formatReplacementString(t(key), values);

  const pdfPane = (
    <div className="tw:flex tw:h-full tw:min-h-0 tw:flex-col">
      <div className="tw:flex tw:flex-col tw:gap-3 tw:p-4 tw:pb-2">
        {isRunning && (
          <div role="status" aria-live="polite" className="tw:flex tw:items-start tw:gap-3">
            <Spinner className="tw:mt-0.5 tw:size-5 tw:shrink-0" aria-hidden />
            <div className="tw:min-w-0">
              <p className="tw:font-semibold">{t('%ptxprint_running_title%')}</p>
              {progress && (
                <p className="tw:truncate tw:text-xs tw:text-muted-foreground">{progress}</p>
              )}
            </div>
          </div>
        )}

        {runState === 'unknown' && !pdfBase64 && (
          <p className="tw:text-sm">{t('%ptxprint_earlierSession%')}</p>
        )}

        {runState === 'failed' && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{t('%ptxprint_error_generic%')}</AlertDescription>
          </Alert>
        )}

        {!isRunning && latestResult?.status === 'error' && (
          <Alert variant="destructive" role="alert">
            <AlertTitle>{t('%ptxprint_failed_title%')}</AlertTitle>
            <AlertDescription>
              <p>{latestResult.message}</p>
              <LogDetails result={latestResult} t={t} />
            </AlertDescription>
          </Alert>
        )}

        {!isRunning && latestResult?.status === 'warning' && latestResult === pdfResult && (
          <Alert role="alert">
            <AlertTitle>{t('%ptxprint_warning_title%')}</AlertTitle>
            <AlertDescription>
              <p>{latestResult.message}</p>
              <LogDetails result={latestResult} t={t} />
            </AlertDescription>
          </Alert>
        )}

        {showBookPrompt && pdfBook && (
          <section
            aria-labelledby="ptxprint-book-changed"
            className="tw:rounded-md tw:border-2 tw:border-primary tw:bg-background tw:p-3 tw:shadow-md"
          >
            <h2 id="ptxprint-book-changed" className="tw:font-semibold">
              {t('%ptxprint_bookChanged_title%')}
            </h2>
            <p aria-live="polite" className="tw:mt-1 tw:text-sm">
              {fill('%ptxprint_bookChanged_body%', {
                pdfBook: bookName(pdfBook),
                editorBook: bookName(editorBook),
              })}
            </p>
            <div className="tw:mt-3 tw:flex tw:flex-wrap tw:gap-2">
              <Button size="sm" onClick={() => createPdf()}>
                {fill('%ptxprint_bookChanged_create%', { book: bookName(editorBook) })}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setKeptRunId(pdfRunId)}>
                {fill('%ptxprint_bookChanged_keep%', { book: bookName(pdfBook) })}
              </Button>
            </div>
          </section>
        )}

        {isBookChanged && !showBookPrompt && pdfBook && (
          <p className="tw:flex tw:flex-wrap tw:items-center tw:gap-x-2 tw:rounded-md tw:bg-muted tw:px-3 tw:py-1.5 tw:text-sm">
            {fill('%ptxprint_bookChanged_strip%', {
              pdfBook: bookName(pdfBook),
              editorBook: bookName(editorBook),
            })}
            <Button variant="link" size="sm" className="tw:px-0" onClick={() => createPdf()}>
              {fill('%ptxprint_bookChanged_create%', { book: bookName(editorBook) })}
            </Button>
          </p>
        )}

        {pdfResult?.pdfName && pdfBase64 && (
          <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
            <div className="tw:me-auto tw:min-w-0 tw:text-sm">
              <p className="tw:truncate">
                {fill('%ptxprint_created%', { fileName: pdfResult.pdfName })}
                {isOutOfDate && (
                  <span className="tw:ms-2 tw:rounded tw:bg-muted tw:px-1.5 tw:py-0.5 tw:text-xs">
                    {t('%ptxprint_outOfDate%')}
                  </span>
                )}
              </p>
              <p className="tw:text-xs tw:text-muted-foreground">{t('%ptxprint_temporary%')}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => pdfAction('open')}>
              {t('%ptxprint_openPdf%')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={isSavingCopy}
              onClick={() => pdfAction('save')}
            >
              {isSavingCopy ? t('%ptxprint_savingCopy%') : t('%ptxprint_saveCopy%')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => pdfAction('print')}>
              {t('%ptxprint_print%')}
            </Button>
          </div>
        )}
        <p
          role="status"
          className="tw:select-all tw:text-xs tw:text-muted-foreground tw:empty:hidden"
        >
          {savedCopy ? fill('%ptxprint_savedCopy%', { path: savedCopy }) : ''}
        </p>
        {pdfError && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{pdfError}</AlertDescription>
          </Alert>
        )}
      </div>

      <div className="tw:min-h-0 tw:flex-1 tw:overflow-y-auto tw:bg-muted/50 tw:p-4">
        {pdfBase64 ? (
          <div
            className={isDimmed ? 'tw:opacity-40 tw:transition-opacity' : 'tw:transition-opacity'}
          >
            <PdfPages
              pdfBase64={pdfBase64}
              pageLabel={(pageNumber) => fill('%ptxprint_pageLabel%', { number: pageNumber })}
              onError={(message) => {
                logger.error(`PTXprint: could not show the PDF: ${message}`);
                setPdfError(t('%ptxprint_error_generic%'));
              }}
            />
          </div>
        ) : (
          !isRunning &&
          !latestResult && (
            <div className="tw:mx-auto tw:flex tw:max-w-sm tw:flex-col tw:gap-2 tw:pt-12 tw:text-center">
              <h2 className="tw:text-lg tw:font-semibold">{t('%ptxprint_empty_title%')}</h2>
              <p className="tw:text-sm tw:text-muted-foreground">{t('%ptxprint_empty_body%')}</p>
              <p className="tw:text-sm tw:text-muted-foreground">{t('%ptxprint_empty_fix%')}</p>
              <div className="tw:mt-2">
                <Button onClick={() => createPdf()}>{t('%ptxprint_createPdf%')}</Button>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );

  const madeSameThing =
    !!pdfResult &&
    pdfResult.config === config &&
    pdfResult.books.join(' ') === books.join(' ') &&
    (pdfResult.range ?? '') === (parsedRange.kind === 'ok' ? parsedRange.ptxprint : '');

  const settingsPane = (
    <SettingsPane
      t={t}
      bookStrings={localizedStrings}
      booksPresent={booksPresent}
      selectedBooks={books}
      booksText={booksText}
      isFollowingEditor={isFollowingEditor}
      editorBookName={editorBook ? bookName(editorBook) : ''}
      onChangeBooks={changeBooks}
      onFollowEditor={() => setChosenBooks(undefined)}
      rangeText={rangeText}
      onChangeRange={(text) => {
        setRangeText(text);
        setCheck(undefined);
      }}
      isRangeEnabled={!!rangeBook}
      isRangeInvalid={parsedRange.kind === 'invalid'}
      rangeHelp={fill('%ptxprint_range_help%', { examples: exampleRanges(separators) })}
      layouts={shownLayouts}
      config={config}
      onChangeConfig={(newConfig) => {
        setConfig(newConfig);
        setCheck(undefined);
        setError(undefined);
      }}
      viewLevel={viewLevel}
      onChangeViewLevel={setViewLevel}
      configSettings={configSettings}
      draft={draft}
      onChangeDraft={changeDraft}
      fonts={fonts}
      tab={tab}
      onChangeTab={setTab}
      isDirty={isDirty}
      isSaving={isSaving}
      showSaved={showSaved}
      onSave={saveSettings}
      createLabel={madeSameThing ? t('%ptxprint_updatePdf%') : t('%ptxprint_createPdf%')}
      onCreatePdf={() => createPdf()}
      busyNote={busyNote}
      check={check}
      error={error}
      onReset={() =>
        runConfigCommand(async () => {
          await papi.commands.sendCommand('ptxprint.resetConfig', projectId, config);
          setSettingsVersion((version) => version + 1);
        })
      }
      onDelete={() =>
        runConfigCommand(async () => {
          await papi.commands.sendCommand('ptxprint.deleteConfig', projectId, config);
          setConfig(DEFAULT_CONFIG);
          setLayoutsVersion((version) => version + 1);
        })
      }
      onLock={async (password) => {
        try {
          const result = await papi.commands.sendCommand(
            'ptxprint.lockConfig',
            projectId,
            config,
            password,
          );
          if (!result.wrongPassword) setSettingsVersion((version) => version + 1);
          return result;
        } catch (e) {
          logger.error(`PTXprint: could not lock ${config}: ${getErrorMessage(e)}`);
          setError(t('%ptxprint_error_generic%'));
          return { locked: configSettings?.locked ?? false };
        }
      }}
    />
  );

  const paneIds = { pdf: `${webViewId}-pdf`, settings: `${webViewId}-settings` };
  const paneTab = (id: Pane, key: ExportStringKey) => (
    <button
      type="button"
      role="tab"
      id={`${paneIds[id]}-tab`}
      aria-selected={pane === id}
      aria-controls={paneIds[id]}
      tabIndex={pane === id ? 0 : -1}
      onClick={() => setPane(id)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          const other: Pane = id === 'pdf' ? 'settings' : 'pdf';
          setPane(other);
          document.getElementById(`${paneIds[other]}-tab`)?.focus();
        }
      }}
      className={`tw:flex-1 tw:border-b-2 tw:px-3 tw:py-2 tw:text-sm tw:font-medium ${
        pane === id
          ? 'tw:border-primary tw:text-foreground'
          : 'tw:border-transparent tw:text-muted-foreground'
      }`}
    >
      {t(key)}
    </button>
  );

  return (
    <div ref={rootRef} className="tw:flex tw:h-screen tw:flex-col tw:text-foreground">
      {isNarrow && (
        <div
          role="tablist"
          aria-label={t('%ptxprint_panes_label%')}
          className="tw:flex tw:border-b"
        >
          {paneTab('pdf', '%ptxprint_pane_pdf%')}
          {paneTab('settings', '%ptxprint_pane_settings%')}
        </div>
      )}
      <div className="tw:flex tw:min-h-0 tw:flex-1">
        <section
          id={paneIds.pdf}
          aria-label={t('%ptxprint_pane_pdf%')}
          role={isNarrow ? 'tabpanel' : undefined}
          aria-labelledby={isNarrow ? `${paneIds.pdf}-tab` : undefined}
          hidden={isNarrow && pane !== 'pdf'}
          className="tw:min-w-0 tw:flex-1"
        >
          {pdfPane}
        </section>
        <section
          id={paneIds.settings}
          aria-label={t('%ptxprint_pane_settings%')}
          role={isNarrow ? 'tabpanel' : undefined}
          aria-labelledby={isNarrow ? `${paneIds.settings}-tab` : undefined}
          hidden={isNarrow && pane !== 'settings'}
          className={
            isNarrow
              ? 'tw:min-w-0 tw:flex-1'
              : 'tw:w-[380px] tw:shrink-0 tw:border-s tw:border-border'
          }
        >
          {settingsPane}
        </section>
      </div>
    </div>
  );
};
