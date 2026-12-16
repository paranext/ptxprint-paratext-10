import { WebViewProps } from '@papi/core';
import papi, { logger } from '@papi/frontend';
import { Canon } from '@sillsdev/scripture';
import { getDocument, PDFDocumentProxy } from 'pdfjs-dist';
import * as pdfjsWorkerModule from 'pdfjs-dist/build/pdf.worker.mjs';
import { getChaptersForBook, getErrorMessage } from 'platform-bible-utils';
import type { Layout, PrintRequest, PrintRequestedEvent, PrintResult } from 'ptxprint';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// Web views may not start workers (CSP `worker-src 'none'`), so pdf.js runs its worker code on the
// main thread. It looks for the worker module on `globalThis.pdfjsWorker` before trying to start or
// download a worker.
globalThis.pdfjsWorker = pdfjsWorkerModule;

/** Gap between pages, in CSS pixels */
const PAGE_GAP = 16;

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Draws every page of a PDF onto its own canvas, fitted to the width of the container */
function PdfPages({ pdfBase64 }: { pdfBase64: string }) {
  // React refs start as null
  // eslint-disable-next-line no-null/no-null
  const containerRef = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<string>();
  const [width, setWidth] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    const loadingTask = getDocument({ data: base64ToBytes(pdfBase64) });
    (async () => {
      try {
        const document = await loadingTask.promise;
        if (isCurrent) setPdf(document);
      } catch (e) {
        logger.error(`PTXprint preview: could not open the PDF: ${e}`);
        if (isCurrent) setError(`Could not open the PDF: ${e}`);
      }
    })();
    return () => {
      isCurrent = false;
      loadingTask.destroy();
    };
  }, [pdfBase64]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!pdf || !container || width <= 0) return undefined;
    const run = { isCurrent: true };
    const renderTasks: { cancel: () => void }[] = [];

    (async () => {
      for (let pageNumber = 1; pageNumber <= pdf.numPages && run.isCurrent; pageNumber += 1) {
        // Pages render one at a time so the first pages show while later ones are drawn
        // eslint-disable-next-line no-await-in-loop
        const page = await pdf.getPage(pageNumber);
        const cssScale = width / page.getViewport({ scale: 1 }).width;
        const viewport = page.getViewport({ scale: cssScale * window.devicePixelRatio });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${width}px`;
        canvas.style.marginBottom = `${PAGE_GAP}px`;
        canvas.className = 'tw:block tw:bg-white tw:shadow';
        canvas.setAttribute('aria-label', `Page ${pageNumber}`);
        if (pageNumber === 1) container.replaceChildren(canvas);
        else container.append(canvas);
        const renderTask = page.render({ canvas, viewport });
        renderTasks.push(renderTask);
        // eslint-disable-next-line no-await-in-loop
        await renderTask.promise.catch((e) => {
          if (run.isCurrent)
            logger.warn(`PTXprint preview: page ${pageNumber} did not render: ${e}`);
        });
      }
    })();

    return () => {
      run.isCurrent = false;
      renderTasks.forEach((task) => task.cancel());
    };
  }, [pdf, width]);

  if (error) return <p className="tw:text-destructive">{error}</p>;
  return <div ref={containerRef} className="tw:w-full" />;
}

function LogDetails({ result }: { result: PrintResult }) {
  return (
    <>
      {result.logTail.length > 0 && (
        <pre className="tw:mt-2 tw:max-h-80 tw:overflow-auto tw:whitespace-pre-wrap tw:rounded tw:bg-muted tw:p-2 tw:text-xs">
          {result.logTail.join('\n')}
        </pre>
      )}
      {result.logFile && (
        <p className="tw:mt-2 tw:text-xs tw:text-muted-foreground">
          Log file: <span className="tw:select-all">{result.logFile}</span>
        </p>
      )}
    </>
  );
}

type Scope = 'book' | 'chapter';

const DEFAULT_CONFIG = 'Default';

const controlClassName =
  'tw:rounded tw:border tw:border-input tw:bg-background tw:px-2 tw:py-1 tw:text-sm tw:disabled:opacity-50';

/** Choose the layout and what to print, then print */
function PrintToolbar({
  book,
  layouts,
  config,
  setConfig,
  scope,
  setScope,
  chapter,
  setChapter,
  isPrinting,
  onPrint,
}: {
  book: string;
  layouts: Layout[];
  config: string;
  setConfig: (config: string) => void;
  scope: Scope;
  setScope: (scope: Scope) => void;
  chapter: number;
  setChapter: (chapter: number) => void;
  isPrinting: boolean;
  onPrint: () => void;
}) {
  const chapterCount = getChaptersForBook(Canon.bookIdToNumber(book));
  const chapterNumbers = Array.from(
    { length: Math.max(chapterCount, chapter, 1) },
    (_, i) => i + 1,
  );
  const projectLayouts = layouts.filter((layout) => layout.kind === 'config');
  const templateLayouts = layouts.filter((layout) => layout.kind === 'template');
  const selectedLayout = layouts.find((layout) => layout.id === config);

  return (
    <div className="tw:sticky tw:top-0 tw:z-10 tw:mb-4 tw:flex tw:flex-wrap tw:items-center tw:gap-x-4 tw:gap-y-2 tw:border-b tw:border-border tw:bg-background tw:pb-3 tw:pt-1">
      <label className="tw:flex tw:items-center tw:gap-2 tw:text-sm">
        Layout
        <select
          className={controlClassName}
          value={config}
          onChange={(event) => setConfig(event.target.value)}
          disabled={isPrinting}
        >
          <optgroup label="This project's layouts">
            {projectLayouts.map((layout) => (
              <option key={layout.id} value={layout.id}>
                {layout.name}
              </option>
            ))}
          </optgroup>
          {templateLayouts.length > 0 && (
            <optgroup label="New from a PTXprint template">
              {templateLayouts.map((layout) => (
                <option key={layout.id} value={layout.id} title={layout.description}>
                  {layout.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>

      <fieldset className="tw:flex tw:items-center tw:gap-3 tw:text-sm" disabled={isPrinting}>
        <legend className="tw:sr-only">What to print</legend>
        <label className="tw:flex tw:items-center tw:gap-1">
          <input
            type="radio"
            name="scope"
            checked={scope === 'book'}
            onChange={() => setScope('book')}
          />
          {bookName(book)}
        </label>
        <label className="tw:flex tw:items-center tw:gap-1">
          <input
            type="radio"
            name="scope"
            checked={scope === 'chapter'}
            onChange={() => setScope('chapter')}
          />
          Chapter
        </label>
        <select
          aria-label="Chapter"
          className={controlClassName}
          value={chapter}
          onChange={(event) => {
            setChapter(Number(event.target.value));
            setScope('chapter');
          }}
        >
          {chapterNumbers.map((number) => (
            <option key={number} value={number}>
              {number}
            </option>
          ))}
        </select>
      </fieldset>

      <button
        type="button"
        className="tw:rounded tw:bg-primary tw:px-3 tw:py-1 tw:text-sm tw:font-medium tw:text-primary-foreground tw:disabled:opacity-50"
        onClick={onPrint}
        disabled={isPrinting}
      >
        {isPrinting ? 'Printing...' : 'Print'}
      </button>

      {selectedLayout?.kind === 'template' && (
        <p className="tw:w-full tw:text-xs tw:text-muted-foreground">
          {selectedLayout.description} Printing adds this layout to the project, fitted to its text.
          The first print with it takes longer.
        </p>
      )}
    </div>
  );
}

function bookName(book: string) {
  return Canon.bookIdToEnglishName(book) || book;
}

/** A print request from Project > Print: in the web view state when it opened this preview */
type PrintRequestState = Omit<PrintRequestedEvent, 'webViewId'>;

globalThis.webViewComponent = function PtxprintPreview({
  id: webViewId,
  projectId,
  useWebViewState,
  useWebViewScrollGroupScrRef,
}: WebViewProps) {
  // The preview shares the editor's scroll group, so this is the book the editor is on
  const [scrRef] = useWebViewScrollGroupScrRef();
  const editorBook = scrRef.book;
  const editorChapter = scrRef.chapterNum;

  const [chapter, setChapter] = useWebViewState<number>('chapter', 1);
  const [scope, setScope] = useWebViewState<Scope>('scope', 'book');
  const [config, setConfig] = useWebViewState<string>('config', DEFAULT_CONFIG);
  const [runId, setRunId] = useWebViewState<string | undefined>('runId', undefined);
  const [printRequest] = useWebViewState<PrintRequestState | undefined>('printRequest', undefined);
  const [handledRequestId, setHandledRequestId] = useWebViewState<string | undefined>(
    'handledPrintRequestId',
    undefined,
  );
  // The state above updates on the next render; this stops a request that arrives twice (in the
  // state and as an event) from printing twice
  const handledRequestIdRef = useRef(handledRequestId);

  const [layouts, setLayouts] = useState<Layout[]>([]);
  const [result, setResult] = useState<PrintResult>();
  const [error, setError] = useState<string>();
  const [pdfBase64, setPdfBase64] = useState<string>();
  const [isPrinting, setIsPrinting] = useState(false);
  const [isFromEarlierSession, setIsFromEarlierSession] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string>();

  // The chapter picker follows the editor
  useEffect(() => {
    if (editorChapter > 0) setChapter(editorChapter);
  }, [editorBook, editorChapter, setChapter]);

  useEffect(() => {
    if (!projectId) return undefined;
    let isCurrent = true;
    (async () => {
      try {
        const projectLayouts = await papi.commands.sendCommand('ptxprint.getLayouts', projectId);
        if (isCurrent) setLayouts(projectLayouts);
      } catch (e) {
        logger.warn(`PTXprint preview: could not list layouts: ${getErrorMessage(e)}`);
      }
    })();
    return () => {
      isCurrent = false;
    };
    // Printing with a template adds a layout to the project, so list them again after each print
  }, [projectId, result]);

  const shownLayouts = useMemo<Layout[]>(() => {
    const list: Layout[] = layouts.length
      ? layouts
      : [{ id: DEFAULT_CONFIG, name: DEFAULT_CONFIG, kind: 'config', description: '' }];
    if (list.some((layout) => layout.id === config)) return list;
    return [...list, { id: config, name: config, kind: 'config', description: '' }];
  }, [layouts, config]);

  const print = useCallback(
    async (target: { book: string; chapter?: number }) => {
      if (!projectId) return;
      const request: PrintRequest = {
        sessionId: webViewId,
        projectId,
        book: target.book,
        config,
        ...(scope === 'chapter' ? { chapter: target.chapter ?? chapter } : {}),
      };
      setIsPrinting(true);
      setIsFromEarlierSession(false);
      setResult(undefined);
      setError(undefined);
      setPdfBase64(undefined);
      setSaveMessage(undefined);
      try {
        setRunId(await papi.commands.sendCommand('ptxprint.startPrint', request));
      } catch (e) {
        logger.error(`PTXprint preview: could not start printing: ${getErrorMessage(e)}`);
        setError(`Could not start printing: ${getErrorMessage(e)}`);
        setIsPrinting(false);
      }
    },
    [webViewId, projectId, config, scope, chapter, setRunId],
  );

  const handlePrintRequest = useCallback(
    (request: PrintRequestState) => {
      if (request.requestId === handledRequestIdRef.current) return;
      handledRequestIdRef.current = request.requestId;
      setHandledRequestId(request.requestId);
      print({ book: request.book, chapter: request.chapter });
    },
    [print, setHandledRequestId],
  );

  // Project > Print opened this preview
  useEffect(() => {
    if (printRequest && projectId) handlePrintRequest(printRequest);
  }, [printRequest, projectId, handlePrintRequest]);

  // Project > Print was selected again while this preview is open
  useEffect(() => {
    const unsubscribe = papi.network.getNetworkEvent('ptxprint.printRequested')((event) => {
      if (event.webViewId === webViewId) handlePrintRequest(event);
    });
    return () => {
      unsubscribe();
    };
  }, [webViewId, handlePrintRequest]);

  // Wait for the run to finish. Each request waits a few seconds, which keeps it well inside the
  // platform's request timeout however long PTXprint takes.
  useEffect(() => {
    if (!runId) return undefined;
    const poll = { isCurrent: true };
    setIsPrinting(true);
    (async () => {
      try {
        let status = await papi.commands.sendCommand('ptxprint.getPrintStatus', runId);
        while (poll.isCurrent && status.state === 'running')
          // eslint-disable-next-line no-await-in-loop
          status = await papi.commands.sendCommand('ptxprint.getPrintStatus', runId);
        if (!poll.isCurrent) return;
        if (status.state === 'done') setResult(status.result);
        else if (status.state === 'unknown') setIsFromEarlierSession(true);
      } catch (e) {
        logger.error(`PTXprint preview: could not get the print result: ${getErrorMessage(e)}`);
        if (poll.isCurrent) setError(`Could not get the print result: ${getErrorMessage(e)}`);
      } finally {
        if (poll.isCurrent) setIsPrinting(false);
      }
    })();
    return () => {
      poll.isCurrent = false;
    };
  }, [runId]);

  useEffect(() => {
    if (!runId || !result?.pdfPath) return undefined;
    let isCurrent = true;
    (async () => {
      try {
        const pdf = await papi.commands.sendCommand('ptxprint.getPdf', runId);
        if (isCurrent) setPdfBase64(pdf);
      } catch (e) {
        if (isCurrent) setError(`Could not load the PDF: ${getErrorMessage(e)}`);
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [runId, result]);

  const save = useCallback(async () => {
    if (!runId) return;
    setIsSaving(true);
    setSaveMessage(undefined);
    try {
      const savedPath = await papi.commands.sendCommand('ptxprint.savePdf', runId);
      if (savedPath) setSaveMessage(`Saved to ${savedPath}`);
    } catch (e) {
      setSaveMessage(`Could not save the PDF: ${getErrorMessage(e)}`);
    } finally {
      setIsSaving(false);
    }
  }, [runId]);

  // TODO: localize these strings
  if (!projectId)
    return (
      <div className="tw:p-4 tw:text-foreground">
        <p>This preview has no project. Select Project &gt; Print in a Scripture editor.</p>
      </div>
    );

  const printed = result
    ? `${bookName(result.book)}${result.chapter ? ` ${result.chapter}` : ''}`
    : undefined;

  let content;
  if (isPrinting)
    content = (
      <p role="status" aria-live="polite">
        Printing with PTXprint...
      </p>
    );
  else if (error)
    content = (
      <p role="alert" className="tw:font-semibold tw:text-destructive">
        {error}
      </p>
    );
  else if (isFromEarlierSession)
    content = <p>This preview has closed since it was made. Select Print to make it again.</p>;
  else if (!result) content = undefined;
  else if (result.status === 'error')
    content = (
      <div role="alert">
        <p className="tw:font-semibold tw:text-destructive">{result.message}</p>
        <LogDetails result={result} />
      </div>
    );
  else
    content = (
      <>
        {result.book !== editorBook && (
          <p role="status" className="tw:mb-3 tw:rounded tw:bg-muted tw:p-2 tw:text-sm">
            This preview shows {bookName(result.book)}. The editor is on {bookName(editorBook)}.
            Select Print to preview it.
          </p>
        )}
        {result.status === 'warning' && (
          <div role="alert" className="tw:mb-4">
            <p className="tw:font-semibold">{result.message}</p>
            <LogDetails result={result} />
          </div>
        )}
        <div className="tw:mb-3 tw:flex tw:flex-wrap tw:items-center tw:gap-x-3 tw:gap-y-1 tw:text-sm">
          <span>
            {printed},{' '}
            {shownLayouts.find((layout) => layout.id === result.config)?.name ?? result.config}
          </span>
          <button
            type="button"
            className="tw:rounded tw:border tw:border-input tw:px-3 tw:py-1 tw:text-sm tw:disabled:opacity-50"
            onClick={save}
            disabled={isSaving || !pdfBase64}
          >
            {isSaving ? 'Saving...' : 'Save PDF...'}
          </button>
          {saveMessage && (
            <span role="status" className="tw:select-all tw:text-xs tw:text-muted-foreground">
              {saveMessage}
            </span>
          )}
        </div>
        {pdfBase64 && <PdfPages pdfBase64={pdfBase64} />}
      </>
    );

  return (
    <div className="tw:px-4 tw:pb-4 tw:text-foreground">
      <PrintToolbar
        book={editorBook}
        layouts={shownLayouts}
        config={config}
        setConfig={setConfig}
        scope={scope}
        setScope={setScope}
        chapter={chapter}
        setChapter={setChapter}
        isPrinting={isPrinting}
        onPrint={() => print({ book: editorBook, chapter })}
      />
      {content}
    </div>
  );
};
