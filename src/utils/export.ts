import { HIGHLIGHT_COLORS } from '../constants/themes';
import type { Annotation, BookRecord, SamePageBackupV1 } from '../types';
import { downloadTextFile, formatDateTime, sanitizeFileName } from './format';

export function exportAnnotationsToMarkdown(book: BookRecord, annotations: Annotation[]): void {
  const active = annotations
    .filter((a) => !a.deleted)
    .sort((a, b) => a.sortKey - b.sortKey || a.createdAt - b.createdAt);

  const lines: string[] = [];
  lines.push(`# ${book.title}`);
  lines.push('');
  if (book.author) {
    lines.push(`- 作者：${book.author}`);
  }
  lines.push(`- 格式：${book.format.toUpperCase()}`);
  lines.push(`- 共计：${active.length} 条摘要 / 笔记`);
  lines.push(`- 导出时间：${formatDateTime(Date.now())}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  let lastSection = '';
  for (const item of active) {
    const section = item.chapterLabel || '正文';
    if (section !== lastSection) {
      lines.push(`## ${section}`);
      lines.push('');
      lastSection = section;
    }

    const colorName = HIGHLIGHT_COLORS[item.color]?.name ?? item.color;
    const quoteText = item.quote.trim()
      ? item.quote
          .trim()
          .split(/\r?\n/)
          .map((line) => `> ${line}`)
          .join('\n')
      : item.anchor.kind === 'pdf' && item.anchor.mode === 'box'
        ? `> [PDF 框选区域批注 · 第 ${item.anchor.page} 页]`
        : '> （无摘录文本）';

    lines.push(quoteText);
    lines.push('');
    lines.push(`*${item.authorName} · ${colorName} · ${formatDateTime(item.createdAt)}*`);
    if (item.note.trim()) {
      lines.push('');
      lines.push(item.note.trim());
    }

    const activeReplies = (item.replies ?? []).filter((r) => !r.deleted);
    if (activeReplies.length > 0) {
      lines.push('');
      lines.push('**讨论回复：**');
      for (const reply of activeReplies) {
        lines.push(`- **${reply.authorName}**（${formatDateTime(reply.createdAt)}）：${reply.content.trim()}`);
      }
    }

    lines.push('');
  }

  const filename = `${sanitizeFileName(book.title)}-同页笔记.md`;
  downloadTextFile(filename, lines.join('\n'), 'text/markdown;charset=utf-8');
}

export function exportAnnotationsToJson(book: BookRecord, annotations: Annotation[]): void {
  const payload: SamePageBackupV1 = {
    app: 'samepage',
    version: 1,
    exportedAt: Date.now(),
    bookMeta: {
      hash: book.hash,
      title: book.title,
      author: book.author,
      format: book.format,
      fileName: book.fileName,
    },
    annotations,
  };
  const filename = `${sanitizeFileName(book.title)}-samepage-backup.json`;
  downloadTextFile(filename, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
}

export function parseBackupJson(rawText: string): SamePageBackupV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('备份文件不是有效的 JSON 格式。');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as SamePageBackupV1).app !== 'samepage' ||
    (parsed as SamePageBackupV1).version !== 1 ||
    !Array.isArray((parsed as SamePageBackupV1).annotations)
  ) {
    throw new Error('未能识别为「同页 SamePage」v1 共读备份文件。');
  }
  const backup = parsed as SamePageBackupV1;
  const validAnnotations = backup.annotations.filter(
    (item): item is Annotation =>
      typeof item === 'object' &&
      item !== null &&
      typeof item.id === 'string' &&
      typeof item.bookHash === 'string' &&
      typeof item.anchor === 'object' &&
      item.anchor !== null &&
      typeof item.createdAt === 'number' &&
      typeof item.updatedAt === 'number',
  );
  return {
    ...backup,
    annotations: validAnnotations,
  };
}
