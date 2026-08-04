import assert from "node:assert/strict";
import test from "node:test";
import {
  handleGameHistoryRequest,
  type GameHistoryEnv,
} from "../worker/game-history";

class MemoryHistoryBucket {
  private readonly objects = new Map<string, string>();

  async put(key: string, value: string): Promise<void> {
    this.objects.set(key, value);
  }

  async get(key: string) {
    const value = this.objects.get(key);
    return value === undefined
      ? null
      : {
          text: async () => value,
        };
  }

  async list(options: { prefix?: string }) {
    const prefix = options.prefix ?? "";
    return {
      objects: [...this.objects.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => ({ key })),
      truncated: false,
      delimitedPrefixes: [],
    };
  }
}

test("game history frames persist and export in sequence", async () => {
  const bucket = new MemoryHistoryBucket();
  const env = {
    HISTORY: bucket,
  } as unknown as GameHistoryEnv;
  const sessionId = "session-test-history";

  for (const sequence of [2, 1]) {
    const response = await handleGameHistoryRequest(
      new Request("http://localhost/api/game-history", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost",
        },
        body: JSON.stringify({
          schemaVersion: 1,
          sessionId,
          sequence,
          recordedAt: `2026-07-31T00:00:0${sequence}.000Z`,
          tableConfig: { smallBlind: 1, bigBlind: 2 },
          view: { action: sequence === 1 ? "deal" : "call" },
        }),
      }),
      env,
    );
    assert.equal(response.status, 201);
  }

  const exportResponse = await handleGameHistoryRequest(
    new Request(
      `http://localhost/api/game-history?sessionId=${sessionId}&download=1`,
    ),
    env,
  );
  assert.equal(exportResponse.status, 200);
  assert.match(
    exportResponse.headers.get("content-disposition") ?? "",
    /attachment/,
  );

  const exported = (await exportResponse.json()) as {
    frames: Array<{ sequence: number; view: { action: string } }>;
  };
  assert.deepEqual(
    exported.frames.map((frame) => frame.sequence),
    [1, 2],
  );
  assert.deepEqual(
    exported.frames.map((frame) => frame.view.action),
    ["deal", "call"],
  );

  const sessionsResponse = await handleGameHistoryRequest(
    new Request("http://localhost/api/game-history"),
    env,
  );
  assert.equal(sessionsResponse.status, 200);
  const sessionIndex = (await sessionsResponse.json()) as {
    sessions: Array<{
      sessionId: string;
      latestSequence: number;
      createdAt: string;
      updatedAt: string;
    }>;
  };
  assert.equal(sessionIndex.sessions.length, 1);
  assert.equal(sessionIndex.sessions[0].sessionId, sessionId);
  assert.equal(sessionIndex.sessions[0].latestSequence, 2);
  assert.equal(sessionIndex.sessions[0].createdAt, "2026-07-31T00:00:01.000Z");
  assert.equal(sessionIndex.sessions[0].updatedAt, "2026-07-31T00:00:02.000Z");
});
