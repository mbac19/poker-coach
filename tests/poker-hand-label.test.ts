import assert from "node:assert/strict";
import test from "node:test";
import {
  cardKeysFormingEvaluatedHands,
  cardsFormingEvaluatedHand,
  describeEvaluatedHand,
} from "../lib/poker-hand-label";
import type { PokerCard } from "../lib/poker-analysis";

function card(rank: PokerCard["rank"]): PokerCard {
  return { rank, suit: "spades" };
}

test("showdown hands use beginner-readable names", () => {
  assert.equal(
    describeEvaluatedHand({
      ranking: 0,
      cards: [card("A"), card("J"), card("9"), card("5"), card("2")],
    }),
    "Ace High",
  );
  assert.equal(
    describeEvaluatedHand({
      ranking: 1,
      cards: [card("Q"), card("Q"), card("A"), card("9"), card("4")],
    }),
    "Pair of Queens",
  );
  assert.equal(
    describeEvaluatedHand({
      ranking: 2,
      cards: [card("K"), card("K"), card("T"), card("T"), card("A")],
    }),
    "Two Pair, Kings and Tens",
  );
  assert.equal(
    describeEvaluatedHand({
      ranking: 6,
      cards: [card("J"), card("J"), card("J"), card("8"), card("8")],
    }),
    "Full House, Jacks over Eights",
  );
});

test("showdown highlights isolate the cards forming the named hand", () => {
  const pair = [
    card("8"),
    { rank: "8", suit: "hearts" } as PokerCard,
    card("A"),
    card("J"),
    card("4"),
  ];
  assert.deepEqual(
    cardsFormingEvaluatedHand({ ranking: 1, cards: pair }),
    pair.slice(0, 2),
  );

  const twoPair = [
    card("K"),
    { rank: "K", suit: "hearts" } as PokerCard,
    card("T"),
    { rank: "T", suit: "diamonds" } as PokerCard,
    card("A"),
  ];
  assert.deepEqual(
    cardsFormingEvaluatedHand({ ranking: 2, cards: twoPair }),
    twoPair.slice(0, 4),
  );

  const straight = [card("9"), card("8"), card("7"), card("6"), card("5")];
  assert.deepEqual(
    cardsFormingEvaluatedHand({ ranking: 4, cards: straight }),
    straight,
  );
});

test("a tied board hand produces one shared set of highlighted cards", () => {
  const boardStraight = [
    card("9"),
    { rank: "8", suit: "hearts" } as PokerCard,
    { rank: "7", suit: "clubs" } as PokerCard,
    { rank: "6", suit: "diamonds" } as PokerCard,
    card("5"),
  ];
  const tiedHand = { ranking: 4, cards: boardStraight };

  assert.deepEqual(cardKeysFormingEvaluatedHands([tiedHand, tiedHand]), [
    "9s",
    "8h",
    "7c",
    "6d",
    "5s",
  ]);
});
