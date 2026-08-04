const GAME_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_GAME_BYTES = 2_000_000;

interface StoredGame {
  gameId: string;
  createdAt: string;
  updatedAt: string;
  state: unknown;
}

type GameMemory = typeof globalThis & {
  __riverRoomGames?: Map<string, StoredGame>;
};

const gameMemory = globalThis as GameMemory;
const games =
  gameMemory.__riverRoomGames ?? new Map<string, StoredGame>();
gameMemory.__riverRoomGames = games;

function jsonResponse(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function gameIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/api\/games\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export async function handleGamesRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) {
    return jsonResponse({ error: "Cross-origin writes are not allowed." }, 403);
  }

  if (url.pathname === "/api/games" && request.method === "POST") {
    const gameId = crypto.randomUUID();
    const now = new Date().toISOString();
    games.set(gameId, {
      gameId,
      createdAt: now,
      updatedAt: now,
      state: null,
    });
    return jsonResponse({ gameId, createdAt: now }, 201);
  }

  const gameId = gameIdFromPath(url.pathname);
  if (!gameId || !GAME_ID_PATTERN.test(gameId)) {
    return jsonResponse({ error: "A valid UUID v4 game id is required." }, 400);
  }

  if (request.method === "GET") {
    const game = games.get(gameId);
    if (!game || game.state === null) {
      return jsonResponse({ error: "Game not found." }, 404);
    }
    return jsonResponse(game);
  }

  if (request.method === "PUT") {
    const existing = games.get(gameId);
    if (!existing) {
      return jsonResponse({ error: "Game not found." }, 404);
    }

    let state: unknown;
    try {
      state = await request.json();
    } catch {
      return jsonResponse({ error: "A valid JSON game state is required." }, 400);
    }

    const body = JSON.stringify(state);
    if (new TextEncoder().encode(body).byteLength > MAX_GAME_BYTES) {
      return jsonResponse({ error: "Game state is too large." }, 413);
    }

    const updatedAt = new Date().toISOString();
    games.set(gameId, {
      ...existing,
      updatedAt,
      state,
    });
    return jsonResponse({ saved: true, gameId, updatedAt });
  }

  return jsonResponse({ error: "Method not allowed." }, 405);
}

export function clearGamesForTest(): void {
  games.clear();
}
