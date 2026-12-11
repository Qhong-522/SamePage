import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { resolveLocalAssetUrl } from '../utils/route';

// Local Vite-bundled worker asset — zero hardcoded root path or external CDN.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export function createPdfDocumentParams(data: ArrayBuffer) {
  return {
    data: new Uint8Array(data.slice(0)),
    cMapUrl: resolveLocalAssetUrl('pdfjs/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: resolveLocalAssetUrl('pdfjs/standard_fonts/'),
    isEvalSupported: false,
  };
}

export { pdfjsLib };
