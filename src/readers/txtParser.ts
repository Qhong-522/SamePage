import type { TocItem } from '../types';

export interface ParsedTxtChapter {
  index: number;
  title: string;
  paragraphs: string[];
  charStart: number;
  charLength: number;
}

export interface ParsedTxtBook {
  encoding: string;
  chapters: ParsedTxtChapter[];
  totalChars: number;
  toc: TocItem[];
}

const CHAPTER_PATTERNS: RegExp[] = [
  /^第\s*[零一二三四五六七八九十百千万两〇0-9]+\s*[章节回卷部篇集幕](?:[\s:：、.\-—·].{0,48})?$/,
  /^(?:引子|楔子|序|序言|序章|前言|自序|导言|导读|后记|尾声|终章|结语|大结局|后序)(?:[\s:：、.\-—·].{0,36})?$/,
  /^(?:番外|附录|外传)(?:[\s:：、.\-—·0-9一二三四五六七八九十].{0,40})?$/,
  /^(?:Chapter|CHAPTER|Part|PART|Section|SECTION|Book|BOOK)\s+(?:[0-9]{1,4}|[IVXLCDM]{1,8}|One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten)(?:[\s:：.\-—].{0,60})?$/,
  /^(?:Prologue|PROLOGUE|Epilogue|EPILOGUE|Preface|PREFACE|Introduction|INTRODUCTION)(?:[\s:：.\-—].{0,48})?$/,
  /^[卷部]\s*[零一二三四五六七八九十百千万两〇0-9]+(?:[\s:：、.\-—].{0,40})?$/,
  /^[一二三四五六七八九十百]+、.{1,34}$/,
];

function isHeadingCandidate(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 58) return false;
  if (/[。！？!?；;”"」』]$/.test(trimmed) && !/^第\s*[零一二三四五六七八九十百千万两〇0-9]+\s*[章节回]/.test(trimmed)) {
    return false;
  }
  return CHAPTER_PATTERNS.some((re) => re.test(trimmed));
}

export function decodeTxtBuffer(buffer: ArrayBuffer): { text: string; encoding: string } {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(3)),
      encoding: 'UTF-8 (BOM)',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le', { fatal: false }).decode(bytes.subarray(2)),
      encoding: 'UTF-16LE',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder('utf-16be', { fatal: false }).decode(bytes.subarray(2)),
      encoding: 'UTF-16BE',
    };
  }
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: utf8, encoding: 'UTF-8' };
  } catch {
    try {
      const gb18030 = new TextDecoder('gb18030', { fatal: false }).decode(bytes);
      return { text: gb18030, encoding: 'GB18030' };
    } catch {
      const gbk = new TextDecoder('gbk', { fatal: false }).decode(bytes);
      return { text: gbk, encoding: 'GBK' };
    }
  }
}

function splitLongLinesIntoChapters(lines: string[], targetChars = 5200): Array<{ title: string; paragraphs: string[] }> {
  const paragraphs = lines.map((l) => l.trim()).filter(Boolean);
  if (paragraphs.length === 0) {
    return [{ title: '正文', paragraphs: ['（该文本文件内容为空）'] }];
  }
  const chapters: Array<{ title: string; paragraphs: string[] }> = [];
  let bucket: string[] = [];
  let count = 0;

  for (const para of paragraphs) {
    bucket.push(para);
    count += para.length;
    if (count >= targetChars) {
      chapters.push({
        title: `第 ${chapters.length + 1} 节`,
        paragraphs: bucket,
      });
      bucket = [];
      count = 0;
    }
  }
  if (bucket.length > 0) {
    chapters.push({
      title: chapters.length === 0 ? '正文' : `第 ${chapters.length + 1} 节`,
      paragraphs: bucket,
    });
  }
  return chapters;
}

export function parseTxtBook(buffer: ArrayBuffer): ParsedTxtBook {
  const { text, encoding } = decodeTxtBuffer(buffer);
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  // Identify candidate heading lines while skipping dense inline Table-of-Contents blocks.
  const rawHeadingIndices: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (isHeadingCandidate(lines[i])) {
      rawHeadingIndices.push(i);
    }
  }

  const headingIndices: number[] = [];
  for (let k = 0; k < rawHeadingIndices.length; k += 1) {
    const lineIdx = rawHeadingIndices[k];
    const nextIdx = k + 1 < rawHeadingIndices.length ? rawHeadingIndices[k + 1] : lines.length;
    let bodyCharsBetween = 0;
    for (let j = lineIdx + 1; j < nextIdx; j += 1) {
      bodyCharsBetween += lines[j].trim().length;
      if (bodyCharsBetween >= 24) break;
    }
    if (bodyCharsBetween >= 24 || k === rawHeadingIndices.length - 1) {
      headingIndices.push(lineIdx);
    }
  }

  let sections: Array<{ title: string; paragraphs: string[] }> = [];

  if (headingIndices.length === 0) {
    sections = splitLongLinesIntoChapters(lines);
  } else {
    const prefaceParas = lines
      .slice(0, headingIndices[0])
      .map((l) => l.trim())
      .filter(Boolean);
    if (prefaceParas.length > 0) {
      sections.push({ title: '卷首', paragraphs: prefaceParas });
    }
    for (let k = 0; k < headingIndices.length; k += 1) {
      const start = headingIndices[k];
      const end = k + 1 < headingIndices.length ? headingIndices[k + 1] : lines.length;
      const title = lines[start].trim();
      const paragraphs = lines
        .slice(start + 1, end)
        .map((l) => l.trim())
        .filter(Boolean);
      if (paragraphs.length === 0) {
        paragraphs.push(title);
      }
      sections.push({ title, paragraphs });
    }
  }

  let cursor = 0;
  const chapters: ParsedTxtChapter[] = sections.map((sec, index) => {
    const charLength = Math.max(
      1,
      sec.paragraphs.reduce((acc, p) => acc + p.length, 0),
    );
    const chapter: ParsedTxtChapter = {
      index,
      title: sec.title,
      paragraphs: sec.paragraphs,
      charStart: cursor,
      charLength,
    };
    cursor += charLength;
    return chapter;
  });

  const toc: TocItem[] = chapters.map((ch) => ({
    id: `txt-ch-${ch.index}`,
    label: ch.title,
    chapterIndex: ch.index,
  }));

  return {
    encoding,
    chapters,
    totalChars: Math.max(1, cursor),
    toc,
  };
}
