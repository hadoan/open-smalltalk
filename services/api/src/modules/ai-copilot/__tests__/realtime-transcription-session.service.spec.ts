import { describe, expect, it } from "vitest";
import { RealtimeTranscriptionSessionService } from "../application/services/realtime-transcription-session.service";

describe("RealtimeTranscriptionSessionService", () => {
  it("merges chunk text in sequence order", () => {
    const service = new RealtimeTranscriptionSessionService();
    const tenantId = "tenant-1";
    const userId = "user-1";
    const sessionId = "session-1";

    service.startSession({ tenantId, userId, sessionId });
    service.appendChunk({
      tenantId,
      userId,
      sessionId,
      sequence: 2,
      text: "Welt",
      language: "de",
    });
    const snapshot = service.appendChunk({
      tenantId,
      userId,
      sessionId,
      sequence: 1,
      text: "Hallo",
      language: "de",
    });

    expect(snapshot.status).toBe("active");
    expect(snapshot.text).toBe("Hallo Welt");
    expect(snapshot.lastSequence).toBe(2);
    expect(snapshot.language).toBe("de");
  });

  it("deduplicates cumulative snapshot transcripts", () => {
    const service = new RealtimeTranscriptionSessionService();
    const tenantId = "tenant-3";
    const userId = "user-3";
    const sessionId = "session-3";

    service.startSession({ tenantId, userId, sessionId });
    service.appendChunk({
      tenantId,
      userId,
      sessionId,
      sequence: 1,
      text: "Hallo",
      language: "de",
    });
    service.appendChunk({
      tenantId,
      userId,
      sessionId,
      sequence: 2,
      text: "Hallo wie geht es dir",
      language: "de",
    });
    const snapshot = service.appendChunk({
      tenantId,
      userId,
      sessionId,
      sequence: 3,
      text: "Hallo wie geht es dir heute",
      language: "de",
    });

    expect(snapshot.text).toBe("Hallo wie geht es dir heute");
    expect(snapshot.lastSequence).toBe(3);
  });

  it("marks session as closed", () => {
    const service = new RealtimeTranscriptionSessionService();
    const tenantId = "tenant-2";
    const userId = "user-2";
    const sessionId = "session-2";

    service.startSession({ tenantId, userId, sessionId });
    const snapshot = service.closeSession({ tenantId, userId, sessionId });

    expect(snapshot.status).toBe("closed");
  });
});
