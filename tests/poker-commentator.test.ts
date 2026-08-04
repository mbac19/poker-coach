import assert from "node:assert/strict";
import test from "node:test";
import {
  beginPlayerHand,
  createPlayerModels,
  judgePokerAction,
  readPlayer,
  restorePlayerModels,
  type ObservedPokerAction,
  type PlayerModelSeed,
} from "../lib/poker-commentator";
import type {
  EquityAnalysis,
  PokerCard,
  Recommendation,
} from "../lib/poker-analysis";

const seeds: PlayerModelSeed[] = [
  {
    seat: 0,
    name: "You",
    style: "Learning",
    tightness: 0.5,
    aggression: 0.5,
    bluffRate: 0.08,
  },
  {
    seat: 1,
    name: "Maya",
    style: "Balanced",
    tightness: 0.5,
    aggression: 0.58,
    bluffRate: 0.08,
  },
];

function card(
  rank: PokerCard["rank"],
  suit: PokerCard["suit"],
): PokerCard {
  return { rank, suit };
}

function observation(
  overrides: Partial<ObservedPokerAction> = {},
): ObservedPokerAction {
  return {
    id: "commentary-1",
    sequence: 1,
    hand: 1,
    actor: 1,
    playerName: "Maya",
    isHero: false,
    street: "preflop",
    position: "CO",
    action: "raise",
    actionLabel: "Raise to $8",
    logText: "Maya: Raise to $8. Pot $11.",
    amount: 8,
    toCall: 2,
    potBefore: 3,
    potAfter: 11,
    currentBet: 2,
    actorBet: 0,
    stackBefore: 1000,
    activePlayers: 5,
    board: [],
    legalActions: ["fold", "call", "raise"],
    ...overrides,
  };
}

const heroAnalysis: EquityAnalysis = {
  win: 0.58,
  tie: 0.02,
  loss: 0.4,
  equity: 0.59,
  handName: "Pair",
  handDescription: "Pair of queens",
  superiorNow: 0.25,
  superiorHands: [],
  improvingCards: 5,
  samples: 2400,
  currentStrengthAvailable: true,
  aheadNow: 0.61,
  tieNow: 0.02,
  behindNow: 0.37,
  currentEquity: 0.62,
  positivePotential: 0.18,
  negativePotential: 0.2,
  improveByRiver: 0.22,
  finalHands: [{ name: "Pair", probability: 0.7 }],
  marginOfError: 0.02,
};

const heroRecommendation: Recommendation = {
  action: "call",
  confidence: "clear",
  reason: "The price is profitable.",
  decisionEquity: 0.62,
  equityBasis: "active-field",
  provisional: false,
  callEv: 18,
  checkDownValue: 90,
  potOdds: 0.25,
  requiredEquity: 0.25,
};

test("the Judge uses exact evidence for the human decision", () => {
  const model = beginPlayerHand(createPlayerModels(seeds), 1)[0];
  const judged = judgePokerAction({
    observation: observation({
      actor: 0,
      playerName: "You",
      isHero: true,
      street: "flop",
      position: "BTN",
      action: "call",
      actionLabel: "Call $30",
      logText: "You: Call $30. Pot $120.",
      amount: undefined,
      toCall: 30,
      potBefore: 90,
      potAfter: 120,
      currentBet: 30,
      actorBet: 0,
      stackBefore: 970,
      activePlayers: 2,
      board: [
        card("Q", "hearts"),
        card("9", "hearts"),
        card("3", "clubs"),
      ],
      legalActions: ["fold", "call", "raise"],
    }),
    playerModel: model,
    heroEvidence: {
      analysis: heroAnalysis,
      recommendation: heroRecommendation,
      score: 96,
      estimatedRegret: 0,
    },
  });

  assert.equal(judged.entry.score, 96);
  assert.equal(judged.entry.scoreLabel, "Decision score");
  assert.equal(judged.entry.confidence, "high");
  assert.equal(judged.playerModel.calls, 1);
  assert.match(judged.entry.paragraphs.join(" "), /simulated showdown equity/i);
  assert.match(judged.entry.paragraphs.join(" "), /flush draw/i);
});

test("the Judge updates opponent tendencies from public actions", () => {
  const model = beginPlayerHand(createPlayerModels(seeds), 1)[1];
  const first = judgePokerAction({
    observation: observation(),
    playerModel: model,
  });
  const second = judgePokerAction({
    observation: observation({
      id: "commentary-2",
      sequence: 2,
      street: "flop",
      action: "bet",
      actionLabel: "Bet to $24",
      logText: "Maya: Bet to $24. Pot $59.",
      amount: 24,
      toCall: 0,
      potBefore: 35,
      potAfter: 59,
      currentBet: 0,
      actorBet: 0,
      stackBefore: 992,
      activePlayers: 2,
      board: [
        card("J", "spades"),
        card("8", "spades"),
        card("4", "diamonds"),
      ],
      legalActions: ["check", "bet"],
    }),
    playerModel: first.playerModel,
  });
  const read = readPlayer(second.playerModel);

  assert.equal(second.playerModel.decisions, 2);
  assert.equal(second.playerModel.aggressiveActions, 2);
  assert.equal(second.playerModel.voluntaryHands, 1);
  assert.equal(second.playerModel.preflopRaiseHands, 1);
  assert.equal(second.entry.scoreLabel, "Public-line score");
  assert.notEqual(second.entry.confidence, "high");
  assert.ok(read.aggressionFrequency > 0.5);
  assert.match(first.entry.paragraphs[0], /times the \$2 current bet/i);
  assert.match(second.entry.paragraphs.join(" "), /range/i);
  assert.match(second.entry.paragraphs.join(" "), /do not use hidden cards/i);
});

test("stored player reads restore against current profile metadata", () => {
  const stored = createPlayerModels(seeds);
  stored[1].decisions = 12;
  stored[1].raises = 5;
  stored[1].name = "Stale name";

  const restored = restorePlayerModels(stored, seeds);

  assert.equal(restored[1].name, "Maya");
  assert.equal(restored[1].metadataStyle, "Balanced");
  assert.equal(restored[1].decisions, 12);
  assert.equal(restored[1].raises, 5);
});
