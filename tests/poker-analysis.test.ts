import assert from "node:assert/strict";
import test from "node:test";
import {
  BOT_PROFILES,
  chooseBotDecision,
  type BotDecisionInput,
} from "../lib/bot-strategy";
import {
  positionForSeat,
  TABLE_CONFIG,
  TABLE_POSITIONS,
} from "../lib/config";
import {
  calculateCallEv,
  estimateEquity,
  preflopStrength,
  recommendAction,
  type EquityAnalysis,
  type PokerCard,
} from "../lib/poker-analysis";

function card(rank: PokerCard["rank"], suit: PokerCard["suit"]): PokerCard {
  return { rank, suit };
}

function seededRandom(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

test("the configured table is a complete six-max lineup", () => {
  assert.equal(TABLE_CONFIG.seats, 6);
  assert.equal(BOT_PROFILES.length, TABLE_CONFIG.seats - 1);
  assert.deepEqual(TABLE_POSITIONS, ["BTN", "SB", "BB", "UTG", "HJ", "CO"]);
  assert.deepEqual(
    Array.from({ length: TABLE_CONFIG.seats }, (_, seat) =>
      positionForSeat(seat, 0),
    ),
    ["BTN", "SB", "BB", "UTG", "HJ", "CO"],
  );
});

test("premium pairs rank above weak offsuit hands", () => {
  const aces = [
    card("A", "spades"),
    card("A", "hearts"),
  ];
  const sevenDeuce = [
    card("7", "clubs"),
    card("2", "diamonds"),
  ];

  assert.ok(preflopStrength(aces) > preflopStrength(sevenDeuce));
  assert.ok(preflopStrength(aces) >= 0.95);
});

test("a made royal flush has complete showdown equity", () => {
  const result = estimateEquity({
    heroCards: [card("A", "hearts"), card("K", "hearts")],
    board: [
      card("Q", "hearts"),
      card("J", "hearts"),
      card("T", "hearts"),
      card("2", "clubs"),
      card("3", "diamonds"),
    ],
    opponentCount: 4,
    iterations: 80,
  });

  assert.equal(result.win, 1);
  assert.equal(result.loss, 0);
  assert.equal(result.handName, "Straight Flush");
  assert.equal(result.currentStrengthAvailable, true);
  assert.equal(result.currentEquity, 1);
  assert.equal(result.aheadNow, 1);
  assert.equal(result.negativePotential, 0);
  assert.deepEqual(result.finalHands, [
    { name: "Straight Flush", probability: 1 },
  ]);
});

test("equity analysis separates current strength from river potential", () => {
  const result = estimateEquity({
    heroCards: [card("5", "hearts"), card("2", "hearts")],
    board: [
      card("3", "hearts"),
      card("4", "clubs"),
      card("J", "hearts"),
    ],
    opponentCount: 2,
    iterations: 400,
    random: seededRandom(42),
  });

  assert.equal(result.currentStrengthAvailable, true);
  assert.ok(
    Math.abs(result.aheadNow + result.tieNow + result.behindNow - 1) <
      1e-9,
  );
  assert.ok(Math.abs(result.win + result.tie + result.loss - 1) < 1e-9);
  assert.ok(
    Math.abs(
      result.finalHands.reduce(
        (sum, outcome) => sum + outcome.probability,
        0,
      ) - 1,
    ) < 1e-9,
  );
  assert.ok(result.positivePotential > 0);
  assert.ok(result.improveByRiver > 0);
  assert.ok(result.marginOfError > 0);
});

test("preflop analysis does not claim a current made-hand comparison", () => {
  const result = estimateEquity({
    heroCards: [card("A", "spades"), card("K", "spades")],
    board: [],
    opponentCount: 4,
    iterations: 120,
    random: seededRandom(7),
  });

  assert.equal(result.currentStrengthAvailable, false);
  assert.equal(result.currentEquity, 0);
  assert.equal(result.superiorHands.length, 0);
  assert.equal(result.finalHands.length > 0, true);
});

test("the coach folds when call equity is below the price", () => {
  const analysis: EquityAnalysis = {
    win: 0.18,
    tie: 0.02,
    loss: 0.8,
    equity: 0.19,
    handName: "High Card",
    handDescription: "Ace High",
    superiorNow: 0.8,
    superiorHands: [],
    improvingCards: 6,
    samples: 1000,
    currentStrengthAvailable: true,
    aheadNow: 0.18,
    tieNow: 0.02,
    behindNow: 0.8,
    currentEquity: 0.19,
    positivePotential: 0.2,
    negativePotential: 0.1,
    improveByRiver: 0.25,
    finalHands: [{ name: "Pair", probability: 1 }],
    marginOfError: 0.031,
  };

  const recommendation = recommendAction(
    {
      street: "turn",
      legalActions: ["fold", "call", "raise"],
      minBet: 60,
      maxBet: 1000,
      pot: 100,
      toCall: 75,
      currentBet: 75,
      heroBet: 0,
      activeOpponents: 1,
      position: "BTN",
      stack: 900,
      holeCards: [card("A", "clubs"), card("4", "spades")],
    },
    analysis,
  );

  assert.equal(recommendation.action, "fold");
  assert.ok((recommendation.callEv ?? 0) < 0);
});

test("AQ offsuit continues on the button against a single HJ open", () => {
  const heroCards = [card("A", "spades"), card("Q", "clubs")];
  const rawFieldAnalysis = estimateEquity({
    heroCards,
    board: [],
    opponentCount: 4,
    iterations: 500,
    random: seededRandom(19),
  });
  const recommendation = recommendAction(
    {
      street: "preflop",
      legalActions: ["fold", "call", "raise"],
      minBet: 6,
      maxBet: 1000,
      pot: 7,
      toCall: 4,
      currentBet: 4,
      heroBet: 0,
      activeOpponents: 4,
      position: "BTN",
      stack: 1000,
      holeCards: heroCards,
      raiseCount: 1,
      lastAggressorPosition: "HJ",
      lastAggressorTightness: 0.42,
      isHeroTurn: false,
      random: seededRandom(23),
    },
    rawFieldAnalysis,
  );

  assert.ok(rawFieldAnalysis.equity < recommendation.potOdds);
  assert.equal(recommendation.action, "call");
  assert.equal(recommendation.equityBasis, "opener-range");
  assert.equal(recommendation.provisional, true);
  assert.ok(recommendation.decisionEquity > recommendation.potOdds);
  assert.ok((recommendation.callEv ?? 0) > 0);
});

test("the single-open chart still raises premiums and folds trash", () => {
  const recommendationFor = (heroCards: PokerCard[], seed: number) => {
    const analysis = estimateEquity({
      heroCards,
      board: [],
      opponentCount: 4,
      iterations: 160,
      random: seededRandom(seed),
    });
    return recommendAction(
      {
        street: "preflop",
        legalActions: ["fold", "call", "raise"],
        minBet: 6,
        maxBet: 1000,
        pot: 7,
        toCall: 4,
        currentBet: 4,
        heroBet: 0,
        activeOpponents: 4,
        position: "BTN",
        stack: 1000,
        holeCards: heroCards,
        raiseCount: 1,
        lastAggressorPosition: "HJ",
        lastAggressorTightness: 0.42,
        isHeroTurn: true,
        random: seededRandom(seed + 1),
      },
      analysis,
    );
  };

  assert.equal(
    recommendationFor(
      [card("A", "spades"), card("A", "hearts")],
      31,
    ).action,
    "raise",
  );
  assert.equal(
    recommendationFor(
      [card("7", "spades"), card("2", "clubs")],
      41,
    ).action,
    "fold",
  );
});

test("call EV math exposes the break-even and return steps", () => {
  const result = calculateCallEv(100, 75, 0.19);

  assert.deepEqual(result, {
    potBeforeCall: 100,
    callCost: 75,
    finalPot: 175,
    requiredEquity: 75 / 175,
    expectedReturn: 33.25,
    callEv: -41.75,
  });
  assert.equal(calculateCallEv(100, 0, 0.5), null);
});

test("bot decisions expose the inputs used by the step-through review", () => {
  const result = chooseBotDecision({
    profile: BOT_PROFILES[1],
    legalActions: ["fold", "call", "raise"],
    chipRange: { min: 12, max: 1000 },
    holeCards: [card("7", "clubs"), card("2", "diamonds")],
    board: [],
    street: "preflop",
    activeOpponents: 4,
    pot: 10,
    toCall: 8,
    currentBet: 8,
    stack: 992,
    position: "UTG",
    random: () => 0.99,
  });

  assert.equal(result.strengthLabel, "Starting-hand score");
  assert.equal(result.potOdds, 8 / 18);
  assert.ok(result.strength >= 0 && result.strength <= 1);
});

test("bot policy does not read the human player's hole cards", () => {
  const input: BotDecisionInput & { heroCards?: PokerCard[] } = {
    profile: BOT_PROFILES[0],
    legalActions: ["fold", "call", "raise"],
    chipRange: { min: 40, max: 1000 },
    holeCards: [card("Q", "clubs"), card("J", "clubs")],
    board: [
      card("T", "clubs"),
      card("4", "diamonds"),
      card("2", "spades"),
    ],
    street: "flop",
    activeOpponents: 2,
    pot: 60,
    toCall: 20,
    currentBet: 20,
    stack: 960,
    position: "CO",
    random: seededRandom(17),
  };

  Object.defineProperty(input, "heroCards", {
    get() {
      throw new Error("Bot attempted to inspect the human player's cards");
    },
  });

  assert.doesNotThrow(() => chooseBotDecision(input));
});
