const HISTORY_ROOT = "game-history/sessions/";
const SESSION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,100}$/;
const MAX_FRAME_BYTES = 512_000;

type HistoryBucket = Pick<R2Bucket, "get" | "list" | "put">;

export interface GameHistoryEnv {
  HISTORY?: HistoryBucket;
}

interface GameHistoryFrame {
  schemaVersion: 1;
  sessionId: string;
  sequence: number;
  recordedAt: string;
  tableConfig: unknown;
  view: unknown;
}

interface GameHistorySession {
  schemaVersion: 1;
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  latestSequence: number;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function isGameHistoryFrame(value: unknown): value is GameHistoryFrame {
  if (!value || typeof value !== "object") return false;
  const frame = value as Partial<GameHistoryFrame>;
  return (
    frame.schemaVersion === 1 &&
    typeof frame.sessionId === "string" &&
    SESSION_ID_PATTERN.test(frame.sessionId) &&
    Number.isInteger(frame.sequence) &&
    (frame.sequence ?? -1) >= 0 &&
    typeof frame.recordedAt === "string" &&
    "view" in frame
  );
}

function framePrefix(sessionId: string): string {
  return `${HISTORY_ROOT}${sessionId}/frames/`;
}

function sessionKey(sessionId: string): string {
  return `${HISTORY_ROOT}${sessionId}/session.json`;
}

async function listAllKeys(
  bucket: HistoryBucket,
  prefix: string,
): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;

  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  return keys.sort();
}

async function readSession(
  bucket: HistoryBucket,
  sessionId: string,
): Promise<GameHistoryFrame[]> {
  const keys = await listAllKeys(bucket, framePrefix(sessionId));
  const frames = await Promise.all(
    keys.map(async (key) => {
      const object = await bucket.get(key);
      if (!object) return null;
      const frame = JSON.parse(await object.text()) as unknown;
      return isGameHistoryFrame(frame) ? frame : null;
    }),
  );
  return frames
    .filter((frame): frame is GameHistoryFrame => frame !== null)
    .sort((left, right) => left.sequence - right.sequence);
}

async function readSessionManifest(
  bucket: HistoryBucket,
  key: string,
): Promise<GameHistorySession | null> {
  const object = await bucket.get(key);
  if (!object) return null;
  const manifest = JSON.parse(await object.text()) as Partial<GameHistorySession>;
  return manifest.schemaVersion === 1 &&
    typeof manifest.sessionId === "string" &&
    SESSION_ID_PATTERN.test(manifest.sessionId) &&
    typeof manifest.createdAt === "string" &&
    typeof manifest.updatedAt === "string" &&
    Number.isInteger(manifest.latestSequence)
    ? (manifest as GameHistorySession)
    : null;
}

export async function handleGameHistoryRequest(
  request: Request,
  env: GameHistoryEnv,
): Promise<Response> {
  const bucket = env.HISTORY;
  if (!bucket) {
    return jsonResponse({ error: "Game history storage is unavailable." }, 503);
  }

  const requestUrl = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (origin && origin !== requestUrl.origin) {
    return jsonResponse({ error: "Cross-origin writes are not allowed." }, 403);
  }

  if (request.method === "POST") {
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "A valid JSON frame is required." }, 400);
    }

    if (!isGameHistoryFrame(payload)) {
      return jsonResponse({ error: "Invalid game history frame." }, 400);
    }

    const body = JSON.stringify(payload, null, 2);
    if (new TextEncoder().encode(body).byteLength > MAX_FRAME_BYTES) {
      return jsonResponse({ error: "Game history frame is too large." }, 413);
    }

    const key = `${framePrefix(payload.sessionId)}${String(
      payload.sequence,
    ).padStart(8, "0")}.json`;
    await bucket.put(key, body, {
      httpMetadata: { contentType: "application/json" },
      customMetadata: {
        sessionId: payload.sessionId,
        sequence: String(payload.sequence),
        recordedAt: payload.recordedAt,
      },
    });

    const manifestKey = sessionKey(payload.sessionId);
    const existingManifest = await readSessionManifest(bucket, manifestKey);
    const manifest: GameHistorySession = {
      schemaVersion: 1,
      sessionId: payload.sessionId,
      createdAt: existingManifest
        ? [existingManifest.createdAt, payload.recordedAt].sort()[0]
        : payload.recordedAt,
      updatedAt: existingManifest
        ? [existingManifest.updatedAt, payload.recordedAt].sort().at(-1)!
        : payload.recordedAt,
      latestSequence: Math.max(
        existingManifest?.latestSequence ?? 0,
        payload.sequence,
      ),
    };
    await bucket.put(manifestKey, JSON.stringify(manifest, null, 2), {
      httpMetadata: { contentType: "application/json" },
    });

    return jsonResponse({ saved: true, key }, 201);
  }

  if (request.method === "GET") {
    const sessionId = requestUrl.searchParams.get("sessionId") ?? "";
    if (!sessionId) {
      const keys = await listAllKeys(bucket, HISTORY_ROOT);
      const sessions = (
        await Promise.all(
          keys
            .filter((key) => key.endsWith("/session.json"))
            .map((key) => readSessionManifest(bucket, key)),
        )
      )
        .filter(
          (session): session is GameHistorySession => session !== null,
        )
        .sort((left, right) =>
          right.updatedAt.localeCompare(left.updatedAt),
        );
      return jsonResponse({ sessions });
    }

    if (!SESSION_ID_PATTERN.test(sessionId)) {
      return jsonResponse({ error: "A valid sessionId is required." }, 400);
    }

    const frames = await readSession(bucket, sessionId);
    const body = JSON.stringify(
      {
        schemaVersion: 1,
        sessionId,
        exportedAt: new Date().toISOString(),
        frames,
      },
      null,
      2,
    );
    const download = requestUrl.searchParams.get("download") === "1";

    return new Response(body, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/json; charset=utf-8",
        ...(download
          ? {
              "Content-Disposition": `attachment; filename="poker-history-${sessionId}.json"`,
            }
          : {}),
      },
    });
  }

  return jsonResponse({ error: "Method not allowed." }, 405);
}
