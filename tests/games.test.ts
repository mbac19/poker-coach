import assert from "node:assert/strict";
import test from "node:test";
import { clearGamesForTest, handleGamesRequest } from "../worker/games";

test("in-memory games create, save, and load by UUID v4", async () => {
  clearGamesForTest();
  const created = await handleGamesRequest(
    new Request("http://localhost/api/games", { method: "POST" }),
  );
  assert.equal(created.status, 201);
  const { gameId } = (await created.json()) as { gameId: string };
  assert.match(
    gameId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );

  const state = { schemaVersion: 1, snapshot: { pot: 17, actor: 4 } };
  const saved = await handleGamesRequest(
    new Request(`http://localhost/api/games/${gameId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state),
    }),
  );
  assert.equal(saved.status, 200);

  const loaded = await handleGamesRequest(
    new Request(`http://localhost/api/games/${gameId}`),
  );
  assert.equal(loaded.status, 200);
  const game = (await loaded.json()) as { gameId: string; state: unknown };
  assert.equal(game.gameId, gameId);
  assert.deepEqual(game.state, state);
});

test("unknown and malformed game ids do not create games", async () => {
  clearGamesForTest();
  const unknown = await handleGamesRequest(
    new Request(
      "http://localhost/api/games/00000000-0000-4000-8000-000000000000",
    ),
  );
  assert.equal(unknown.status, 404);

  const malformed = await handleGamesRequest(
    new Request("http://localhost/api/games/not-a-game"),
  );
  assert.equal(malformed.status, 400);
});
