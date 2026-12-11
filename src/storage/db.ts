import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AiMessage, Annotation, BookRecord, ReaderLocation, ShelfBookSummary } from '../types';

interface SamePageDBSchema extends DBSchema {
  books: {
    key: string;
    value: BookRecord;
    indexes: { 'by-last-opened': number };
  };
  bookFiles: {
    key: string;
    value: {
      hash: string;
      data: ArrayBuffer;
    };
  };
  positions: {
    key: string;
    value: {
      bookHash: string;
      location: ReaderLocation;
    };
  };
  annotations: {
    key: string;
    value: Annotation;
    indexes: { 'by-book': string };
  };
  aiMessages: {
    key: string;
    value: AiMessage;
    indexes: { 'by-book': string };
  };
}

const DB_NAME = 'samepage-db';
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase<SamePageDBSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<SamePageDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<SamePageDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('books')) {
          const bookStore = db.createObjectStore('books', { keyPath: 'hash' });
          bookStore.createIndex('by-last-opened', 'lastOpenedAt');
        }
        if (!db.objectStoreNames.contains('bookFiles')) {
          db.createObjectStore('bookFiles', { keyPath: 'hash' });
        }
        if (!db.objectStoreNames.contains('positions')) {
          db.createObjectStore('positions', { keyPath: 'bookHash' });
        }
        if (!db.objectStoreNames.contains('annotations')) {
          const annStore = db.createObjectStore('annotations', { keyPath: 'id' });
          annStore.createIndex('by-book', 'bookHash');
        }
        if (!db.objectStoreNames.contains('aiMessages')) {
          const aiStore = db.createObjectStore('aiMessages', { keyPath: 'id' });
          aiStore.createIndex('by-book', 'bookHash');
        }
      },
    });
  }
  return dbPromise;
}

export async function saveBook(record: BookRecord, data: ArrayBuffer): Promise<void> {
  const db = await getDb();
  // Store an isolated copy so downstream PDF/EPUB workers cannot detach our persisted buffer.
  const copy = data.slice(0);
  const existing = await db.get('books', record.hash);
  const merged: BookRecord = existing
    ? {
        ...existing,
        ...record,
        coverDataUrl: record.coverDataUrl ?? existing.coverDataUrl,
        pageCount: record.pageCount ?? existing.pageCount,
        addedAt: Math.min(existing.addedAt, record.addedAt),
        lastOpenedAt: Math.max(existing.lastOpenedAt, record.lastOpenedAt),
      }
    : record;

  const tx = db.transaction(['books', 'bookFiles'], 'readwrite');
  await tx.objectStore('books').put(merged);
  await tx.objectStore('bookFiles').put({ hash: record.hash, data: copy });
  await tx.done;
}

export async function getBookRecord(hash: string): Promise<BookRecord | undefined> {
  const db = await getDb();
  return db.get('books', hash);
}

export async function getBookFile(hash: string): Promise<ArrayBuffer | undefined> {
  const db = await getDb();
  const entry = await db.get('bookFiles', hash);
  return entry?.data ? entry.data.slice(0) : undefined;
}

export async function getBookWithFile(
  hash: string,
): Promise<{ record: BookRecord; data: ArrayBuffer } | null> {
  const db = await getDb();
  const [record, file] = await Promise.all([db.get('books', hash), db.get('bookFiles', hash)]);
  if (!record || !file?.data) return null;
  return { record, data: file.data.slice(0) };
}

export async function touchBookOpened(hash: string, patch?: Partial<BookRecord>): Promise<void> {
  const db = await getDb();
  const existing = await db.get('books', hash);
  if (!existing) return;
  await db.put('books', {
    ...existing,
    ...patch,
    lastOpenedAt: Date.now(),
  });
}

export async function deleteBook(hash: string, includeAnnotations = false): Promise<void> {
  const db = await getDb();
  const storeNames: Array<'books' | 'bookFiles' | 'positions' | 'annotations' | 'aiMessages'> =
    includeAnnotations
      ? ['books', 'bookFiles', 'positions', 'annotations', 'aiMessages']
      : ['books', 'bookFiles', 'positions'];
  const tx = db.transaction(storeNames, 'readwrite');
  await tx.objectStore('books').delete(hash);
  await tx.objectStore('bookFiles').delete(hash);
  await tx.objectStore('positions').delete(hash);
  if (includeAnnotations) {
    const annStore = tx.objectStore('annotations');
    const keys = await annStore.index('by-book').getAllKeys(hash);
    for (const key of keys) {
      await annStore.delete(key);
    }
    const aiStore = tx.objectStore('aiMessages');
    const aiKeys = await aiStore.index('by-book').getAllKeys(hash);
    for (const key of aiKeys) {
      await aiStore.delete(key);
    }
  }
  await tx.done;
}

export async function listShelfBooks(): Promise<ShelfBookSummary[]> {
  const db = await getDb();
  const [books, positions, allAnnotations] = await Promise.all([
    db.getAll('books'),
    db.getAll('positions'),
    db.getAll('annotations'),
  ]);
  const posMap = new Map<string, ReaderLocation>();
  for (const item of positions) {
    posMap.set(item.bookHash, item.location);
  }
  const countMap = new Map<string, number>();
  for (const ann of allAnnotations) {
    if (!ann.deleted) {
      countMap.set(ann.bookHash, (countMap.get(ann.bookHash) ?? 0) + 1);
    }
  }
  return books
    .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
    .map((book) => ({
      ...book,
      progress: posMap.get(book.hash),
      annotationCount: countMap.get(book.hash) ?? 0,
    }));
}

export async function saveReadingPosition(bookHash: string, location: ReaderLocation): Promise<void> {
  const db = await getDb();
  await db.put('positions', { bookHash, location });
}

export async function getReadingPosition(bookHash: string): Promise<ReaderLocation | undefined> {
  const db = await getDb();
  const entry = await db.get('positions', bookHash);
  return entry?.location;
}

export async function getBookAnnotations(bookHash: string): Promise<Annotation[]> {
  const db = await getDb();
  return db.getAllFromIndex('annotations', 'by-book', bookHash);
}

export async function putAnnotation(annotation: Annotation): Promise<void> {
  const db = await getDb();
  await db.put('annotations', annotation);
}

export async function putAnnotationsBulk(annotations: Annotation[]): Promise<void> {
  if (annotations.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('annotations', 'readwrite');
  const store = tx.objectStore('annotations');
  for (const ann of annotations) {
    await store.put(ann);
  }
  await tx.done;
}

export async function getBookAiMessages(bookHash: string): Promise<AiMessage[]> {
  const db = await getDb();
  const list = await db.getAllFromIndex('aiMessages', 'by-book', bookHash);
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function putAiMessage(message: AiMessage): Promise<void> {
  const db = await getDb();
  await db.put('aiMessages', message);
}

export async function clearBookAiMessages(bookHash: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('aiMessages', 'readwrite');
  const store = tx.objectStore('aiMessages');
  const keys = await store.index('by-book').getAllKeys(bookHash);
  for (const key of keys) {
    await store.delete(key);
  }
  await tx.done;
}
