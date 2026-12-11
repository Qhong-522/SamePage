import ePub from 'epubjs';
import type { BookFormat, BookRecord } from '../types';
import { computeSha256 } from '../utils/hash';
import { createPdfDocumentParams, pdfjsLib } from './pdfWorker';
import { decodeTxtBuffer } from './txtParser';

export function detectBookFormat(file: File): BookFormat | null {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.epub')) return 'epub';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.txt')) return 'txt';

  if (file.type === 'application/epub+zip') return 'epub';
  if (file.type === 'application/pdf') return 'pdf';
  if (file.type === 'text/plain') return 'txt';
  return null;
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.(epub|pdf|txt)$/i, '').trim() || fileName;
}

async function blobUrlToResizedDataUrl(blobUrl: string, maxWidth = 340): Promise<string | undefined> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Cover decode failed'));
      el.src = blobUrl;
    });
    const ratio = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * ratio));
    const height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.fillStyle = '#F6F1E7';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch {
    return undefined;
  }
}

async function extractEpubMetadata(
  buffer: ArrayBuffer,
  fallbackTitle: string,
): Promise<{ title: string; author: string; coverDataUrl?: string }> {
  const book = ePub(buffer.slice(0));
  try {
    await book.ready;
    const meta = await book.loaded.metadata;
    let coverDataUrl: string | undefined;
    try {
      const coverUrl = await book.coverUrl();
      if (coverUrl) {
        coverDataUrl = await blobUrlToResizedDataUrl(coverUrl);
      }
    } catch {
      coverDataUrl = undefined;
    }
    return {
      title: meta?.title?.trim() || fallbackTitle,
      author: meta?.creator?.trim() || '',
      coverDataUrl,
    };
  } finally {
    try {
      book.destroy();
    } catch {
      // Ignore epubjs destroy quirks.
    }
  }
}

async function extractPdfMetadata(
  buffer: ArrayBuffer,
  fallbackTitle: string,
): Promise<{ title: string; author: string; pageCount: number; coverDataUrl?: string }> {
  const loadingTask = pdfjsLib.getDocument(createPdfDocumentParams(buffer));
  const pdf = await loadingTask.promise;
  try {
    let title = fallbackTitle;
    let author = '';
    try {
      const meta = await pdf.getMetadata();
      const info = meta?.info as { Title?: string; Author?: string } | undefined;
      if (info?.Title && info.Title.trim() && info.Title.trim().toLowerCase() !== 'untitled') {
        title = info.Title.trim();
      }
      if (info?.Author && info.Author.trim()) {
        author = info.Author.trim();
      }
    } catch {
      // Fall back to filename.
    }

    let coverDataUrl: string | undefined;
    try {
      const page = await pdf.getPage(1);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetWidth = 340;
      const scale = Math.min(2, targetWidth / Math.max(1, baseViewport.width));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        coverDataUrl = canvas.toDataURL('image/jpeg', 0.8);
      }
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      coverDataUrl = undefined;
    }

    return {
      title,
      author,
      pageCount: pdf.numPages,
      coverDataUrl,
    };
  } finally {
    await pdf.destroy();
  }
}

export async function importBookFile(
  file: File,
): Promise<{ record: BookRecord; data: ArrayBuffer }> {
  const format = detectBookFormat(file);
  if (!format) {
    throw new Error('暂仅支持 EPUB、PDF、TXT 三种电子书格式。');
  }
  if (file.size === 0) {
    throw new Error('所选文件为空，请重新选择有效的电子书文件。');
  }

  let data: ArrayBuffer;
  try {
    data = await file.arrayBuffer();
  } catch {
    throw new Error('读取本地文件失败，请确认文件未被移动或锁定。');
  }

  const hash = await computeSha256(data);
  const fallbackTitle = stripExtension(file.name);
  const now = Date.now();

  try {
    if (format === 'epub') {
      const meta = await extractEpubMetadata(data, fallbackTitle);
      return {
        record: {
          hash,
          title: meta.title,
          author: meta.author,
          format,
          fileName: file.name,
          fileSize: file.size,
          coverDataUrl: meta.coverDataUrl,
          addedAt: now,
          lastOpenedAt: now,
        },
        data,
      };
    }

    if (format === 'pdf') {
      const meta = await extractPdfMetadata(data, fallbackTitle);
      return {
        record: {
          hash,
          title: meta.title,
          author: meta.author,
          format,
          fileName: file.name,
          fileSize: file.size,
          pageCount: meta.pageCount,
          coverDataUrl: meta.coverDataUrl,
          addedAt: now,
          lastOpenedAt: now,
        },
        data,
      };
    }

    // Validate TXT decodes cleanly on a sample slice (or full small file).
    decodeTxtBuffer(data.slice(0, Math.min(data.byteLength, 256 * 1024)));
    return {
      record: {
        hash,
        title: fallbackTitle,
        author: '',
        format: 'txt',
        fileName: file.name,
        fileSize: file.size,
        addedAt: now,
        lastOpenedAt: now,
      },
      data,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    if (format === 'pdf') {
      throw new Error(`PDF 解析失败，文件可能已损坏或受密码保护。${detail ? `（${detail}）` : ''}`);
    }
    if (format === 'epub') {
      throw new Error(`EPUB 解析失败，请确认文件为未加密的标准 EPUB 格式。${detail ? `（${detail}）` : ''}`);
    }
    throw new Error(`电子书解析失败。${detail ? `（${detail}）` : ''}`);
  }
}
