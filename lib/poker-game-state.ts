import { Table } from "poker-ts";
import { TABLE_CONFIG } from "./config";

export type EngineAction = {
  actor: number;
  action: "fold" | "check" | "call" | "bet" | "raise";
  amount?: number;
};

export interface PokerEngineState {
  schemaVersion: 1;
  seed: number;
  handNumber: number;
  buyIns: number[];
  actions: EngineAction[];
}

type SeatWithChips = {
  totalChips: number;
} | null;

export function nextHandBuyIns(
  seats: ReadonlyArray<SeatWithChips>,
): number[] {
  return Array.from({ length: TABLE_CONFIG.seats }, (_, seatIndex) => {
    const endingStack = seats[seatIndex]?.totalChips ?? 0;
    return endingStack > 0 ? endingStack : TABLE_CONFIG.buyIn;
  });
}

function seededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) | 0;
    let result = Math.imul(value ^ (value >>> 15), 1 | value);
    result ^= result + Math.imul(result ^ (result >>> 7), 61 | result);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function withSeededRandom<T>(seed: number, operation: () => T): T {
  const originalRandom = Math.random;
  Math.random = seededRandom(seed);
  try {
    return operation();
  } finally {
    Math.random = originalRandom;
  }
}

export function createPokerTable(state: PokerEngineState): InstanceType<typeof Table> {
  return withSeededRandom(state.seed, () => {
    const table = new Table(
      {
        smallBlind: TABLE_CONFIG.smallBlind,
        bigBlind: TABLE_CONFIG.bigBlind,
      },
      TABLE_CONFIG.seats,
    );
    for (let seat = 0; seat < TABLE_CONFIG.seats; seat += 1) {
      table.sitDown(seat, state.buyIns[seat] ?? TABLE_CONFIG.buyIn);
    }
    table.startHand((state.handNumber - 1) % TABLE_CONFIG.seats);
    return table;
  });
}

export function advancePokerTable(table: InstanceType<typeof Table>): void {
  while (table.isHandInProgress() && !table.isBettingRoundInProgress()) {
    if (!table.areBettingRoundsCompleted()) {
      table.endBettingRound();
    } else {
      table.showdown();
    }
  }
}

export function restorePokerTable(
  state: PokerEngineState,
): InstanceType<typeof Table> {
  const table = createPokerTable(state);
  for (const entry of state.actions) {
    if (
      !table.isHandInProgress() ||
      !table.isBettingRoundInProgress() ||
      table.playerToAct() !== entry.actor
    ) {
      throw new Error("Saved poker action sequence is inconsistent.");
    }
    table.actionTaken(entry.action, entry.amount);
    advancePokerTable(table);
  }
  return table;
}

export function createHandSeed(): number {
  const values = new Uint32Array(1);
  globalThis.crypto.getRandomValues(values);
  return values[0];
}
