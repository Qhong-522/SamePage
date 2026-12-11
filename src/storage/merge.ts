import type { Annotation, AnnotationReply } from '../types';

function mergeReply(a: AnnotationReply, b: AnnotationReply): { reply: AnnotationReply; changedA: boolean; changedB: boolean } {
  const createdAt = Math.min(a.createdAt, b.createdAt);
  let winner = a;
  if (b.updatedAt > a.updatedAt) {
    winner = b;
  } else if (b.updatedAt === a.updatedAt) {
    if (Boolean(b.deleted) !== Boolean(a.deleted)) {
      winner = b.deleted ? b : a;
    } else if (b.content.localeCompare(a.content) > 0) {
      winner = b;
    }
  }
  const merged: AnnotationReply = {
    ...winner,
    createdAt,
  };
  const changedA =
    merged.updatedAt !== a.updatedAt ||
    Boolean(merged.deleted) !== Boolean(a.deleted) ||
    merged.content !== a.content ||
    merged.authorName !== a.authorName ||
    merged.authorColor !== a.authorColor ||
    merged.createdAt !== a.createdAt;
  const changedB =
    merged.updatedAt !== b.updatedAt ||
    Boolean(merged.deleted) !== Boolean(b.deleted) ||
    merged.content !== b.content ||
    merged.authorName !== b.authorName ||
    merged.authorColor !== b.authorColor ||
    merged.createdAt !== b.createdAt;
  return { reply: merged, changedA, changedB };
}

function mergeReplies(
  localReplies: AnnotationReply[],
  incomingReplies: AnnotationReply[],
): { replies: AnnotationReply[]; changedLocal: boolean; changedIncoming: boolean } {
  const map = new Map<string, AnnotationReply>();
  let changedLocal = false;
  let changedIncoming = false;

  for (const r of localReplies) {
    map.set(r.id, r);
  }
  const incomingIds = new Set<string>();
  for (const r of incomingReplies) {
    incomingIds.add(r.id);
    const existing = map.get(r.id);
    if (!existing) {
      map.set(r.id, r);
      changedLocal = true;
    } else {
      const res = mergeReply(existing, r);
      map.set(r.id, res.reply);
      if (res.changedA) changedLocal = true;
      if (res.changedB) changedIncoming = true;
    }
  }
  for (const r of localReplies) {
    if (!incomingIds.has(r.id)) {
      changedIncoming = true;
    }
  }

  const replies = Array.from(map.values()).sort((x, y) => x.createdAt - y.createdAt || x.id.localeCompare(y.id));
  return { replies, changedLocal, changedIncoming };
}

function pickWinningAnnotationBase(local: Annotation, incoming: Annotation): Annotation {
  if (incoming.updatedAt > local.updatedAt) return incoming;
  if (incoming.updatedAt < local.updatedAt) return local;
  if (Boolean(incoming.deleted) !== Boolean(local.deleted)) {
    return incoming.deleted ? incoming : local;
  }
  if (incoming.note !== local.note) {
    return incoming.note.localeCompare(local.note) > 0 ? incoming : local;
  }
  return local;
}

function baseDiffers(merged: Annotation, other: Annotation): boolean {
  return (
    merged.updatedAt !== other.updatedAt ||
    merged.createdAt !== other.createdAt ||
    Boolean(merged.deleted) !== Boolean(other.deleted) ||
    merged.color !== other.color ||
    merged.note !== other.note ||
    merged.quote !== other.quote ||
    merged.authorName !== other.authorName ||
    merged.authorColor !== other.authorColor
  );
}

export interface MergeAnnotationsResult {
  merged: Annotation[];
  updatedForLocal: Annotation[];
  updatedForRemote: Annotation[];
}

/**
 * Deterministic bidirectional merge keyed by id + updatedAt for annotations and
 * per-reply union merge with soft-delete tombstones so concurrent offline edits
 * never erase each other.
 */
export function mergeAnnotations(
  localList: Annotation[],
  incomingList: Annotation[],
): MergeAnnotationsResult {
  const map = new Map<string, Annotation>();
  const updatedForLocal: Annotation[] = [];
  const updatedForRemote: Annotation[] = [];

  for (const item of localList) {
    map.set(item.id, item);
  }

  const seenIncoming = new Set<string>();
  for (const incoming of incomingList) {
    seenIncoming.add(incoming.id);
    const local = map.get(incoming.id);
    if (!local) {
      const normalized: Annotation = {
        ...incoming,
        replies: [...(incoming.replies ?? [])].sort((a, b) => a.createdAt - b.createdAt),
      };
      map.set(normalized.id, normalized);
      updatedForLocal.push(normalized);
      continue;
    }

    const base = pickWinningAnnotationBase(local, incoming);
    const { replies, changedLocal: repliesChangedLocal, changedIncoming: repliesChangedIncoming } =
      mergeReplies(local.replies ?? [], incoming.replies ?? []);

    const combined: Annotation = {
      ...base,
      createdAt: Math.min(local.createdAt, incoming.createdAt),
      replies,
    };
    map.set(combined.id, combined);

    if (repliesChangedLocal || baseDiffers(combined, local)) {
      updatedForLocal.push(combined);
    }
    if (repliesChangedIncoming || baseDiffers(combined, incoming)) {
      updatedForRemote.push(combined);
    }
  }

  for (const local of localList) {
    if (!seenIncoming.has(local.id)) {
      updatedForRemote.push(local);
    }
  }

  return {
    merged: Array.from(map.values()),
    updatedForLocal,
    updatedForRemote,
  };
}
