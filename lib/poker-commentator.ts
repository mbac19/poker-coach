import type {
  EquityAnalysis,
  PokerCard,
  Recommendation,
} from "./poker-analysis";

export type CommentaryStreet = "preflop" | "flop" | "turn" | "river";
export type CommentaryAction = "fold" | "check" | "call" | "bet" | "raise";
export type CommentaryConfidence = "developing" | "low" | "medium" | "high";

export interface PlayerModelSeed {
  seat: number;
  name: string;
  style: string;
  tightness: number;
  aggression: number;
  bluffRate: number;
}

export interface PlayerModel {
  seat: number;
  name: string;
  metadataStyle: string;
  priorTightness: number;
  priorAggression: number;
  priorBluffRate: number;
  handsSeen: number;
  decisions: number;
  voluntaryHands: number;
  preflopRaiseHands: number;
  lastVoluntaryHand: number;
  lastPreflopRaiseHand: number;
  aggressiveActions: number;
  passiveActions: number;
  folds: number;
  checks: number;
  calls: number;
  bets: number;
  raises: number;
  facedBet: number;
  foldedToBet: number;
  sizedAggression: number;
  totalAggressivePotFraction: number;
  qualitySamples: number;
  qualityTotal: number;
  currentHand: number;
  currentHandActions: number;
  currentHandAggression: number;
  currentRangeSignal: number;
}

export interface PlayerRead {
  archetype: string;
  vpip: number;
  preflopRaiseRate: number;
  aggressionFrequency: number;
  foldToBet: number;
  averageAggressiveSize: number;
  averageQuality: number;
  confidence: CommentaryConfidence;
}

export interface ObservedPokerAction {
  id: string;
  sequence: number;
  hand: number;
  actor: number;
  playerName: string;
  isHero: boolean;
  street: CommentaryStreet;
  position: string;
  action: CommentaryAction;
  actionLabel: string;
  logText: string;
  amount?: number;
  toCall: number;
  potBefore: number;
  potAfter: number;
  currentBet: number;
  actorBet: number;
  stackBefore: number;
  activePlayers: number;
  board: PokerCard[];
  legalActions: CommentaryAction[];
}

export interface HeroActionEvidence {
  analysis: EquityAnalysis;
  recommendation: Recommendation;
  score: number;
  estimatedRegret: number;
}

export interface CommentaryEntry {
  id: string;
  sequence: number;
  hand: number;
  street: CommentaryStreet;
  actor: number;
  playerName: string;
  actionText: string;
  verdict: string;
  score: number;
  scoreLabel: "Decision score" | "Public-line score";
  confidence: CommentaryConfidence;
  rangeRead: string;
  concept: string;
  paragraphs: string[];
}

const PRIOR_WEIGHT = 8;

function clamp(value: number, minimum = 0, maximum = 1): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function money(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? "-" : "";
  return `${sign}$${Math.abs(rounded).toLocaleString("en-US")}`;
}

const SUIT_SYMBOLS: Record<PokerCard["suit"], string> = {
  clubs: "♣",
  diamonds: "♦",
  hearts: "♥",
  spades: "♠",
};

const RANK_VALUES: Record<PokerCard["rank"], number> = {
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  T: 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

function cardsLabel(cards: PokerCard[]): string {
  return cards
    .map((card) => `${card.rank === "T" ? "10" : card.rank}${SUIT_SYMBOLS[card.suit]}`)
    .join(" ");
}

function boardTexture(cards: PokerCard[]): string {
  if (cards.length < 3) {
    return "There is no public board yet, so position and starting-range construction carry most of the weight.";
  }

  const rankCounts = new Map<PokerCard["rank"], number>();
  const suitCounts = new Map<PokerCard["suit"], number>();
  cards.forEach((card) => {
    rankCounts.set(card.rank, (rankCounts.get(card.rank) ?? 0) + 1);
    suitCounts.set(card.suit, (suitCounts.get(card.suit) ?? 0) + 1);
  });
  const paired = [...rankCounts.values()].some((count) => count >= 2);
  const maxSuit = Math.max(...suitCounts.values());
  const uniqueValues = [...new Set(cards.map((card) => RANK_VALUES[card.rank]))]
    .sort((left, right) => left - right);
  let connectedPairs = 0;
  for (let index = 1; index < uniqueValues.length; index += 1) {
    if (uniqueValues[index] - uniqueValues[index - 1] <= 2) {
      connectedPairs += 1;
    }
  }
  const coordinated = connectedPairs >= 2;
  const flushPressure = maxSuit >= 3 ? "a made-flush threat" : maxSuit === 2 ? "a live flush draw" : "no immediate flush draw";
  const rankPressure = paired
    ? "paired"
    : coordinated
      ? "connected"
      : "disconnected";
  const volatility =
    !paired && coordinated && maxSuit >= 2
      ? "highly dynamic"
      : paired || coordinated || maxSuit >= 2
        ? "moderately dynamic"
        : "comparatively dry";

  return `${cardsLabel(cards)} is a ${rankPressure}, ${volatility} board with ${flushPressure}; that changes which ranges can bet broadly and which should prefer control.`;
}

function pick<T>(items: readonly T[], seed: number): T {
  return items[Math.abs(seed) % items.length];
}

function priorVpip(model: PlayerModel): number {
  return clamp(0.64 - model.priorTightness * 0.5, 0.18, 0.58);
}

function priorPfr(model: PlayerModel): number {
  return priorVpip(model) * (0.42 + model.priorAggression * 0.38);
}

function priorFoldToBet(model: PlayerModel): number {
  return clamp(0.3 + model.priorTightness * 0.34, 0.3, 0.62);
}

function confidenceFor(model: PlayerModel): CommentaryConfidence {
  if (model.decisions >= 18) return "high";
  if (model.decisions >= 8) return "medium";
  if (model.decisions >= 3) return "low";
  return "developing";
}

export function createPlayerModels(
  seeds: PlayerModelSeed[],
): PlayerModel[] {
  return seeds.map((seed) => ({
    seat: seed.seat,
    name: seed.name,
    metadataStyle: seed.style,
    priorTightness: seed.tightness,
    priorAggression: seed.aggression,
    priorBluffRate: seed.bluffRate,
    handsSeen: 0,
    decisions: 0,
    voluntaryHands: 0,
    preflopRaiseHands: 0,
    lastVoluntaryHand: -1,
    lastPreflopRaiseHand: -1,
    aggressiveActions: 0,
    passiveActions: 0,
    folds: 0,
    checks: 0,
    calls: 0,
    bets: 0,
    raises: 0,
    facedBet: 0,
    foldedToBet: 0,
    sizedAggression: 0,
    totalAggressivePotFraction: 0,
    qualitySamples: 0,
    qualityTotal: 0,
    currentHand: 0,
    currentHandActions: 0,
    currentHandAggression: 0,
    currentRangeSignal: 0,
  }));
}

export function restorePlayerModels(
  stored: unknown,
  seeds: PlayerModelSeed[],
): PlayerModel[] {
  const defaults = createPlayerModels(seeds);
  if (!Array.isArray(stored)) return defaults;

  return defaults.map((fallback) => {
    const candidate = stored.find(
      (value) =>
        value &&
        typeof value === "object" &&
        (value as { seat?: unknown }).seat === fallback.seat,
    );
    if (!candidate) return fallback;

    const restored = { ...fallback };
    for (const key of Object.keys(fallback) as Array<keyof PlayerModel>) {
      const value = (candidate as Partial<PlayerModel>)[key];
      if (typeof fallback[key] === "number" && typeof value === "number") {
        (restored[key] as number) = Number.isFinite(value)
          ? value
          : (fallback[key] as number);
      }
    }
    return restored;
  });
}

export function beginPlayerHand(
  models: PlayerModel[],
  hand: number,
): PlayerModel[] {
  return models.map((model) => ({
    ...model,
    handsSeen: model.handsSeen + 1,
    currentHand: hand,
    currentHandActions: 0,
    currentHandAggression: 0,
    currentRangeSignal: 0,
  }));
}

export function readPlayer(model: PlayerModel): PlayerRead {
  const vpip =
    (priorVpip(model) * PRIOR_WEIGHT + model.voluntaryHands) /
    (PRIOR_WEIGHT + model.handsSeen);
  const preflopRaiseRate =
    (priorPfr(model) * PRIOR_WEIGHT + model.preflopRaiseHands) /
    (PRIOR_WEIGHT + model.handsSeen);
  const measuredPosture = model.aggressiveActions + model.passiveActions;
  const aggressionFrequency =
    (model.priorAggression * PRIOR_WEIGHT + model.aggressiveActions) /
    (PRIOR_WEIGHT + measuredPosture);
  const foldToBet =
    (priorFoldToBet(model) * PRIOR_WEIGHT + model.foldedToBet) /
    (PRIOR_WEIGHT + model.facedBet);
  const averageAggressiveSize =
    model.sizedAggression > 0
      ? model.totalAggressivePotFraction / model.sizedAggression
      : 0;
  const averageQuality =
    model.qualitySamples > 0
      ? model.qualityTotal / model.qualitySamples
      : 0;

  const rangeStyle = vpip < 0.3 ? "tight" : vpip > 0.48 ? "loose" : "selective";
  const actionStyle =
    aggressionFrequency > 0.58
      ? "aggressive"
      : aggressionFrequency < 0.36
        ? "passive"
        : "balanced";

  return {
    archetype: `${rangeStyle}-${actionStyle}`,
    vpip,
    preflopRaiseRate,
    aggressionFrequency,
    foldToBet,
    averageAggressiveSize,
    averageQuality,
    confidence: confidenceFor(model),
  };
}

function wagerIncrement(observation: ObservedPokerAction): number {
  if (observation.action === "call") return observation.toCall;
  if (observation.action === "bet") return observation.amount ?? 0;
  if (observation.action === "raise") {
    return Math.max(0, (observation.amount ?? 0) - observation.actorBet);
  }
  return 0;
}

function wagerPotFraction(observation: ObservedPokerAction): number {
  if (observation.potBefore <= 0) return 0;
  return wagerIncrement(observation) / observation.potBefore;
}

function publicActionScore(
  observation: ObservedPokerAction,
  model: PlayerModel,
): number {
  const read = readPlayer(model);
  const potOdds =
    observation.toCall > 0
      ? observation.toCall / (observation.potBefore + observation.toCall)
      : 0;
  const size = wagerPotFraction(observation);
  const latePosition =
    observation.position === "BTN" || observation.position === "CO";
  let score = 72;

  if (observation.street === "preflop") {
    if (observation.action === "raise") score += latePosition ? 7 : 4;
    if (observation.action === "call") score -= latePosition ? 1 : 4;
    if (observation.action === "fold") {
      score += observation.position === "UTG" ? 5 : latePosition ? -3 : 1;
    }
  }

  if (observation.action === "fold") {
    if (potOdds < 0.13) score -= 11;
    if (potOdds > 0.36) score += 5;
    if (observation.activePlayers > 2) score += 3;
  }

  if (observation.action === "call") {
    if (potOdds < 0.2) score += 4;
    if (potOdds > 0.4) score -= 9;
    if (observation.activePlayers > 2) score -= 3;
  }

  if (observation.action === "check") {
    if (observation.activePlayers > 2) score += 5;
    if (latePosition && observation.legalActions.includes("bet")) score -= 2;
  }

  if (observation.action === "bet" || observation.action === "raise") {
    if (observation.street === "preflop") {
      const raiseMultiple =
        observation.currentBet > 0
          ? (observation.amount ?? 0) / observation.currentBet
          : 0;
      if (raiseMultiple >= 2.2 && raiseMultiple <= 4) score += 6;
      if (raiseMultiple > 5) score -= 6;
    } else {
      if (size >= 0.38 && size <= 0.9) score += 7;
      if (size > 0 && size < 0.24) score -= 6;
      if (size > 1.45) score -= 10;
      if (observation.activePlayers > 2 && size >= 0.35 && size <= 0.8) {
        score += 3;
      }
    }
    if (latePosition) score += 2;
    score += (read.aggressionFrequency - 0.5) * 8;
  }

  if (
    observation.action === "raise" &&
    model.currentHandAggression >= 2
  ) {
    score -= 3;
  }

  return Math.round(clamp(score, 38, 92));
}

function rangeSignalDelta(observation: ObservedPokerAction): number {
  const size = wagerPotFraction(observation);
  if (observation.action === "fold") return -1;
  if (observation.action === "check") return -0.04;
  if (observation.action === "call") return 0.07 + observation.toCall / 500;
  if (observation.action === "bet") return 0.15 + Math.min(0.2, size * 0.12);
  return 0.24 + Math.min(0.26, size * 0.14);
}

function updatePlayerModel(
  model: PlayerModel,
  observation: ObservedPokerAction,
  qualityScore: number,
): PlayerModel {
  const aggressive =
    observation.action === "bet" || observation.action === "raise";
  const passive =
    observation.action === "check" || observation.action === "call";
  const voluntaryPreflop =
    observation.street === "preflop" &&
    (observation.action === "call" ||
      observation.action === "bet" ||
      observation.action === "raise");
  const preflopRaise =
    observation.street === "preflop" && observation.action === "raise";
  const newVoluntaryHand =
    voluntaryPreflop && model.lastVoluntaryHand !== observation.hand;
  const newRaiseHand =
    preflopRaise && model.lastPreflopRaiseHand !== observation.hand;
  const size = aggressive ? wagerPotFraction(observation) : 0;

  return {
    ...model,
    decisions: model.decisions + 1,
    voluntaryHands: model.voluntaryHands + (newVoluntaryHand ? 1 : 0),
    preflopRaiseHands: model.preflopRaiseHands + (newRaiseHand ? 1 : 0),
    lastVoluntaryHand: newVoluntaryHand
      ? observation.hand
      : model.lastVoluntaryHand,
    lastPreflopRaiseHand: newRaiseHand
      ? observation.hand
      : model.lastPreflopRaiseHand,
    aggressiveActions: model.aggressiveActions + (aggressive ? 1 : 0),
    passiveActions: model.passiveActions + (passive ? 1 : 0),
    folds: model.folds + (observation.action === "fold" ? 1 : 0),
    checks: model.checks + (observation.action === "check" ? 1 : 0),
    calls: model.calls + (observation.action === "call" ? 1 : 0),
    bets: model.bets + (observation.action === "bet" ? 1 : 0),
    raises: model.raises + (observation.action === "raise" ? 1 : 0),
    facedBet: model.facedBet + (observation.toCall > 0 ? 1 : 0),
    foldedToBet:
      model.foldedToBet +
      (observation.toCall > 0 && observation.action === "fold" ? 1 : 0),
    sizedAggression: model.sizedAggression + (aggressive && size > 0 ? 1 : 0),
    totalAggressivePotFraction:
      model.totalAggressivePotFraction + (aggressive ? size : 0),
    qualitySamples: model.qualitySamples + 1,
    qualityTotal: model.qualityTotal + qualityScore,
    currentHand: observation.hand,
    currentHandActions: model.currentHandActions + 1,
    currentHandAggression:
      model.currentHandAggression + (aggressive ? 1 : 0),
    currentRangeSignal: clamp(
      model.currentRangeSignal + rangeSignalDelta(observation),
      -1,
      1,
    ),
  };
}

function actionConcept(observation: ObservedPokerAction): string {
  if (observation.street === "preflop") return "Position and opening ranges";
  if (observation.activePlayers > 2) return "Multiway range discipline";
  if (observation.action === "bet" || observation.action === "raise") {
    return "Sizing, leverage, and polarization";
  }
  if (observation.toCall > 0) return "Pot odds and continuation thresholds";
  if (observation.action === "check") return "Range protection and pot control";
  return "Preserving chips and equity";
}

function inferredRange(
  observation: ObservedPokerAction,
  model: PlayerModel,
): string {
  const read = readPlayer(model);
  const size = wagerPotFraction(observation);
  const potOdds =
    observation.toCall > 0
      ? observation.toCall / (observation.potBefore + observation.toCall)
      : 0;
  const linePressure =
    model.currentHandActions <= 1
      ? ""
      : model.currentRangeSignal > 0.5
        ? " Across the full hand, repeated pressure has shifted the inferred range toward polarized strength and purposeful bluffs."
        : model.currentRangeSignal > 0.2
          ? " The cumulative line carries moderate strength pressure, though it remains wide enough for draws and selected bluffs."
          : " The cumulative line remains comparatively low-pressure, keeping medium-strength and pot-control holdings prominent.";
  const withLinePressure = (description: string) =>
    `${description}${linePressure}`;

  if (observation.street === "preflop") {
    if (observation.action === "raise") {
      const lateBonus =
        observation.position === "BTN"
          ? 10
          : observation.position === "CO"
            ? 6
            : 0;
      const estimatedTop = Math.round(
        clamp(
          12 + (1 - model.priorTightness) * 22 + lateBonus,
          10,
          48,
        ),
      );
      return withLinePressure(
        `The action represents roughly a top-${estimatedTop}% opening region, widened by ${observation.position} and tempered by a ${read.archetype} prior.`,
      );
    }
    if (observation.action === "call") {
      return withLinePressure(
        "The flat call suggests a condensed, medium-strength range: playable pairs, broadways, and suited hands, with the strongest holdings somewhat discounted.",
      );
    }
    if (observation.action === "check") {
      return withLinePressure(
        "The big blind's check preserves the full unraised range; it says almost nothing about card strength.",
      );
    }
    return "The fold removes the bottom of this player's position-adjusted starting range, but reveals no exact holding.";
  }

  if (observation.action === "raise") {
    return withLinePressure(
      size > 0.9
        ? "The large raise is strongly polarized: robust value and draws or bluffs with enough equity and blockers to apply maximum pressure."
        : "The raise compresses the range toward strong made hands, high-equity draws, and a controlled bluff component.",
    );
  }
  if (observation.action === "bet") {
    if (size <= 0.35) {
      return withLinePressure(
        "The small bet can be range-wide: thin value, protection, draws, and inexpensive bluffs all remain plausible.",
      );
    }
    if (size <= 0.85) {
      return withLinePressure(
        "The medium sizing points to a value-and-draw blend, with enough bluffs required to keep the line from becoming face-up.",
      );
    }
    return withLinePressure(
      "The large bet polarizes the range toward strong value and bluffs; medium-strength showdown hands are less natural in this size.",
    );
  }
  if (observation.action === "call") {
    return withLinePressure(
      `The call keeps bluff-catchers, draws, and slow-played strength alive. It needs about ${percent(potOdds)} immediate equity before future betting effects.`,
    );
  }
  if (observation.action === "check") {
    return withLinePressure(
      "The check is not automatically weakness. It can protect the checking range with medium hands, traps, and give-ups while controlling the pot.",
    );
  }
  return "The fold surrenders the remaining equity in this branch. The Judge can assess the price, but not certify the fold without seeing the cards.";
}

function heroVerdict(score: number): string {
  if (score >= 92) return "Excellent";
  if (score >= 80) return "Strong";
  if (score >= 65) return "Reasonable";
  if (score >= 48) return "Questionable";
  return "Costly";
}

function publicVerdict(score: number): string {
  if (score >= 85) return "Sharp line";
  if (score >= 75) return "Sound line";
  if (score >= 62) return "Plausible";
  if (score >= 50) return "Debatable";
  return "Concerning";
}

function recommendedLabel(recommendation: Recommendation): string {
  const action =
    recommendation.action[0].toUpperCase() + recommendation.action.slice(1);
  return recommendation.amount
    ? `${action} to ${money(recommendation.amount)}`
    : action;
}

function modelParagraph(
  model: PlayerModel,
  read: PlayerRead,
  isHero: boolean,
): string {
  const subject = isHero ? "Your" : `${model.name}'s`;
  const origin = isHero
    ? "The Judge began with a neutral prior"
    : `${model.name} arrived labeled ${model.metadataStyle}`;
  if (model.decisions < 3) {
    return `${origin}. ${subject} live sample is only ${model.decisions} decision${model.decisions === 1 ? "" : "s"}, so the read remains provisional rather than a hard tell.`;
  }
  return `${origin}; after ${model.decisions} observed decisions, the blended read is ${read.archetype}: ${percent(read.vpip)} VPIP, ${percent(read.preflopRaiseRate)} preflop raises, and ${percent(read.aggressionFrequency)} aggression.`;
}

function performanceParagraph(
  model: PlayerModel,
  read: PlayerRead,
  isHero: boolean,
): string {
  const qualifier = isHero
    ? "card-aware decision grades"
    : "public-line grades that do not use hidden cards";
  return `Across ${model.qualitySamples} graded action${model.qualitySamples === 1 ? "" : "s"}, the running mark is ${Math.round(read.averageQuality)}/100. That average uses ${qualifier}, so it measures decision process more than short-term winnings.`;
}

function heroParagraphs(
  observation: ObservedPokerAction,
  evidence: HeroActionEvidence,
  model: PlayerModel,
  read: PlayerRead,
): string[] {
  const matches = observation.action === evidence.recommendation.action;
  const recommendation = recommendedLabel(evidence.recommendation);
  const potOdds = evidence.recommendation.potOdds;
  const actionLead = matches
    ? pick(
        [
          "The Judge approves the direction.",
          "That is the baseline's preferred branch.",
          "A clean decision: the action matches the strongest available baseline.",
        ],
        observation.sequence,
      )
    : pick(
        [
          "The Judge raises an eyebrow at the branch you chose.",
          "This departs from the baseline and needs a specific exploitative reason.",
          "There is a strategic disagreement here.",
        ],
        observation.sequence,
      );

  const priceDetail =
    observation.toCall > 0
      ? `Your simulated showdown equity is ${percent(evidence.analysis.equity)} against the neutral range model, while the direct call price is ${percent(potOdds)}.`
      : `Your simulated showdown equity is ${percent(evidence.analysis.equity)} against the neutral range model, with no immediate price to continue.`;
  const regretDetail =
    evidence.estimatedRegret > 0
      ? `The simplified model assigns ${evidence.estimatedRegret < 1 ? "less than $1" : `about ${money(evidence.estimatedRegret)}`} of estimated regret to the deviation.`
      : "The simplified model finds no meaningful immediate regret in the choice.";
  const sizing =
    observation.action === "bet" || observation.action === "raise"
      ? observation.street === "preflop" && observation.currentBet > 0
        ? ` The raise goes to ${money(observation.amount ?? 0)}, ${((observation.amount ?? 0) / observation.currentBet).toFixed(1)} times the ${money(observation.currentBet)} current bet.`
        : ` The wager adds ${money(wagerIncrement(observation))}, about ${percent(wagerPotFraction(observation))} of the pot that existed before the action.`
      : "";
  const tableContext = `${boardTexture(observation.board)} ${
    observation.activePlayers > 2
      ? observation.street === "preflop"
        ? `${observation.activePlayers} players remain, so dominated offsuit holdings and speculative hands realize less equity than they would heads-up.`
        : `${observation.activePlayers} players remain, so one-pair holdings and non-nut draws lose relative value as ranges collide.`
      : "The pot is heads-up, allowing both value ranges and bluffing ranges to remain wider."
  }`;
  const leverage =
    observation.street !== "preflop" && observation.potBefore > 0
      ? ` You began the decision with ${money(observation.stackBefore)} behind, a raw stack-to-pot ratio of ${(observation.stackBefore / observation.potBefore).toFixed(1)} before accounting for an opponent-specific effective stack.`
      : "";

  return [
    `${actionLead} The Judge preferred ${recommendation}. ${priceDetail} ${regretDetail}${sizing}`,
    `${tableContext}${leverage}`,
    modelParagraph(model, read, true),
    performanceParagraph(model, read, true),
  ];
}

function publicParagraphs(
  observation: ObservedPokerAction,
  before: PlayerModel,
  after: PlayerModel,
  read: PlayerRead,
  rangeRead: string,
): string[] {
  const size = wagerPotFraction(observation);
  const potOdds =
    observation.toCall > 0
      ? observation.toCall / (observation.potBefore + observation.toCall)
      : 0;
  const voiceLead = pick(
    observation.action === "fold"
      ? [
          "The Judge does not confuse folding with losing.",
          "Discretion can be the profitable ruling.",
          "The cards go quietly into the muck; the price still deserves inspection.",
        ]
      : observation.action === "check"
        ? [
            "The Judge refuses to label every check as weakness.",
            "No chips move, but the range still speaks.",
            "A quiet line can carry plenty of strategic weight.",
          ]
        : observation.action === "call"
          ? [
              "The Judge reaches for the price before applauding the courage.",
              "A call is a wager on equity realization, not mere curiosity.",
              "The ruling begins with what this price demands.",
            ]
          : [
              "The Judge looks first at the size, not the swagger.",
              "Pressure is useful only when the range can support it.",
              "An aggressive line has to tell a coherent value-and-bluff story.",
            ],
    observation.sequence + observation.actor,
  );
  let tactical: string;

  if (observation.action === "bet" || observation.action === "raise") {
    const verb = observation.action === "raise" ? "raise" : "bet";
    tactical =
      observation.street === "preflop" && observation.currentBet > 0
        ? `The ${verb} goes to ${money(observation.amount ?? 0)}, ${((observation.amount ?? 0) / observation.currentBet).toFixed(1)} times the ${money(observation.currentBet)} current bet. That is the useful preflop sizing frame; pot percentages are less intuitive while the blinds still dominate the pot.`
        : `The ${verb} adds ${money(wagerIncrement(observation))}, or roughly ${percent(size)} of the prior pot. ${
            size > 1
              ? "That is leverage-heavy sizing: it asks opponents to continue with a much narrower range."
              : size < 0.35
                ? "That compact size buys pressure cheaply, but offers opponents an attractive price."
                : "That middle sizing preserves room for both value and bluffs."
          }`;
  } else if (observation.action === "call") {
    tactical = `The call invests ${money(observation.toCall)} to contest ${money(observation.potAfter)}, a direct threshold of about ${percent(potOdds)} equity before implied odds. ${
      observation.activePlayers > 2
        ? "Multiway traffic raises the chance that at least one opponent has connected strongly."
        : "Heads-up, the defending range can remain materially wider."
    }`;
  } else if (observation.action === "fold") {
    tactical = `The fold declines a ${money(observation.toCall)} price, equivalent to about ${percent(potOdds)} immediate equity. ${
      potOdds < 0.15
        ? "That is a cheap price, so folding too much here would invite automatic pressure."
        : "The price is substantial enough that disciplined range removal is entirely credible."
    }`;
  } else {
    tactical = `The check keeps the pot at ${money(observation.potAfter)} and transfers the decision without investing another chip. ${
      observation.activePlayers > 2
        ? "In a multiway pot, that restraint is often structurally sound."
        : "Heads-up, the line must retain enough strong hands to avoid becoming easy to attack."
    }`;
  }

  const sequenceRead =
    after.currentHandAggression >= 2
      ? ` This is aggressive action number ${after.currentHandAggression} in the current hand, so the line is now carrying real range pressure.`
      : before.currentHandActions > 0
        ? ` It follows ${before.currentHandActions} earlier decision${before.currentHandActions === 1 ? "" : "s"} in this hand, which matters more than the isolated action.`
        : "";
  const tableContext = `${boardTexture(observation.board)} ${
    observation.activePlayers > 2
      ? observation.street === "preflop"
        ? `With ${observation.activePlayers} players still involved, ranges must account for domination and the lower equity realization of speculative holdings.`
        : `With ${observation.activePlayers} players still involved, the same nominal hand strength wins less often and bluffs need more collective folds.`
      : "Heads-up structure leaves more room for thin value, pressure, and bluff-catching."
  }`;
  const leverage =
    observation.street !== "preflop" && observation.potBefore > 0
      ? ` ${observation.playerName} started with ${money(observation.stackBefore)} behind, a raw stack-to-pot ratio of ${(observation.stackBefore / observation.potBefore).toFixed(1)} before opponent-specific effective-stack adjustments.`
      : "";

  return [
    `${voiceLead} ${tactical}${sequenceRead}`,
    rangeRead,
    `${tableContext}${leverage}`,
    modelParagraph(after, read, false),
    performanceParagraph(after, read, false),
  ];
}

export function judgePokerAction({
  observation,
  playerModel,
  heroEvidence,
}: {
  observation: ObservedPokerAction;
  playerModel: PlayerModel;
  heroEvidence?: HeroActionEvidence;
}): { entry: CommentaryEntry; playerModel: PlayerModel } {
  const score = heroEvidence?.score ?? publicActionScore(observation, playerModel);
  const updatedModel = updatePlayerModel(playerModel, observation, score);
  const read = readPlayer(updatedModel);
  const rangeRead = observation.isHero
    ? `The Judge can use your known cards here: ${heroEvidence?.analysis.handDescription ?? "the exact holding"} is evaluated against simulated legal opponent holdings and future runouts.`
    : inferredRange(observation, updatedModel);
  const confidence: CommentaryConfidence = observation.isHero
    ? "high"
    : read.confidence === "high"
      ? "medium"
      : read.confidence;
  const paragraphs =
    observation.isHero && heroEvidence
      ? heroParagraphs(observation, heroEvidence, updatedModel, read)
      : publicParagraphs(
          observation,
          playerModel,
          updatedModel,
          read,
          rangeRead,
        );

  return {
    playerModel: updatedModel,
    entry: {
      id: observation.id,
      sequence: observation.sequence,
      hand: observation.hand,
      street: observation.street,
      actor: observation.actor,
      playerName: observation.playerName,
      actionText: observation.logText,
      verdict: observation.isHero
        ? heroVerdict(score)
        : publicVerdict(score),
      score,
      scoreLabel: observation.isHero
        ? "Decision score"
        : "Public-line score",
      confidence,
      rangeRead,
      concept: actionConcept(observation),
      paragraphs,
    },
  };
}
