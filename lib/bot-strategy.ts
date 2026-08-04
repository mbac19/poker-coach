import {
  estimateEquity,
  preflopStrength,
  type PokerCard,
} from "./poker-analysis";

export interface BotProfile {
  name: string;
  shortName: string;
  style: string;
  tightness: number;
  aggression: number;
  bluffRate: number;
}

export const BOT_PROFILES: BotProfile[] = [
  {
    name: "Maya",
    shortName: "M",
    style: "Balanced",
    tightness: 0.5,
    aggression: 0.58,
    bluffRate: 0.08,
  },
  {
    name: "Theo",
    shortName: "T",
    style: "Tight",
    tightness: 0.72,
    aggression: 0.43,
    bluffRate: 0.03,
  },
  {
    name: "Jules",
    shortName: "J",
    style: "Loose",
    tightness: 0.28,
    aggression: 0.5,
    bluffRate: 0.12,
  },
  {
    name: "River",
    shortName: "R",
    style: "Aggressive",
    tightness: 0.42,
    aggression: 0.8,
    bluffRate: 0.18,
  },
  {
    name: "Nina",
    shortName: "N",
    style: "Tricky",
    tightness: 0.38,
    aggression: 0.66,
    bluffRate: 0.15,
  },
];

export interface BotDecisionInput {
  // Fair-play boundary: only the acting bot's private cards belong here.
  profile: BotProfile;
  legalActions: string[];
  chipRange?: { min: number; max: number };
  holeCards: PokerCard[];
  board: PokerCard[];
  street: "preflop" | "flop" | "turn" | "river";
  activeOpponents: number;
  pot: number;
  toCall: number;
  currentBet: number;
  stack: number;
  position: string;
  random?: () => number;
}

export interface BotDecision {
  action: "fold" | "check" | "call" | "bet" | "raise";
  amount?: number;
  thinking: string;
  strength: number;
  strengthLabel: "Starting-hand score" | "Estimated equity";
  potOdds: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function chooseBetSize(
  input: BotDecisionInput,
  equity: number,
): number | undefined {
  if (!input.chipRange) return undefined;
  const { min, max } = input.chipRange;
  const potFraction =
    equity > 0.72 ? 0.8 : input.profile.aggression > 0.7 ? 0.66 : 0.5;
  const target =
    input.currentBet > 0
      ? input.currentBet + Math.round(input.pot * potFraction)
      : Math.round(input.pot * potFraction);
  return clamp(Math.max(min, target), min, max);
}

export function chooseBotDecision(input: BotDecisionInput): BotDecision {
  const random = input.random ?? Math.random;
  const isPreflop = input.street === "preflop";
  const rawEquity = isPreflop
    ? preflopStrength(input.holeCards)
    : estimateEquity({
        heroCards: input.holeCards,
        board: input.board,
        opponentCount: Math.max(1, input.activeOpponents),
        iterations: 110,
        random,
      }).equity;

  const multiwayPenalty = Math.max(0, input.activeOpponents - 1) * 0.025;
  const equity = Math.max(0, rawEquity - multiwayPenalty);
  const potOdds =
    input.toCall > 0 ? input.toCall / (input.pot + input.toCall) : 0;
  const looseness = 1 - input.profile.tightness;
  const continueThreshold =
    potOdds + 0.025 + input.profile.tightness * 0.045 + multiwayPenalty;
  const strongThreshold = isPreflop
    ? 0.56 + input.profile.tightness * 0.08
    : 1 / (input.activeOpponents + 1) + 0.2;
  const aggressiveAction = input.legalActions.includes("raise")
    ? "raise"
    : input.legalActions.includes("bet")
      ? "bet"
      : null;
  const reasoning = {
    strength: equity,
    strengthLabel: isPreflop
      ? ("Starting-hand score" as const)
      : ("Estimated equity" as const),
    potOdds,
  };

  if (input.toCall > 0) {
    const bluffRaise =
      aggressiveAction &&
      equity < continueThreshold &&
      random() < input.profile.bluffRate * 0.28;
    const valueRaise =
      aggressiveAction &&
      equity > strongThreshold &&
      random() < input.profile.aggression * 0.64;

    if (bluffRaise || valueRaise) {
      return {
        action: aggressiveAction,
        amount: chooseBetSize(input, equity),
        thinking: bluffRaise ? "pressure raise" : "value raise",
        ...reasoning,
      };
    }

    if (
      input.legalActions.includes("call") &&
      (equity >= continueThreshold - looseness * 0.055 ||
        random() < input.profile.bluffRate * 0.18)
    ) {
      return {
        action: "call",
        thinking: "continues at this price",
        ...reasoning,
      };
    }

    return {
      action: "fold",
      thinking: "range is too weak for the price",
      ...reasoning,
    };
  }

  const fairShare = 1 / (input.activeOpponents + 1);
  const valueBet =
    aggressiveAction &&
    equity > fairShare + 0.08 + input.profile.tightness * 0.025 &&
    random() < input.profile.aggression;
  const bluff =
    aggressiveAction &&
    equity < fairShare &&
    random() < input.profile.bluffRate;

  if (valueBet || bluff) {
    return {
      action: aggressiveAction,
      amount: chooseBetSize(input, equity),
      thinking: bluff ? "takes an aggressive stab" : "builds the pot",
      ...reasoning,
    };
  }

  if (input.legalActions.includes("check")) {
    return {
      action: "check",
      thinking: "controls the pot",
      ...reasoning,
    };
  }

  if (input.legalActions.includes("call")) {
    return {
      action: "call",
      thinking: "checks the option",
      ...reasoning,
    };
  }

  return {
    action: "fold",
    thinking: "releases the hand",
    ...reasoning,
  };
}
