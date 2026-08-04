import pokerSolver, { type SolvedHand } from "pokersolver";

const { Hand } = pokerSolver;

export const RANKS = [
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "T",
  "J",
  "Q",
  "K",
  "A",
] as const;

export const SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;

export type Rank = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];

export interface PokerCard {
  rank: Rank;
  suit: Suit;
}

export interface SuperiorHand {
  name: string;
  probability: number;
  examples: PokerCard[][];
}

export interface FinalHandOutcome {
  name: string;
  probability: number;
}

export interface EquityAnalysis {
  win: number;
  tie: number;
  loss: number;
  equity: number;
  handName: string;
  handDescription: string;
  superiorNow: number;
  superiorHands: SuperiorHand[];
  improvingCards: number;
  samples: number;
  currentStrengthAvailable: boolean;
  aheadNow: number;
  tieNow: number;
  behindNow: number;
  currentEquity: number;
  positivePotential: number;
  negativePotential: number;
  improveByRiver: number;
  finalHands: FinalHandOutcome[];
  marginOfError: number;
}

export interface Recommendation {
  action: "fold" | "check" | "call" | "bet" | "raise";
  amount?: number;
  confidence: "clear" | "close";
  reason: string;
  decisionEquity: number;
  equityBasis: "active-field" | "opener-range" | "three-bet-range" | "four-bet-range";
  provisional: boolean;
  callEv: number | null;
  checkDownValue: number;
  potOdds: number;
  requiredEquity: number;
}

export interface CallEvMath {
  potBeforeCall: number;
  callCost: number;
  finalPot: number;
  requiredEquity: number;
  expectedReturn: number;
  callEv: number;
}

export interface DecisionContext {
  street: "preflop" | "flop" | "turn" | "river";
  legalActions: string[];
  minBet?: number;
  maxBet?: number;
  pot: number;
  toCall: number;
  currentBet: number;
  heroBet: number;
  activeOpponents: number;
  position: string;
  stack: number;
  holeCards: PokerCard[];
  raiseCount?: number;
  lastAggressorPosition?: string;
  lastAggressorTightness?: number;
  isHeroTurn?: boolean;
  random?: () => number;
}

export function calculateCallEv(
  potBeforeCall: number,
  callCost: number,
  equity: number,
): CallEvMath | null {
  if (callCost <= 0) return null;

  const finalPot = potBeforeCall + callCost;
  if (finalPot <= 0) return null;

  const requiredEquity = callCost / finalPot;
  const expectedReturn = equity * finalPot;

  return {
    potBeforeCall,
    callCost,
    finalPot,
    requiredEquity,
    expectedReturn,
    callEv: expectedReturn - callCost,
  };
}

const rankValue: Record<Rank, number> = {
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

export function createDeck(): PokerCard[] {
  return SUITS.flatMap((suit) =>
    RANKS.map((rank) => ({ rank, suit })),
  );
}

export function cardCode(card: PokerCard): string {
  return `${card.rank}${card.suit[0]}`;
}

export function shortCard(card: PokerCard): string {
  return `${card.rank}${card.suit[0].toUpperCase()}`;
}

export function shuffle<T>(items: T[], random = Math.random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

export function preflopStrength(cards: PokerCard[]): number {
  if (cards.length !== 2) return 0;

  const values = cards.map((card) => rankValue[card.rank]).sort((a, b) => b - a);
  const [high, low] = values;
  const base: Record<number, number> = {
    14: 10,
    13: 8,
    12: 7,
    11: 6,
    10: 5,
    9: 4.5,
    8: 4,
    7: 3.5,
    6: 3,
    5: 2.5,
    4: 2,
    3: 1.5,
    2: 1,
  };

  let score = base[high];
  if (high === low) score = Math.max(5, score * 2);
  if (cards[0].suit === cards[1].suit) score += 2;

  const gap = high - low - 1;
  if (gap === 1) score -= 1;
  if (gap === 2) score -= 2;
  if (gap === 3) score -= 4;
  if (gap >= 4) score -= 5;
  if (gap <= 1 && high < 12 && high !== low) score += 1;

  return Math.max(0, Math.min(1, Math.ceil(score) / 20));
}

function preflopLabel(cards: PokerCard[]): string {
  if (cards.length !== 2) return "Waiting for cards";
  const [first, second] = cards;
  if (first.rank === second.rank) {
    return `Pocket ${first.rank}${first.rank}`;
  }
  const suited = first.suit === second.suit ? " suited" : " offsuit";
  const ordered = [...cards].sort(
    (a, b) => rankValue[b.rank] - rankValue[a.rank],
  );
  return `${ordered[0].rank}${ordered[1].rank}${suited}`;
}

function solve(cards: PokerCard[]): SolvedHand {
  return Hand.solve(cards.map(cardCode));
}

function compareHands(left: SolvedHand, right: SolvedHand): number {
  const winners = Hand.winners([left, right]);
  if (winners.length === 2) return 0;
  return winners[0] === left ? 1 : -1;
}

type RelativeOutcome = "ahead" | "tied" | "behind";

function relativeOutcome(
  hero: SolvedHand,
  opponents: SolvedHand[],
): { state: RelativeOutcome; equityShare: number } {
  const winners = Hand.winners([hero, ...opponents]);
  if (!winners.includes(hero)) {
    return { state: "behind", equityShare: 0 };
  }
  if (winners.length === 1) {
    return { state: "ahead", equityShare: 1 };
  }
  return { state: "tied", equityShare: 1 / winners.length };
}

function countImprovingCards(
  heroCards: PokerCard[],
  board: PokerCard[],
  available: PokerCard[],
): number {
  if (board.length < 3 || board.length >= 5) return 0;
  const current = solve([...heroCards, ...board]);
  return available.reduce((count, card) => {
    const improved = solve([...heroCards, ...board, card]);
    return count + (improved.rank > current.rank ? 1 : 0);
  }, 0);
}

export function estimateEquity({
  heroCards,
  board,
  opponentCount,
  iterations = 700,
  random = Math.random,
}: {
  heroCards: PokerCard[];
  board: PokerCard[];
  opponentCount: number;
  iterations?: number;
  random?: () => number;
}): EquityAnalysis {
  if (heroCards.length !== 2 || opponentCount < 1) {
    return {
      win: 0,
      tie: 0,
      loss: 0,
      equity: 0,
      handName: "Waiting for a hand",
      handDescription: "Deal a new hand to begin.",
      superiorNow: 0,
      superiorHands: [],
      improvingCards: 0,
      samples: 0,
      currentStrengthAvailable: false,
      aheadNow: 0,
      tieNow: 0,
      behindNow: 0,
      currentEquity: 0,
      positivePotential: 0,
      negativePotential: 0,
      improveByRiver: 0,
      finalHands: [],
      marginOfError: 0,
    };
  }

  const knownCodes = new Set([...heroCards, ...board].map(cardCode));
  const available = createDeck().filter((card) => !knownCodes.has(cardCode(card)));
  const futureBoardCount = 5 - board.length;
  const categoryCounts = new Map<
    string,
    {
      count: number;
      examples: Map<string, { count: number; cards: PokerCard[] }>;
    }
  >();

  let wins = 0;
  let ties = 0;
  let losses = 0;
  let equityShares = 0;
  let superiorIterations = 0;
  let aheadNow = 0;
  let tiesNow = 0;
  let behindNow = 0;
  let currentEquityShares = 0;
  let improvedIterations = 0;
  const currentStrengthAvailable = board.length >= 3;
  const heroCurrent = currentStrengthAvailable
    ? solve([...heroCards, ...board])
    : undefined;
  const transitions: Record<
    RelativeOutcome,
    Record<RelativeOutcome, number>
  > = {
    ahead: { ahead: 0, tied: 0, behind: 0 },
    tied: { ahead: 0, tied: 0, behind: 0 },
    behind: { ahead: 0, tied: 0, behind: 0 },
  };
  const finalHandCounts = new Map<string, number>();

  for (let sample = 0; sample < iterations; sample += 1) {
    const deck = shuffle(available, random);
    let cursor = 0;
    const opponentHands: PokerCard[][] = [];
    for (let opponent = 0; opponent < opponentCount; opponent += 1) {
      opponentHands.push([deck[cursor], deck[cursor + 1]]);
      cursor += 2;
    }
    const runout = [...board, ...deck.slice(cursor, cursor + futureBoardCount)];

    const heroFinal = solve([...heroCards, ...runout]);
    const opponentFinals = opponentHands.map((cards) =>
      solve([...cards, ...runout]),
    );
    const finalOutcome = relativeOutcome(heroFinal, opponentFinals);
    if (finalOutcome.state === "ahead") {
      wins += 1;
      equityShares += 1;
    } else if (finalOutcome.state === "tied") {
      ties += 1;
      equityShares += finalOutcome.equityShare;
    } else {
      losses += 1;
    }
    finalHandCounts.set(
      heroFinal.name,
      (finalHandCounts.get(heroFinal.name) ?? 0) + 1,
    );

    if (heroCurrent) {
      const opponentCurrents = opponentHands.map((cards) =>
        solve([...cards, ...board]),
      );
      const currentOutcome = relativeOutcome(heroCurrent, opponentCurrents);
      transitions[currentOutcome.state][finalOutcome.state] += 1;
      currentEquityShares += currentOutcome.equityShare;
      if (currentOutcome.state === "ahead") aheadNow += 1;
      if (currentOutcome.state === "tied") tiesNow += 1;
      if (currentOutcome.state === "behind") behindNow += 1;
      if (heroFinal.rank > heroCurrent.rank) {
        improvedIterations += 1;
      }

      let strongestSuperior:
        | { category: string; cards: PokerCard[]; current: SolvedHand }
        | undefined;
      opponentCurrents.forEach((currentHand, opponentIndex) => {
        if (compareHands(currentHand, heroCurrent) <= 0) return;
        if (
          !strongestSuperior ||
          compareHands(currentHand, strongestSuperior.current) > 0
        ) {
          strongestSuperior = {
            category: currentHand.name,
            cards: opponentHands[opponentIndex],
            current: currentHand,
          };
        }
      });

      if (strongestSuperior) {
        superiorIterations += 1;
        const entry = categoryCounts.get(strongestSuperior.category) ?? {
          count: 0,
          examples: new Map<
            string,
            { count: number; cards: PokerCard[] }
          >(),
        };
        entry.count += 1;
        const exampleCards = [...strongestSuperior.cards].sort(
          (left, right) =>
            rankValue[right.rank] - rankValue[left.rank] ||
            left.suit.localeCompare(right.suit),
        );
        const exampleKey = exampleCards.map(cardCode).join("|");
        const example = entry.examples.get(exampleKey) ?? {
          count: 0,
          cards: exampleCards,
        };
        example.count += 1;
        entry.examples.set(exampleKey, example);
        categoryCounts.set(strongestSuperior.category, entry);
      }
    }
  }

  const madeHand =
    board.length >= 3 ? solve([...heroCards, ...board]) : undefined;
  const superiorHands = [...categoryCounts.entries()]
    .map(([name, entry]) => ({
      name,
      probability: entry.count / iterations,
      examples: [...entry.examples.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 3)
        .map(([, example]) => example.cards),
    }))
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 5);
  const positivePotentialDenominator = behindNow + tiesNow / 2;
  const negativePotentialDenominator = aheadNow + tiesNow / 2;
  const positivePotential =
    positivePotentialDenominator > 0
      ? (transitions.behind.ahead +
          transitions.behind.tied / 2 +
          transitions.tied.ahead / 2) /
        positivePotentialDenominator
      : 0;
  const negativePotential =
    negativePotentialDenominator > 0
      ? (transitions.ahead.behind +
          transitions.ahead.tied / 2 +
          transitions.tied.behind / 2) /
        negativePotentialDenominator
      : 0;
  const finalHands = [...finalHandCounts.entries()]
    .map(([name, count]) => ({
      name,
      probability: count / iterations,
    }))
    .sort((left, right) => right.probability - left.probability);

  return {
    win: wins / iterations,
    tie: ties / iterations,
    loss: losses / iterations,
    equity: equityShares / iterations,
    handName: madeHand?.name ?? "Starting hand",
    handDescription: madeHand?.descr ?? preflopLabel(heroCards),
    superiorNow: superiorIterations / iterations,
    superiorHands,
    improvingCards: countImprovingCards(heroCards, board, available),
    samples: iterations,
    currentStrengthAvailable,
    aheadNow: currentStrengthAvailable ? aheadNow / iterations : 0,
    tieNow: currentStrengthAvailable ? tiesNow / iterations : 0,
    behindNow: currentStrengthAvailable ? behindNow / iterations : 0,
    currentEquity: currentStrengthAvailable
      ? currentEquityShares / iterations
      : 0,
    positivePotential,
    negativePotential,
    improveByRiver: currentStrengthAvailable
      ? improvedIterations / iterations
      : 0,
    finalHands,
    marginOfError: 0.98 / Math.sqrt(iterations),
  };
}

function positionalOpenThreshold(position: string): number {
  if (position === "UTG") return 0.56;
  if (position === "HJ") return 0.52;
  if (position === "CO") return 0.48;
  if (position === "BTN") return 0.42;
  if (position === "SB") return 0.47;
  return 0.5;
}

function handKey(cards: PokerCard[]): string {
  if (cards.length !== 2) return "";
  const ordered = [...cards].sort(
    (left, right) => rankValue[right.rank] - rankValue[left.rank],
  );
  if (ordered[0].rank === ordered[1].rank) return ordered[0].rank.repeat(2);
  return `${ordered[0].rank}${ordered[1].rank}${
    ordered[0].suit === ordered[1].suit ? "s" : "o"
  }`;
}

function range(keys: string): Set<string> {
  return new Set(keys.trim().split(/\s+/));
}

const PREFLOP_OPEN_RANGES: Record<string, Set<string>> = {
  UTG: range(`
    55 66 77 88 99 TT JJ QQ KK AA
    A4s A5s A8s A9s ATs AJs AQs AKs
    KTs KJs KQs QTs QJs JTs T9s
    AJo AQo AKo KQo
  `),
  HJ: range(`
    44 55 66 77 88 99 TT JJ QQ KK AA
    A2s A3s A4s A5s A6s A7s A8s A9s ATs AJs AQs AKs
    K9s KTs KJs KQs Q9s QTs QJs J9s JTs T9s 98s 87s
    ATo AJo AQo AKo KJo KQo QJo
  `),
  CO: range(`
    22 33 44 55 66 77 88 99 TT JJ QQ KK AA
    A2s A3s A4s A5s A6s A7s A8s A9s ATs AJs AQs AKs
    K7s K8s K9s KTs KJs KQs Q8s Q9s QTs QJs
    J8s J9s JTs T8s T9s 97s 98s 86s 87s 75s 76s 65s 54s
    A8o A9o ATo AJo AQo AKo KTo KJo KQo QTo QJo JTo
  `),
  BTN: range(`
    22 33 44 55 66 77 88 99 TT JJ QQ KK AA
    A2s A3s A4s A5s A6s A7s A8s A9s ATs AJs AQs AKs
    K2s K3s K4s K5s K6s K7s K8s K9s KTs KJs KQs
    Q5s Q6s Q7s Q8s Q9s QTs QJs J7s J8s J9s JTs
    T7s T8s T9s 96s 97s 98s 85s 86s 87s 74s 75s 76s 64s 65s 54s
    A2o A3o A4o A5o A6o A7o A8o A9o ATo AJo AQo AKo
    K8o K9o KTo KJo KQo Q9o QTo QJo J9o JTo T9o
  `),
  SB: range(`
    22 33 44 55 66 77 88 99 TT JJ QQ KK AA
    A2s A3s A4s A5s A6s A7s A8s A9s ATs AJs AQs AKs
    K5s K6s K7s K8s K9s KTs KJs KQs Q7s Q8s Q9s QTs QJs
    J8s J9s JTs T8s T9s 97s 98s 86s 87s 75s 76s 65s 54s
    A7o A8o A9o ATo AJo AQo AKo KTo KJo KQo QTo QJo JTo
  `),
};

const THREE_BET_RANGE = range(`
  88 99 TT JJ QQ KK AA
  A4s A5s ATs AJs AQs AKs KJs KQs QJs
  AJo AQo AKo KQo
`);

const TIGHT_THREE_BET_RANGE = range(`
  TT JJ QQ KK AA AQs AKs AQo AKo KQs
`);

const FOUR_BET_RANGE = range(`QQ KK AA AQs AKs AKo`);

const SINGLE_OPEN_RAISE = range(`JJ QQ KK AA AQs AKs AKo`);
const SINGLE_OPEN_CALL = range(`
  22 33 44 55 66 77 88 99 TT
  A2s A3s A4s A5s A6s A7s A8s A9s ATs AJs
  K9s KTs KJs KQs Q9s QTs QJs J9s JTs T9s 98s 87s 76s 65s
  AJo AQo KQo
`);
const THREE_BET_CALL = range(`TT JJ QQ AQs AKs AQo AKo KQs`);
const THREE_BET_RAISE = range(`KK AA AKs`);
const FOUR_BET_CALL = range(`QQ KK AA AKs AKo`);

function modeledRange(context: DecisionContext): {
  keys: Set<string>;
  basis: Recommendation["equityBasis"];
} {
  const raiseCount = context.raiseCount ?? (context.currentBet > 2 ? 1 : 0);
  if (raiseCount >= 3) {
    return { keys: FOUR_BET_RANGE, basis: "four-bet-range" };
  }
  if (raiseCount >= 2) {
    return {
      keys:
        (context.lastAggressorTightness ?? 0.5) >= 0.65
          ? TIGHT_THREE_BET_RANGE
          : THREE_BET_RANGE,
      basis: "three-bet-range",
    };
  }

  const position = context.lastAggressorPosition ?? "HJ";
  const base = PREFLOP_OPEN_RANGES[position] ?? PREFLOP_OPEN_RANGES.HJ;
  if ((context.lastAggressorTightness ?? 0.5) >= 0.68) {
    const tighterPosition = position === "BTN" ? "CO" : position === "CO" ? "HJ" : "UTG";
    return {
      keys: PREFLOP_OPEN_RANGES[tighterPosition] ?? base,
      basis: "opener-range",
    };
  }
  return { keys: base, basis: "opener-range" };
}

function estimatePreflopRangeEquity(
  heroCards: PokerCard[],
  opponentRange: Set<string>,
  iterations: number,
  random: () => number,
): number {
  const heroCodes = new Set(heroCards.map(cardCode));
  const available = createDeck().filter((card) => !heroCodes.has(cardCode(card)));
  const opponentCombos: [PokerCard, PokerCard][] = [];
  for (let first = 0; first < available.length - 1; first += 1) {
    for (let second = first + 1; second < available.length; second += 1) {
      const combo: [PokerCard, PokerCard] = [available[first], available[second]];
      if (opponentRange.has(handKey(combo))) opponentCombos.push(combo);
    }
  }
  if (!opponentCombos.length) return 0;

  let equity = 0;
  for (let sample = 0; sample < iterations; sample += 1) {
    const opponent = opponentCombos[Math.floor(random() * opponentCombos.length)];
    const blocked = new Set([...heroCards, ...opponent].map(cardCode));
    const runout = shuffle(
      createDeck().filter((card) => !blocked.has(cardCode(card))),
      random,
    ).slice(0, 5);
    const hero = solve([...heroCards, ...runout]);
    const villain = solve([...opponent, ...runout]);
    const result = compareHands(hero, villain);
    equity += result > 0 ? 1 : result === 0 ? 0.5 : 0;
  }
  return equity / iterations;
}

function preflopResponse(
  context: DecisionContext,
): "fold" | "call" | "raise" | null {
  const key = handKey(context.holeCards);
  const raiseCount = context.raiseCount ?? (context.currentBet > 2 ? 1 : 0);
  if (raiseCount <= 1) {
    if (
      SINGLE_OPEN_RAISE.has(key) ||
      (context.position === "SB" && key === "AQo")
    ) {
      return "raise";
    }
    if (SINGLE_OPEN_CALL.has(key)) return "call";
    return "fold";
  }
  if (raiseCount === 2) {
    if (THREE_BET_RAISE.has(key)) return "raise";
    if (THREE_BET_CALL.has(key)) return "call";
    return "fold";
  }
  return FOUR_BET_CALL.has(key) ? "call" : "fold";
}

export function recommendAction(
  context: DecisionContext,
  analysis: EquityAnalysis,
): Recommendation {
  const {
    legalActions,
    pot,
    toCall,
    currentBet,
    activeOpponents,
    street,
    position,
    holeCards,
  } = context;
  const fairShare = 1 / (activeOpponents + 1);
  const usePreflopRange = street === "preflop" && toCall > 0 && currentBet > 2;
  const rangeModel = usePreflopRange ? modeledRange(context) : null;
  const decisionEquity = rangeModel
    ? estimatePreflopRangeEquity(
        holeCards,
        rangeModel.keys,
        1400,
        context.random ?? Math.random,
      )
    : analysis.equity;
  const equityBasis = rangeModel?.basis ?? "active-field";
  const equityEdge = decisionEquity - fairShare;
  const callMath = calculateCallEv(pot, toCall, decisionEquity);
  const potOdds = callMath?.requiredEquity ?? 0;
  const callEv = callMath?.callEv ?? null;
  const checkDownValue = decisionEquity * pot;
  const metrics = {
    decisionEquity,
    equityBasis,
    provisional: context.isHeroTurn === false,
    callEv,
    checkDownValue,
    potOdds,
    requiredEquity: potOdds,
  };
  const aggressiveAction = legalActions.includes("raise")
    ? "raise"
    : legalActions.includes("bet")
      ? "bet"
      : null;

  const suggestedAmount = aggressiveAction
    ? Math.max(
        context.minBet ?? 0,
        Math.min(
          context.maxBet ?? context.stack,
          aggressiveAction === "raise"
            ? currentBet + Math.max(currentBet, Math.round(pot * 0.65))
            : Math.max(2, Math.round(pot * 0.6)),
        ),
      )
    : undefined;

  if (street === "preflop" && currentBet <= 2 && aggressiveAction) {
    const strength = preflopStrength(holeCards);
    const threshold = positionalOpenThreshold(position);
    if (strength >= threshold) {
      return {
        action: aggressiveAction,
        amount: Math.max(context.minBet ?? 4, Math.min(context.maxBet ?? 8, 6)),
        confidence: strength > threshold + 0.12 ? "clear" : "close",
        reason: `${position} can open this ${Math.round(strength * 100)}-strength starting hand for value.`,
        ...metrics,
      };
    }
    if (legalActions.includes("check")) {
      return {
        action: "check",
        confidence: "clear",
        reason: "Take the free flop; this hand is not strong enough to build the pot.",
        ...metrics,
      };
    }
    if (legalActions.includes("fold")) {
      return {
        action: "fold",
        confidence: strength < threshold - 0.1 ? "clear" : "close",
        reason: `From ${position}, this starting hand falls below a disciplined opening range.`,
        ...metrics,
      };
    }
  }

  if (usePreflopRange) {
    const response = preflopResponse(context);
    const key = handKey(holeCards);
    const rangeName =
      equityBasis === "opener-range"
        ? `${context.lastAggressorPosition ?? "opener"} opening range`
        : equityBasis === "three-bet-range"
          ? "3-betting range"
          : "4-betting range";
    const preview = context.isHeroTurn === false ? "If action stays unchanged, " : "";
    const inPosition = position === "BTN" || position === "CO";
    const realizationCredit = inPosition ? 0.025 : 0;

    if (response === "raise" && aggressiveAction) {
      const multiplier = inPosition ? 3 : 4;
      const amount = Math.max(
        context.minBet ?? currentBet * multiplier,
        Math.min(context.maxBet ?? context.stack, currentBet * multiplier),
      );
      return {
        action: aggressiveAction,
        amount,
        confidence: decisionEquity > potOdds + 0.16 ? "clear" : "close",
        reason: `${preview}${key} is strong enough to re-raise against the modeled ${rangeName}; its range equity is ${Math.round(decisionEquity * 100)}%.`,
        ...metrics,
      };
    }

    if (
      response === "call" &&
      legalActions.includes("call") &&
      decisionEquity + realizationCredit >= potOdds
    ) {
      return {
        action: "call",
        confidence: decisionEquity - potOdds > 0.1 ? "clear" : "close",
        reason: `${preview}${key} is a standard continue from ${position} against the modeled ${rangeName}. Its ${Math.round(decisionEquity * 100)}% range equity clears the ${Math.round(potOdds * 100)}% price${inPosition ? " and position helps it realize that equity" : ""}.`,
        ...metrics,
      };
    }

    return {
      action: "fold",
      confidence: decisionEquity + realizationCredit < potOdds - 0.08 ? "clear" : "close",
      reason: `${preview}${key} falls outside the modeled continuing range against this ${rangeName} at a ${Math.round(potOdds * 100)}% price.`,
      ...metrics,
    };
  }

  if (toCall > 0) {
    const strongRaise = decisionEquity > fairShare + 0.2;
    if (aggressiveAction && strongRaise) {
      return {
        action: aggressiveAction,
        amount: suggestedAmount,
        confidence: "clear",
        reason: `Your ${Math.round(decisionEquity * 100)}% equity is well above the ${Math.round(potOdds * 100)}% price; raising extracts value.`,
        ...metrics,
      };
    }
    if ((callEv ?? -1) >= 0 && legalActions.includes("call")) {
      const margin = decisionEquity - potOdds;
      return {
        action: "call",
        confidence: margin > 0.08 ? "clear" : "close",
        reason: `Calling needs ${Math.round(potOdds * 100)}% equity; the unknown-hand estimate is ${Math.round(decisionEquity * 100)}%.`,
        ...metrics,
      };
    }
    return {
      action: "fold",
      confidence:
        potOdds - decisionEquity > 0.08 || analysis.loss > 0.75
          ? "clear"
          : "close",
      reason: `The call price needs ${Math.round(potOdds * 100)}% equity, above the ${Math.round(decisionEquity * 100)}% estimate.`,
      ...metrics,
    };
  }

  if (aggressiveAction && equityEdge > 0.08) {
    return {
      action: aggressiveAction,
      amount: suggestedAmount,
      confidence: equityEdge > 0.18 ? "clear" : "close",
      reason: `You hold more than your fair share of this ${activeOpponents + 1}-way pot; a 60% pot value bet is reasonable.`,
      ...metrics,
    };
  }

  return {
    action: "check",
    confidence: Math.abs(equityEdge) < 0.05 ? "close" : "clear",
    reason:
      "Checking keeps the pot controlled while you realize your remaining equity.",
    ...metrics,
  };
}

export function scoreDecision({
  chosenAction,
  amount,
  recommendation,
  context,
}: {
  chosenAction: string;
  amount?: number;
  recommendation: Recommendation;
  context: DecisionContext;
}): { score: number; estimatedRegret: number; note: string } {
  if (chosenAction === recommendation.action) {
    const sizingPenalty =
      amount && recommendation.amount
        ? Math.min(
            12,
            Math.abs(amount - recommendation.amount) /
              Math.max(1, recommendation.amount) *
              24,
          )
        : 0;
    return {
      score: Math.round(100 - sizingPenalty),
      estimatedRegret: 0,
      note:
        sizingPenalty > 5
          ? "The action is sound; the sizing could be closer to the suggested amount."
          : "This matches the coach's highest-value action.",
    };
  }

  const chosenAggressive = chosenAction === "bet" || chosenAction === "raise";
  const recommendedAggressive =
    recommendation.action === "bet" || recommendation.action === "raise";
  const callEv = recommendation.callEv ?? 0;

  if (chosenAction === "fold") {
    const regret = Math.max(0, callEv);
    return {
      score: recommendation.confidence === "close" ? 72 : 45,
      estimatedRegret: regret,
      note:
        regret > 0
          ? "Folding gives up a call that was estimated to be profitable."
          : "A conservative fold in a close spot.",
    };
  }

  if (chosenAction === "call") {
    const regret = Math.max(0, -callEv);
    return {
      score:
        recommendation.action === "fold"
          ? recommendation.confidence === "close"
            ? 68
            : 38
          : 82,
      estimatedRegret: regret,
      note:
        regret > 0
          ? "The call pays more than the hand's estimated equity supports."
          : "Calling is reasonable, though a raise may earn more with this edge.",
    };
  }

  if (chosenAction === "check" && recommendedAggressive) {
    const fairShare = 1 / (context.activeOpponents + 1);
    const missedValue = Math.max(
      0,
      (recommendation.decisionEquity - fairShare) *
        (recommendation.amount ?? context.pot) *
        0.5,
    );
    return {
      score: recommendation.confidence === "close" ? 78 : 62,
      estimatedRegret: missedValue,
      note: "Checking is safe, but likely misses a value-building opportunity.",
    };
  }

  if (chosenAggressive && !recommendedAggressive) {
    const risk = Math.max(
      0,
      (recommendation.requiredEquity - recommendation.decisionEquity) *
        (amount ?? context.pot),
    );
    return {
      score: recommendation.confidence === "close" ? 70 : 48,
      estimatedRegret: risk,
      note: "This aggressive line asks a weaker range position to support a larger pot.",
    };
  }

  return {
    score: 76,
    estimatedRegret: 0,
    note: "A defensible alternative in a close decision.",
  };
}
