import { Injectable } from "@nestjs/common";

type SessionKey = string;

export type RealtimeTranscriptionSessionSnapshot = {
  sessionId: string;
  status: "idle" | "active" | "closed" | "error";
  text: string;
  language?: string;
  lastSequence: number;
  updatedAt: string;
  error?: string;
};

type SessionState = {
  tenantId: string;
  userId: string;
  sessionId: string;
  status: RealtimeTranscriptionSessionSnapshot["status"];
  chunks: Map<number, string>;
  language?: string;
  error?: string;
  updatedAt: Date;
};

const buildKey = (tenantId: string, userId: string, sessionId: string): SessionKey =>
  `${tenantId}:${userId}:${sessionId}`;

const normalizeText = (value: string): string => value.trim().replace(/\s+/g, " ");

const computeOverlap = (left: string, right: string): number => {
  const max = Math.min(left.length, right.length);
  for (let size = max; size > 0; size -= 1) {
    if (left.slice(-size) === right.slice(0, size)) {
      return size;
    }
  }
  return 0;
};

const mergeChunks = (chunks: Map<number, string>): { text: string; lastSequence: number } => {
  const ordered = Array.from(chunks.entries())
    .sort((a, b) => a[0] - b[0])
    .map((entry) => normalizeText(entry[1]))
    .filter(Boolean);

  let text = "";
  for (const fragment of ordered) {
    if (!text) {
      text = fragment;
      continue;
    }

    // Cumulative snapshots from recorder (same transcript, later supersets).
    if (fragment.startsWith(text)) {
      text = fragment;
      continue;
    }

    // Older or partial regressions arriving out of order / retries.
    if (text.startsWith(fragment)) {
      continue;
    }

    const overlap = computeOverlap(text, fragment);
    if (overlap > 0) {
      text = normalizeText(`${text}${fragment.slice(overlap)}`);
      continue;
    }

    text = normalizeText(`${text} ${fragment}`);
  }

  const lastSequence =
    chunks.size > 0 ? Math.max(...Array.from(chunks.keys())) : 0;
  return { text, lastSequence };
};

@Injectable()
export class RealtimeTranscriptionSessionService {
  private readonly sessions = new Map<SessionKey, SessionState>();
  private static readonly MAX_CHUNKS_PER_SESSION = 120;

  startSession(params: { tenantId: string; userId: string; sessionId: string }) {
    const now = new Date();
    const key = buildKey(params.tenantId, params.userId, params.sessionId);
    this.sessions.set(key, {
      tenantId: params.tenantId,
      userId: params.userId,
      sessionId: params.sessionId,
      status: "active",
      chunks: new Map<number, string>(),
      updatedAt: now,
    });
    return this.getSnapshot(params);
  }

  getSnapshot(params: {
    tenantId: string;
    userId: string;
    sessionId: string;
  }): RealtimeTranscriptionSessionSnapshot {
    const key = buildKey(params.tenantId, params.userId, params.sessionId);
    const session = this.sessions.get(key);
    if (!session) {
      return {
        sessionId: params.sessionId,
        status: "idle",
        text: "",
        lastSequence: 0,
        updatedAt: new Date().toISOString(),
      };
    }
    const merged = mergeChunks(session.chunks);
    return {
      sessionId: session.sessionId,
      status: session.status,
      text: merged.text,
      language: session.language,
      lastSequence: merged.lastSequence,
      updatedAt: session.updatedAt.toISOString(),
      error: session.error,
    };
  }

  appendChunk(params: {
    tenantId: string;
    userId: string;
    sessionId: string;
    sequence: number;
    text: string;
    language?: string;
  }): RealtimeTranscriptionSessionSnapshot {
    const key = buildKey(params.tenantId, params.userId, params.sessionId);
    const now = new Date();
    const existing = this.sessions.get(key) ?? {
      tenantId: params.tenantId,
      userId: params.userId,
      sessionId: params.sessionId,
      status: "active" as const,
      chunks: new Map<number, string>(),
      updatedAt: now,
    };
    existing.status = "active";
    if (params.text.trim()) {
      existing.chunks.set(params.sequence, params.text.trim());
      if (existing.chunks.size > RealtimeTranscriptionSessionService.MAX_CHUNKS_PER_SESSION) {
        const oldestSequence = Math.min(...Array.from(existing.chunks.keys()));
        existing.chunks.delete(oldestSequence);
      }
    }
    if (params.language) {
      existing.language = params.language;
    }
    existing.error = undefined;
    existing.updatedAt = now;
    this.sessions.set(key, existing);
    return this.getSnapshot(params);
  }

  markError(params: {
    tenantId: string;
    userId: string;
    sessionId: string;
    error: string;
  }): RealtimeTranscriptionSessionSnapshot {
    const key = buildKey(params.tenantId, params.userId, params.sessionId);
    const now = new Date();
    const existing = this.sessions.get(key) ?? {
      tenantId: params.tenantId,
      userId: params.userId,
      sessionId: params.sessionId,
      status: "error" as const,
      chunks: new Map<number, string>(),
      updatedAt: now,
    };
    existing.status = "error";
    existing.error = params.error;
    existing.updatedAt = now;
    this.sessions.set(key, existing);
    return this.getSnapshot(params);
  }

  closeSession(params: {
    tenantId: string;
    userId: string;
    sessionId: string;
  }): RealtimeTranscriptionSessionSnapshot {
    const key = buildKey(params.tenantId, params.userId, params.sessionId);
    const existing = this.sessions.get(key);
    if (!existing) {
      return this.getSnapshot(params);
    }
    existing.status = "closed";
    existing.updatedAt = new Date();
    this.sessions.set(key, existing);
    return this.getSnapshot(params);
  }
}
