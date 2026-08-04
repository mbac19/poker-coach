import type { PokerCard } from "@/lib/poker-analysis";

export interface EvaluatedPokerHand {
  cards: PokerCard[];
  ranking: number;
}

const RANK_NAMES: Record<PokerCard["rank"], string> = {
  "2": "Two",
  "3": "Three",
  "4": "Four",
  "5": "Five",
  "6": "Six",
  "7": "Seven",
  "8": "Eight",
  "9": "Nine",
  T: "Ten",
  J: "Jack",
  Q: "Queen",
  K: "King",
  A: "Ace",
};

const RANK_PLURALS: Record<PokerCard["rank"], string> = {
  "2": "Twos",
  "3": "Threes",
  "4": "Fours",
  "5": "Fives",
  "6": "Sixes",
  "7": "Sevens",
  "8": "Eights",
  "9": "Nines",
  T: "Tens",
  J: "Jacks",
  Q: "Queens",
  K: "Kings",
  A: "Aces",
};

const HAND_RANKING = {
  highCard: 0,
  pair: 1,
  twoPair: 2,
  threeOfAKind: 3,
  straight: 4,
  flush: 5,
  fullHouse: 6,
  fourOfAKind: 7,
  straightFlush: 8,
  royalFlush: 9,
} as const;

export function describeEvaluatedHand(hand: EvaluatedPokerHand): string {
  const firstRank = hand.cards[0]?.rank;
  if (!firstRank) return "Made Hand";

  if (hand.ranking === HAND_RANKING.highCard) {
    return `${RANK_NAMES[firstRank]} High`;
  }
  if (hand.ranking === HAND_RANKING.pair) {
    return `Pair of ${RANK_PLURALS[firstRank]}`;
  }
  if (hand.ranking === HAND_RANKING.twoPair) {
    const secondPairRank = hand.cards[2]?.rank;
    return secondPairRank
      ? `Two Pair, ${RANK_PLURALS[firstRank]} and ${RANK_PLURALS[secondPairRank]}`
      : "Two Pair";
  }
  if (hand.ranking === HAND_RANKING.threeOfAKind) {
    return `Three of a Kind, ${RANK_PLURALS[firstRank]}`;
  }
  if (hand.ranking === HAND_RANKING.straight) {
    return `${RANK_NAMES[firstRank]}-high Straight`;
  }
  if (hand.ranking === HAND_RANKING.flush) {
    return `${RANK_NAMES[firstRank]}-high Flush`;
  }
  if (hand.ranking === HAND_RANKING.fullHouse) {
    const pairRank = hand.cards[3]?.rank;
    return pairRank
      ? `Full House, ${RANK_PLURALS[firstRank]} over ${RANK_PLURALS[pairRank]}`
      : "Full House";
  }
  if (hand.ranking === HAND_RANKING.fourOfAKind) {
    return `Four of a Kind, ${RANK_PLURALS[firstRank]}`;
  }
  if (hand.ranking === HAND_RANKING.straightFlush) {
    return `${RANK_NAMES[firstRank]}-high Straight Flush`;
  }
  if (hand.ranking === HAND_RANKING.royalFlush) {
    return "Royal Flush";
  }
  return "Made Hand";
}

export function cardsFormingEvaluatedHand(
  hand: EvaluatedPokerHand,
): PokerCard[] {
  const firstRank = hand.cards[0]?.rank;
  if (!firstRank) return [];

  if (hand.ranking === HAND_RANKING.highCard) {
    return hand.cards.slice(0, 1);
  }
  if (
    hand.ranking === HAND_RANKING.pair ||
    hand.ranking === HAND_RANKING.threeOfAKind ||
    hand.ranking === HAND_RANKING.fourOfAKind
  ) {
    return hand.cards.filter((card) => card.rank === firstRank);
  }
  if (hand.ranking === HAND_RANKING.twoPair) {
    const secondPairRank = hand.cards[2]?.rank;
    return hand.cards.filter(
      (card) => card.rank === firstRank || card.rank === secondPairRank,
    );
  }
  if (
    hand.ranking === HAND_RANKING.straight ||
    hand.ranking === HAND_RANKING.flush ||
    hand.ranking === HAND_RANKING.fullHouse ||
    hand.ranking === HAND_RANKING.straightFlush ||
    hand.ranking === HAND_RANKING.royalFlush
  ) {
    return hand.cards;
  }
  return hand.cards;
}

export function cardKeysFormingEvaluatedHands(
  hands: EvaluatedPokerHand[],
): string[] {
  return Array.from(
    new Set(
      hands.flatMap((hand) =>
        cardsFormingEvaluatedHand(hand).map(
          (card) => `${card.rank}${card.suit[0]}`,
        ),
      ),
    ),
  );
}
