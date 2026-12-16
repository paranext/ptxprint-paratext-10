/** Pdf.js ships no types for its worker module. We only need it to exist. */
declare module 'pdfjs-dist/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown;
}

// eslint-disable-next-line vars-on-top, no-var
declare var pdfjsWorker: unknown;
