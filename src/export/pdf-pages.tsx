import { logger } from '@papi/frontend';
import { getDocument, PDFDocumentProxy } from 'pdfjs-dist';
import * as pdfjsWorkerModule from 'pdfjs-dist/build/pdf.worker.mjs';
import { useEffect, useRef, useState } from 'react';

// Web views may not start workers (CSP `worker-src 'none'`), so pdf.js runs its worker code on the
// main thread. It looks for the worker module on `globalThis.pdfjsWorker` before trying to start or
// download a worker.
globalThis.pdfjsWorker = pdfjsWorkerModule;

/** Gap between pages, in CSS pixels */
const PAGE_GAP = 16;
/** Pages are never drawn wider than this, so a wide panel does not make them huge */
const MAX_PAGE_WIDTH = 900;

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Draws every page of a PDF onto its own canvas, fitted to the width of the container */
export default function PdfPages({
  pdfBase64,
  pageLabel,
  onError,
}: {
  pdfBase64: string;
  /** Accessible name of a page, given its number */
  pageLabel: (pageNumber: number) => string;
  onError: (message: string) => void;
}) {
  // React refs start as null
  // eslint-disable-next-line no-null/no-null
  const containerRef = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [width, setWidth] = useState(0);
  // Kept in refs so new callbacks from each render of the panel do not open the PDF again, which
  // would redraw every page and jump back to the top
  const pageLabelRef = useRef(pageLabel);
  pageLabelRef.current = pageLabel;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    let isCurrent = true;
    const loadingTask = getDocument({ data: base64ToBytes(pdfBase64) });
    (async () => {
      try {
        const document = await loadingTask.promise;
        if (isCurrent) setPdf(document);
      } catch (e) {
        logger.error(`PTXprint export: could not open the PDF: ${e}`);
        if (isCurrent) onErrorRef.current(String(e));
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
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.min(MAX_PAGE_WIDTH, Math.floor(entry.contentRect.width))),
    );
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
        canvas.className = 'tw:mx-auto tw:block tw:bg-white tw:shadow-md';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', pageLabelRef.current(pageNumber));
        // Replace each page where it is, so a redraw (such as after a resize) keeps the scroll place
        const existing = container.children[pageNumber - 1];
        if (existing) existing.replaceWith(canvas);
        else container.append(canvas);
        const renderTask = page.render({ canvas, viewport });
        renderTasks.push(renderTask);
        // eslint-disable-next-line no-await-in-loop
        await renderTask.promise.catch((e) => {
          if (run.isCurrent)
            logger.warn(`PTXprint export: page ${pageNumber} did not render: ${e}`);
        });
      }
      // Pages left from a longer PDF
      while (run.isCurrent && container.children.length > pdf.numPages)
        container.lastElementChild?.remove();
    })();

    return () => {
      run.isCurrent = false;
      renderTasks.forEach((task) => task.cancel());
    };
  }, [pdf, width]);

  return <div ref={containerRef} className="tw:w-full" />;
}
