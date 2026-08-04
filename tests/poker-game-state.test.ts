import assert from "node:assert/strict";
import test from "node:test";
import {
  advancePokerTable,
  createPokerTable,
  nextHandBuyIns,
  restorePokerTable,
  type EngineAction,
  type PokerEngineState,
} from "../lib/poker-game-state";
import { TABLE_CONFIG } from "../lib/config";

function view(table: ReturnType<typeof createPokerTable>) {
  return {
    actor: table.isHandInProgress() && table.isBettingRoundInProgress()
      ? table.playerToAct()
      : null,
    board: table.isHandInProgress() ? table.communityCards() : [],
    holes: table.isHandInProgress() ? table.holeCards() : [],
    seats: table.seats(),
    pots: table.isHandInProgress() ? table.pots() : [],
    street: table.isHandInProgress() ? table.roundOfBetting() : null,
  };
}

test("engine actions restore the exact deal and next decision", () => {
  const engine: PokerEngineState = {
    schemaVersion: 1,
    seed: 0x1234abcd,
    handNumber: 1,
    buyIns: Array(TABLE_CONFIG.seats).fill(TABLE_CONFIG.buyIn),
    actions: [],
  };
  const live = createPokerTable(engine);
  const actions: EngineAction[] = [];

  for (let index = 0; index < 5; index += 1) {
    const actor = live.playerToAct();
    const legal = live.legalActions().actions;
    const action = legal.includes("check") ? "check" : "call";
    live.actionTaken(action);
    actions.push({ actor, action });
    advancePokerTable(live);
  }

  const restored = restorePokerTable({ ...engine, actions });
  assert.deepEqual(view(restored), view(live));
});

test("a new hand carries every remaining stack forward", () => {
  const endingSeats = [
    { totalChips: 842 },
    { totalChips: 1_158 },
    { totalChips: 975 },
    { totalChips: 1_025 },
    { totalChips: 640 },
    { totalChips: 1_360 },
  ];

  assert.deepEqual(nextHandBuyIns(endingSeats), [
    842,
    1_158,
    975,
    1_025,
    640,
    1_360,
  ]);
});

test("only busted or empty seats rebuy for the configured buy-in", () => {
  const endingSeats = [
    { totalChips: 842 },
    null,
    { totalChips: 0 },
    { totalChips: 1_025 },
    { totalChips: 640 },
    { totalChips: 1_360 },
  ];

  assert.deepEqual(nextHandBuyIns(endingSeats), [
    842,
    TABLE_CONFIG.buyIn,
    TABLE_CONFIG.buyIn,
    1_025,
    640,
    1_360,
  ]);
});
