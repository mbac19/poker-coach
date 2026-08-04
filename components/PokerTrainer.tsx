"use client";

import {
  AudioLines,
  BarChart3,
  Brain,
  Calculator,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Gavel,
  Info,
  Percent,
  RotateCcw,
  Sparkles,
  Target,
  Trophy,
  X,
} from "lucide-react";
import { Table } from "poker-ts";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BOT_PROFILES,
  chooseBotDecision,
  type BotProfile,
} from "@/lib/bot-strategy";
import { positionForSeat, TABLE_CONFIG } from "@/lib/config";
import {
  calculateCallEv,
  cardCode,
  estimateEquity,
  recommendAction,
  scoreDecision,
  type DecisionContext,
  type EquityAnalysis,
  type PokerCard,
  type Recommendation,
} from "@/lib/poker-analysis";
import {
  cardKeysFormingEvaluatedHands,
  describeEvaluatedHand,
} from "@/lib/poker-hand-label";
import {
  createHandSeed,
  createPokerTable,
  nextHandBuyIns,
  restorePokerTable,
  type EngineAction,
  type PokerEngineState,
} from "@/lib/poker-game-state";
import {
  beginPlayerHand,
  createPlayerModels,
  judgePokerAction,
  readPlayer,
  restorePlayerModels,
  type CommentaryEntry,
  type PlayerModel,
  type PlayerModelSeed,
} from "@/lib/poker-commentator";

const HERO_SEAT = 0;
const STATS_KEY = "river-room-trainer-stats-v1";
const PLAYER_MODELS_KEY = "river-room-player-models-v1";
const BOT_THINK_DELAY_MS = 260;
const BOT_REVIEW_DELAY_MS = 1450;
const HERO_DEAL_HOLD_MS = 950;
const BOARD_REVEAL_HOLD_MS = 1100;
const COACH_ANALYSIS_ITERATIONS = 2400;
const MAX_COMMENTARY_ENTRIES = 160;

const PLAYER_MODEL_SEEDS: PlayerModelSeed[] = [
  {
    seat: HERO_SEAT,
    name: "You",
    style: "Learning",
    tightness: 0.5,
    aggression: 0.5,
    bluffRate: 0.08,
  },
  ...BOT_PROFILES.map((profile, index) => ({
    seat: index + 1,
    name: profile.name,
    style: profile.style,
    tightness: profile.tightness,
    aggression: profile.aggression,
    bluffRate: profile.bluffRate,
  })),
];

type Street = "preflop" | "flop" | "turn" | "river";
type LegalAction = "fold" | "check" | "call" | "bet" | "raise";
type SnapshotTransition = "deal" | "board" | "action";
type SeatState = {
  totalChips: number;
  stack: number;
  betSize: number;
} | null;

interface HandFinish {
  street: Street;
  finalPot: number;
  board: PokerCard[];
  holeCards: Array<PokerCard[] | null>;
  eligibleSeats: number[];
  winners: number[];
  winnerText: string;
  winningHandLabel: string | null;
  winningCardKeys: string[];
  heroDelta: number;
}

interface GameSnapshot {
  version: number;
  handNumber: number;
  inProgress: boolean;
  betting: boolean;
  street: Street;
  board: PokerCard[];
  holeCards: Array<PokerCard[] | null>;
  seats: SeatState[];
  activeSeats: number[];
  pot: number;
  actor: number | null;
  button: number;
  legalActions: LegalAction[];
  chipRange?: { min: number; max: number };
  finish?: HandFinish;
  transition: SnapshotTransition;
}

interface DecisionRecord {
  id: string;
  hand: number;
  street: Street;
  action: string;
  recommended: string;
  score: number;
  regret: number;
}

interface BotDecisionReview {
  seat: number;
  actionLabel: string;
  thinking: string;
  strength: number;
  strengthLabel: "Starting-hand score" | "Estimated equity";
  potOdds: number;
  toCall: number;
  potBefore: number;
  potAfter: number;
  position: string;
  street: Street;
  style: string;
}

type HistoryStatus = "saving" | "saved" | "error";

interface StoredHistorySession {
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  latestSequence: number;
}

interface SessionStats {
  hands: number;
  net: number;
  decisions: number;
  scoreTotal: number;
  optimal: number;
  estimatedRegret: number;
  byStreet: Record<Street, { decisions: number; scoreTotal: number }>;
  recent: DecisionRecord[];
}

interface PersistedGameState {
  schemaVersion: 1;
  gameId: string;
  savedAt: string;
  engine: PokerEngineState;
  view: {
    snapshot: GameSnapshot;
    eventLog: string[];
    lastActions: Record<number, string>;
    botReview: BotDecisionReview | null;
    commentator: {
      entries: CommentaryEntry[];
      playerModels: PlayerModel[];
    };
    hero: {
      betAmount: number;
    };
    ui: {
      hintsEnabled: boolean;
      rightTab: "coach" | "commentator" | "stats";
    };
    stats: SessionStats;
  };
}

const EMPTY_STATS: SessionStats = {
  hands: 0,
  net: 0,
  decisions: 0,
  scoreTotal: 0,
  optimal: 0,
  estimatedRegret: 0,
  byStreet: {
    preflop: { decisions: 0, scoreTotal: 0 },
    flop: { decisions: 0, scoreTotal: 0 },
    turn: { decisions: 0, scoreTotal: 0 },
    river: { decisions: 0, scoreTotal: 0 },
  },
  recent: [],
};

const SUIT_SYMBOLS: Record<PokerCard["suit"], string> = {
  clubs: "♣",
  diamonds: "♦",
  hearts: "♥",
  spades: "♠",
};

function asPokerCards(cards: unknown): PokerCard[] {
  return (cards ?? []) as PokerCard[];
}

function rankLabel(rank: PokerCard["rank"]): string {
  return rank === "T" ? "10" : rank;
}

function describeCards(cards: PokerCard[]): string {
  return cards
    .map((card) => `${rankLabel(card.rank)}${SUIT_SYMBOLS[card.suit]}`)
    .join(" ");
}

function money(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? "-" : "";
  return `${sign}$${Math.abs(rounded).toLocaleString("en-US")}`;
}

function preciseMoney(value: number): string {
  const normalized = Math.abs(value) < 0.005 ? 0 : value;
  const sign = normalized < 0 ? "-" : "";
  return `${sign}$${Math.abs(normalized).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function signedPreciseMoney(value: number): string {
  return `${value >= 0 ? "+" : ""}${preciseMoney(value)}`;
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function precisePercent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function percentagePoints(value: number): string {
  return `±${Math.max(1, Math.round(value * 100))} pts`;
}

function playerName(seat: number): string {
  return seat === HERO_SEAT ? "You" : BOT_PROFILES[seat - 1]?.name ?? "Bot";
}

function loadPlayerModels(): PlayerModel[] {
  if (typeof window === "undefined") {
    return createPlayerModels(PLAYER_MODEL_SEEDS);
  }
  try {
    const stored = window.localStorage.getItem(PLAYER_MODELS_KEY);
    return restorePlayerModels(
      stored ? JSON.parse(stored) : null,
      PLAYER_MODEL_SEEDS,
    );
  } catch {
    return createPlayerModels(PLAYER_MODEL_SEEDS);
  }
}

function formatAction(
  action: LegalAction,
  amount?: number,
  callAmount?: number,
): string {
  if (action === "call") {
    return `Call ${money(callAmount ?? 0)}`;
  }
  const amountLabel =
    amount && (action === "bet" || action === "raise")
      ? ` to ${money(amount)}`
      : "";
  return `${action[0].toUpperCase()}${action.slice(1)}${amountLabel}`;
}

function chipsAddedByAction(
  action: LegalAction,
  amount: number | undefined,
  toCall: number,
  actorBet: number,
): number {
  if (action === "call") return toCall;
  if (action === "bet" || action === "raise") {
    return Math.max(0, (amount ?? actorBet) - actorBet);
  }
  return 0;
}

function currentPot(table: InstanceType<typeof Table>): number {
  const collected = table.pots().reduce((sum, pot) => sum + pot.size, 0);
  const liveBets = table
    .seats()
    .reduce((sum, seat) => sum + (seat?.betSize ?? 0), 0);
  return collected + liveBets;
}

function currentActiveSeats(table: InstanceType<typeof Table>): number[] {
  if (!table.isHandInProgress()) return [];
  return table
    .handPlayers()
    .map((seat, index) => (seat ? index : -1))
    .filter((seat) => seat >= 0);
}

function buildSnapshot(
  table: InstanceType<typeof Table>,
  version: number,
  handNumber: number,
  finish?: HandFinish,
  transition: SnapshotTransition = "action",
): GameSnapshot {
  if (!table.isHandInProgress()) {
    return {
      version,
      handNumber,
      inProgress: false,
      betting: false,
      street: finish?.street ?? "river",
      board: finish?.board ?? [],
      holeCards: finish?.holeCards ?? [],
      seats: table.seats(),
      activeSeats: finish?.eligibleSeats ?? [],
      pot: finish?.finalPot ?? 0,
      actor: null,
      button: (handNumber - 1) % TABLE_CONFIG.seats,
      legalActions: [],
      finish,
      transition,
    };
  }

  const betting = table.isBettingRoundInProgress();
  const legal = betting ? table.legalActions() : { actions: [] };
  return {
    version,
    handNumber,
    inProgress: true,
    betting,
    street: table.roundOfBetting(),
    board: asPokerCards(table.communityCards()),
    holeCards: table.holeCards().map((cards) =>
      cards ? asPokerCards(cards) : null,
    ),
    seats: table.seats(),
    activeSeats: currentActiveSeats(table),
    pot: currentPot(table),
    actor: betting ? table.playerToAct() : null,
    button: table.button(),
    legalActions: legal.actions as LegalAction[],
    chipRange: legal.chipRange
      ? { min: legal.chipRange.min, max: legal.chipRange.max }
      : undefined,
    transition,
  };
}

function describeFinish(
  winners: number[],
  eligibleSeats: number[],
  heroDelta: number,
): string {
  const resolvedWinners = winners.length ? winners : eligibleSeats.slice(0, 1);
  if (!resolvedWinners.length) return "Hand complete";
  const names = resolvedWinners.map(playerName).join(" and ");
  if (resolvedWinners.length > 1) return `${names} split the pot`;
  if (resolvedWinners[0] === HERO_SEAT) {
    return `You win ${money(Math.max(0, heroDelta))}`;
  }
  return `${names} wins the pot`;
}

function Card({
  card,
  hidden = false,
  small = false,
  motion,
  delayMs = 0,
  winning = false,
  winDelayMs = 0,
}: {
  card?: PokerCard;
  hidden?: boolean;
  small?: boolean;
  motion?: "deal" | "board";
  delayMs?: number;
  winning?: boolean;
  winDelayMs?: number;
}) {
  if (hidden) {
    return (
      <div
        className={`playing-card card-back ${small ? "small" : ""}`}
        aria-label="Hidden card"
      >
        <span />
      </div>
    );
  }
  if (!card) {
    return (
      <div
        className={`playing-card card-placeholder ${small ? "small" : ""}`}
        aria-hidden="true"
      />
    );
  }

  const red = card.suit === "hearts" || card.suit === "diamonds";
  const displayRank = rankLabel(card.rank);
  const winningClass = winning ? " winning-card" : "";
  const winningStyle = winning
    ? ({
        "--win-delay": `${winDelayMs}ms`,
      } as CSSProperties)
    : undefined;
  const front = (
    <div
      className={`playing-card card-front ${red ? "red-card" : ""} ${small ? "small" : ""}${!motion ? winningClass : ""}`}
      style={!motion ? winningStyle : undefined}
      aria-label={`${displayRank} of ${card.suit}${winning ? ", part of the winning hand" : ""}`}
      data-card={`${card.rank}${card.suit[0]}`}
      data-winning-card={winning ? "true" : undefined}
    >
      <span className="card-rank">{displayRank}</span>
      <span className="card-suit">{SUIT_SYMBOLS[card.suit]}</span>
    </div>
  );

  if (!motion) return front;

  return (
    <div
      className={`card-motion card-motion-${motion} ${small ? "small" : ""}${winningClass}`}
      style={
        {
          "--card-delay": `${delayMs}ms`,
          "--win-delay": `${winDelayMs}ms`,
        } as CSSProperties
      }
    >
      <div className="card-flipper">
        <div
          className={`playing-card card-back ${small ? "small" : ""}`}
          aria-hidden="true"
        >
          <span />
        </div>
        {front}
      </div>
    </div>
  );
}

function OpponentSeat({
  seat,
  profile,
  snapshot,
  lastAction,
  winningCardKeys,
}: {
  seat: number;
  profile: BotProfile;
  snapshot: GameSnapshot;
  lastAction?: string;
  winningCardKeys: Set<string>;
}) {
  const seatState = snapshot.seats[seat];
  const active = snapshot.activeSeats.includes(seat);
  const acting = snapshot.actor === seat;
  const reveal =
    !snapshot.inProgress &&
    snapshot.finish?.eligibleSeats.includes(seat) &&
    snapshot.holeCards[seat]?.length === 2;
  const cards = snapshot.holeCards[seat] ?? [];
  const statusText = acting
    ? "Thinking..."
    : lastAction ?? (!active ? "Folded" : "In hand");

  return (
    <div
      className={`opponent-seat seat-${seat} ${acting ? "acting" : ""} ${!active && snapshot.inProgress ? "folded" : ""}`}
      data-testid={`seat-${seat}`}
    >
      <div className="opponent-cards" aria-label={`${profile.name}'s cards`}>
        {reveal ? (
          cards.map((card, index) => (
            <Card
              key={`${card.rank}-${card.suit}-${index}`}
              card={card}
              small
              winning={winningCardKeys.has(cardCode(card))}
              winDelayMs={index * 90}
            />
          ))
        ) : active && snapshot.inProgress ? (
          <>
            <Card hidden small />
            <Card hidden small />
          </>
        ) : null}
      </div>
      <div className="seat-box">
        <div className="seat-avatar">{profile.shortName}</div>
        <div className="seat-copy">
          <div className="seat-name-row">
            <strong>{profile.name}</strong>
            <span>{profile.style}</span>
          </div>
          <div className="seat-stack">
            Stack {money(seatState?.stack ?? 0)}
            {seatState?.betSize ? (
              <span className="seat-bet">Bet {money(seatState.betSize)}</span>
            ) : null}
          </div>
        </div>
        {snapshot.button === seat ? <span className="dealer-chip">D</span> : null}
      </div>
      <div className="seat-status">
        <span
          className="seat-status-value"
          key={`${snapshot.handNumber}-${statusText}`}
        >
          {statusText}
        </span>
      </div>
    </div>
  );
}

function OutcomeBar({ analysis }: { analysis: EquityAnalysis }) {
  return (
    <div>
      <div className="outcome-bar" aria-label="Estimated outcome probabilities">
        <span
          className="outcome-win"
          style={{ width: `${analysis.win * 100}%` }}
        />
        <span
          className="outcome-tie"
          style={{ width: `${analysis.tie * 100}%` }}
        />
        <span
          className="outcome-loss"
          style={{ width: `${analysis.loss * 100}%` }}
        />
      </div>
      <div className="outcome-legend">
        <span>
          <i className="win-dot" /> Win {percent(analysis.win)}
        </span>
        <span>
          <i className="tie-dot" /> Tie {percent(analysis.tie)}
        </span>
        <span>
          <i className="loss-dot" /> Lose {percent(analysis.loss)}
        </span>
      </div>
    </div>
  );
}

function FinalHandDistribution({
  analysis,
}: {
  analysis: EquityAnalysis;
}) {
  return (
    <div className="final-hand-list">
      {analysis.finalHands.slice(0, 5).map((hand) => (
        <div className="final-hand-row" key={hand.name}>
          <span>{hand.name}</span>
          <div aria-hidden="true">
            <i style={{ width: `${hand.probability * 100}%` }} />
          </div>
          <strong>{percent(hand.probability)}</strong>
        </div>
      ))}
    </div>
  );
}

type CoachHelpTopic = "strength" | "situation";

function CoachInfoButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      className="coach-info-button"
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <Info size={14} aria-hidden="true" />
    </button>
  );
}

function CoachHelpModal({
  topic,
  samples,
  onClose,
}: {
  topic: CoachHelpTopic;
  samples: number;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = `coach-help-${topic}-title`;
  const descriptionId = `coach-help-${topic}-description`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    dialog.addEventListener("cancel", handleCancel);
    if (!dialog.open) dialog.showModal();

    return () => {
      dialog.removeEventListener("cancel", handleCancel);
      if (dialog.open) dialog.close();
    };
  }, [onClose]);

  const strengthHelp = topic === "strength";

  return (
    <dialog
      className="coach-help-dialog"
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <header className="coach-help-header">
        <div>
          <span className="eyebrow">Coach guide</span>
          <h2 id={titleId}>
            {strengthHelp
              ? "How your hand is evaluated"
              : "How to read the whole spot"}
          </h2>
        </div>
        <button
          className="coach-help-close"
          type="button"
          onClick={onClose}
          aria-label="Close explanation"
          title="Close"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      {strengthHelp ? (
        <div className="coach-help-body" id={descriptionId}>
          <section className="coach-help-answer">
            <h3>Short answer</h3>
            <p>
              No single percentage fully describes a poker hand. The coach
              separates your exact made hand, your probability of being best
              now, your chance of winning after the remaining cards, and
              whether the price of continuing is profitable.
            </p>
          </section>

          <section>
            <h3>Exact made hand</h3>
            <p>
              On the flop, turn, and river, the evaluator selects the strongest
              legal five-card poker hand from your two cards and the visible
              board. This produces labels such as Pair, Two Pair, Straight, or
              Flush. It is an exact classification, but the category alone
              does not say whether an opponent is ahead or whether you can
              improve.
            </p>
          </section>

          <section>
            <h3>Current equity</h3>
            <p>
              The trainer deals legal unknown hole cards to every active
              opponent, compares all hands using only the board visible now,
              and records whether you are ahead, tied, or behind. Current
              equity is your average share of the pot if the hand ended on
              this street. No future cards are included.
            </p>
          </section>

          <section>
            <h3>Showdown equity</h3>
            <p>
              For each sample, the trainer also deals every missing community
              card through the river and evaluates the final showdown.
              Showdown equity is your average pot share across those runouts:
              a win receives the full share and a tie receives the appropriate
              fraction. Win, tie, and loss are shown separately.
            </p>
          </section>

          <section>
            <h3>Comeback chance and overtake risk</h3>
            <p>
              Each sample has both a current result and a final result. Comeback
              chance measures how often a hand that is behind now reaches a
              winning or tying result by the river. Overtake risk measures how
              often a hand that is ahead now loses or ties after future cards.
              These are the classic positive and negative hand-potential
              calculations.
            </p>
          </section>

          <section>
            <h3>Preflop</h3>
            <p>
              Before the flop there is no five-card made hand or current board
              to evaluate. Raw field equity deals random cards to every active
              seat and runs the full board. That number describes the cards,
              but it is not enough to choose an action because players who
              have not acted will often fold and a raiser does not hold two
              random cards.
            </p>
            <p>
              When you face a preflop raise, Decision math instead estimates
              range equity against the aggressor&apos;s plausible opening,
              3-betting, or 4-betting range. The range changes with position,
              prior raises, and the aggressor&apos;s observed tightness. This is
              the equity used for pot-odds comparison and call EV.
            </p>
          </section>

          <section>
            <h3>Final hand distribution</h3>
            <p>
              This distribution shows the poker category your own best
              five-card hand reaches by the river. It includes losing runouts,
              so making a Pair or Straight is not the same as winning. The
              current-street opponent examples below it show possible holdings
              that are ahead now, not cards the bots actually hold.
            </p>
          </section>

          <section>
            <h3>Range assumption and precision</h3>
            <p>
              The calculation runs {samples.toLocaleString()} Monte Carlo
              deals from all legal unseen cards. It treats each legal opponent
              holding as equally likely and never reads a bot&apos;s hidden
              cards. This is the neutral baseline shown as Raw field equity
              and throughout the full hand analysis.
            </p>
            <p>
              Preflop recommendations add an action-weighted range model for
              the aggressor. It still cannot know the hidden cards and does not
              solve every future action from players behind. The displayed
              margin is an approximate 95% sampling bound. Neither model fully
              captures future bets, folds, implied odds, or reverse implied
              odds, so the EV remains a teaching estimate rather than a solved
              game tree.
            </p>
          </section>
        </div>
      ) : (
        <div className="coach-help-body" id={descriptionId}>
          <section className="coach-help-answer">
            <h3>What this section is for</h3>
            <p>
              These fields describe the decision around your cards. They are
              not additional hand probabilities. Poker decisions depend on
              price, position, remaining players, and how much money can still
              be wagered, so the same cards can justify different actions in
              different spots.
            </p>
          </section>

          <section>
            <h3>Position</h3>
            <p>
              Position tells you where you act relative to the dealer button.
              BTN is the button, CO is the cutoff immediately before it, HJ is
              the hijack before the cutoff, UTG is first to act preflop, and SB
              and BB are the small and big blinds. Acting later is generally
              valuable because you see more opponents act before committing
              chips. Postflop, the player nearest the button usually acts
              later.
            </p>
          </section>

          <section>
            <h3>Players in hand</h3>
            <p>
              This is everyone who has not folded, including you. More
              opponents usually reduce your equity and increase the chance
              that somebody has connected strongly with the board. Bluffing
              also becomes harder because every remaining player must fold.
            </p>
          </section>

          <section>
            <h3>To call</h3>
            <p>
              This is the additional amount you must put in now to match the
              highest current bet. It already subtracts chips you have placed
              on this betting street. Compare this price with the pot and your
              showdown equity; that comparison is what produces pot odds and
              the simplified call EV estimate.
            </p>
          </section>

          <section>
            <h3>Effective stack</h3>
            <p>
              You can only win as many chips from an opponent as both of you
              can put into the hand. The displayed effective stack is the
              smaller of your remaining stack and the deepest active
              opponent&apos;s remaining stack. It represents the most you can
              still contest against any one remaining opponent, not the total
              chips held by the table.
            </p>
          </section>

          <section>
            <h3>Stack-to-pot ratio</h3>
            <p>
              Stack-to-pot ratio, or SPR, is the effective stack divided by the
              current pot. If the pot is $100 and the effective stack is $800,
              the SPR is 8. If only $100 remains, the SPR is 1. SPR therefore
              measures how much money can still be wagered relative to what is
              already worth winning.
            </p>
            <p>
              <strong>At high SPR,</strong> the remaining stack is much larger
              than the pot. A pair may be best now, but calling large bets on
              several streets can eventually risk many times the original pot.
              This makes one-pair hands vulnerable to winning a small pot when
              ahead but losing a large pot against Two Pair, a Set, or better.
              Very strong made hands and draws to the strongest possible hands
              can benefit because there is more money available to win when
              they connect.
            </p>
            <p>
              <strong>At low SPR,</strong> the pot is already large compared
              with the chips left behind. With a $100 pot and a $100 effective
              stack, one pot-sized bet can put the entire effective stack at
              risk. Strong one-pair hands such as top pair with a good kicker
              or an overpair become more capable of continuing because there
              are fewer future chips left to lose and the existing pot is
              already valuable.
            </p>
            <p>
              SPR changes as bets enter the pot and should not be read as an
              automatic instruction to go all-in or fold. Use it together with
              the board, opponent range, player count, position, and equity. In
              a multiway pot, your effective stack and SPR can also differ
              against each opponent.
            </p>
          </section>

          <section>
            <h3>Street</h3>
            <p>
              Preflop is before community cards. The flop reveals three cards,
              the turn adds a fourth, and the river adds the fifth and final
              card. Equity estimates become less uncertain as the board fills
              because fewer unknown cards remain.
            </p>
          </section>

          <section>
            <h3>A practical reading order</h3>
            <p>
              Start with the action price: can you check, or must you call?
              Then note how many players remain and whether you will act early
              or late. Preflop, compare the range equity in Decision math with
              pot odds; postflop, compare the current showdown estimate with
              the price. Then check which stronger hands are plausible and use
              effective stack and SPR to judge how costly future streets could
              become.
            </p>
          </section>
        </div>
      )}
    </dialog>
  );
}

function CallEvBreakdown({
  recommendation,
  context,
}: {
  recommendation: Recommendation;
  context: DecisionContext;
}) {
  const equity = recommendation.decisionEquity;
  const rangeAdjusted = recommendation.equityBasis !== "active-field";
  const callMath = calculateCallEv(
    context.pot,
    context.toCall,
    equity,
  );

  return (
    <section className="coach-section call-ev-section">
      <div className="call-ev-heading">
        <span className="call-ev-icon" aria-hidden="true">
          <Calculator size={16} />
        </span>
        <div>
          <span className="eyebrow">Learn the calculation</span>
          <h3>Call EV math</h3>
        </div>
      </div>

      {callMath ? (
        <>
          <p className="call-ev-intro">
            This estimates the profit or loss from <strong>calling now</strong>{" "}
            and then reaching showdown with no more betting. Work from the pot
            and call price first, then bring in your equity.
          </p>

          <div className="call-ev-inputs" aria-label="Call EV inputs">
            <div>
              <span>Pot now</span>
              <strong>{preciseMoney(callMath.potBeforeCall)}</strong>
            </div>
            <div>
              <span>Call costs</span>
              <strong>{preciseMoney(callMath.callCost)}</strong>
            </div>
            <div>
              <span>{rangeAdjusted ? "Range equity" : "Your equity"}</span>
              <strong>{precisePercent(equity)}</strong>
            </div>
          </div>

          <ol className="call-ev-steps">
            <li>
              <span className="call-ev-step-number">1</span>
              <div>
                <strong>Find the final pot</strong>
                <p>
                  Add your call to the chips already in the middle. This is
                  the amount your equity can return to you.
                </p>
                <code>
                  {preciseMoney(callMath.potBeforeCall)} +{" "}
                  {preciseMoney(callMath.callCost)} ={" "}
                  <b>{preciseMoney(callMath.finalPot)}</b>
                </code>
              </div>
            </li>
            <li>
              <span className="call-ev-step-number">2</span>
              <div>
                <strong>Find the break-even equity</strong>
                <p>
                  Divide the call price by the final pot. You need at least
                  this much equity for the call to break even.
                </p>
                <code>
                  {preciseMoney(callMath.callCost)} ÷{" "}
                  {preciseMoney(callMath.finalPot)} ={" "}
                  <b>{precisePercent(callMath.requiredEquity)}</b>
                </code>
              </div>
            </li>
            <li>
              <span className="call-ev-step-number">3</span>
              <div>
                <strong>Estimate your average return</strong>
                <p>
                  Multiply the final pot by your simulated showdown equity.
                  Equity includes your share of tied pots.
                </p>
                <code>
                  {precisePercent(equity)} ×{" "}
                  {preciseMoney(callMath.finalPot)} ≈{" "}
                  <b>{preciseMoney(callMath.expectedReturn)}</b>
                </code>
              </div>
            </li>
            <li>
              <span className="call-ev-step-number">4</span>
              <div>
                <strong>Subtract the money you invest</strong>
                <p>
                  The return includes chips from your call, so subtract that
                  new investment to get profit or loss.
                </p>
                <code>
                  {preciseMoney(callMath.expectedReturn)} -{" "}
                  {preciseMoney(callMath.callCost)} ≈{" "}
                  <b>{signedPreciseMoney(callMath.callEv)}</b>
                </code>
              </div>
            </li>
          </ol>

          <div
            className={`call-ev-result ${callMath.callEv >= 0 ? "positive" : "negative"}`}
          >
            <span>
              {callMath.callEv >= 0 ? "Profitable call" : "Unprofitable call"}
            </span>
            <strong>{signedPreciseMoney(callMath.callEv)} per call</strong>
            <p>
              Your equity is{" "}
              {precisePercent(
                Math.abs(equity - callMath.requiredEquity),
              )}{" "}
              {equity >= callMath.requiredEquity ? "above" : "below"}{" "}
              the break-even point. Over many identical spots, this model
              estimates an average {callMath.callEv >= 0 ? "gain" : "loss"} of{" "}
              {preciseMoney(Math.abs(callMath.callEv))} each time you call.
            </p>
          </div>
        </>
      ) : (
        <div className="call-ev-empty">
          <strong>No call is facing you</strong>
          <p>
            Checking costs nothing, so there is no call EV to calculate in
            this spot. When an opponent bets, this section will fill in every
            step with the live values.
          </p>
          <code>
            Call EV = (equity × [pot + call]) - call
          </code>
        </div>
      )}

      <p className="call-ev-limit">
        <strong>What this does not include:</strong> future bets, future folds,
        implied odds, reverse implied odds, or every possible action from
        players behind. {rangeAdjusted ? "The preflop equity is adjusted for the aggressor's modeled range and position. " : ""}
        It compares a call with folding under a simplified check-down model; a
        raise may still be the better action.
      </p>
    </section>
  );
}

function PotOddsBreakdown({
  recommendation,
  context,
}: {
  recommendation: Recommendation;
  context: DecisionContext;
}) {
  const callMath = calculateCallEv(
    context.pot,
    context.toCall,
    recommendation.decisionEquity,
  );
  const equityEdge = callMath
    ? recommendation.decisionEquity - callMath.requiredEquity
    : 0;

  return (
    <section className="coach-section pot-odds-section">
      <div className="call-ev-heading">
        <span className="call-ev-icon pot-odds-icon" aria-hidden="true">
          <Percent size={16} />
        </span>
        <div>
          <span className="eyebrow">Price of continuing</span>
          <h3>Pot odds math</h3>
        </div>
      </div>

      {callMath ? (
        <>
          <p className="call-ev-intro">
            Pot odds answer one question: <strong>what percentage of the final
            pot are you paying to call?</strong> That percentage is the minimum
            equity a break-even call needs in this simplified model.
          </p>

          <div className="call-ev-inputs" aria-label="Pot odds inputs">
            <div>
              <span>Pot now</span>
              <strong>{preciseMoney(callMath.potBeforeCall)}</strong>
            </div>
            <div>
              <span>Call costs</span>
              <strong>{preciseMoney(callMath.callCost)}</strong>
            </div>
            <div>
              <span>Final pot</span>
              <strong>{preciseMoney(callMath.finalPot)}</strong>
            </div>
          </div>

          <ol className="call-ev-steps pot-odds-steps">
            <li>
              <span className="call-ev-step-number">1</span>
              <div>
                <strong>Find the pot after your call</strong>
                <p>
                  The current pot already includes the opponent&apos;s wager.
                  Add only the extra chips you must call.
                </p>
                <code>
                  {preciseMoney(callMath.potBeforeCall)} +{" "}
                  {preciseMoney(callMath.callCost)} ={" "}
                  <b>{preciseMoney(callMath.finalPot)}</b>
                </code>
              </div>
            </li>
            <li>
              <span className="call-ev-step-number">2</span>
              <div>
                <strong>Divide your call by the final pot</strong>
                <p>
                  This converts the price into the equity your call must have
                  to break even before future betting is considered.
                </p>
                <code>
                  {preciseMoney(callMath.callCost)} ÷{" "}
                  {preciseMoney(callMath.finalPot)} ={" "}
                  <b>{precisePercent(callMath.requiredEquity)}</b>
                </code>
              </div>
            </li>
          </ol>

          <div
            className={`pot-odds-result ${equityEdge >= 0 ? "positive" : "negative"}`}
          >
            <span>Required equity</span>
            <strong>{precisePercent(callMath.requiredEquity)}</strong>
            <p>
              Your {recommendation.equityBasis === "active-field" ? "estimated" : "range-adjusted"}{" "}
              equity is <b>{precisePercent(recommendation.decisionEquity)}</b>,{" "}
              which is <b>{precisePercent(Math.abs(equityEdge))}</b>{" "}
              {equityEdge >= 0 ? "above" : "below"} the price.
            </p>
          </div>
        </>
      ) : (
        <div className="call-ev-empty pot-odds-empty">
          <strong>Checking is free</strong>
          <p>
            No call is facing you, so the call price and required equity are
            both zero. Pot odds become meaningful when another player&apos;s bet
            requires you to add chips.
          </p>
          <code>Pot odds = call ÷ (pot + call)</code>
        </div>
      )}
    </section>
  );
}

function CoachPanel({
  snapshot,
  analysis,
  recommendation,
  context,
}: {
  snapshot: GameSnapshot;
  analysis: EquityAnalysis;
  recommendation: Recommendation;
  context: DecisionContext;
}) {
  const [helpTopic, setHelpTopic] = useState<CoachHelpTopic | null>(null);
  const closeHelp = useCallback(() => setHelpTopic(null), []);
  const heroStack = snapshot.seats[HERO_SEAT]?.stack ?? 0;
  const opponentStacks = snapshot.activeSeats
    .filter((seat) => seat !== HERO_SEAT)
    .map((seat) => snapshot.seats[seat]?.stack ?? 0);
  const effectiveStack = Math.min(
    heroStack,
    opponentStacks.length ? Math.max(...opponentStacks) : heroStack,
  );
  const spr = snapshot.pot > 0 ? effectiveStack / snapshot.pot : 0;

  return (
    <div className="coach-content">
      <section className="coach-section hand-summary">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Current hand</span>
            <h2>{analysis.handName}</h2>
          </div>
          <div className="equity-readout">
            <span>Raw field equity</span>
            <strong className="equity-number">
              {percent(analysis.equity)}
            </strong>
          </div>
        </div>
        <p>{analysis.handDescription}</p>
        <OutcomeBar analysis={analysis} />
      </section>

      <section className="coach-section recommendation-block">
        <div className="recommendation-topline">
          <span>
            <Sparkles size={15} />
            Coach
          </span>
          <span className={`confidence ${recommendation.confidence}`}>
            {recommendation.provisional
              ? "projected spot"
              : `${recommendation.confidence} spot`}
          </span>
        </div>
        <div className="recommendation-action">
          {recommendation.provisional ? "Projected " : ""}
          {recommendation.action}
          {recommendation.amount
            ? ` to ${money(recommendation.amount)}`
            : ""}
        </div>
        <p>{recommendation.reason}</p>
      </section>

      <section className="coach-section decision-math-summary">
        <div className="decision-math-heading">
          <span className="eyebrow">Three numbers to compare</span>
          <h3>Decision math</h3>
        </div>

        <div className="decision-math-grid">
          <div>
            <span>Pot odds</span>
            <strong>
              {context.toCall > 0 ? percent(recommendation.potOdds) : "0%"}
            </strong>
            <small>
              {context.toCall > 0
                ? "Equity needed to call"
                : "No call required"}
            </small>
          </div>
          <div>
            <span>
              {recommendation.equityBasis === "active-field"
                ? "Equity"
                : "Range equity"}
            </span>
            <strong>{percent(recommendation.decisionEquity)}</strong>
            <small>
              {recommendation.equityBasis === "active-field"
                ? "Your estimated pot share"
                : "Against the aggressor's range"}
            </small>
          </div>
          <div>
            <span>{context.toCall > 0 ? "Call EV" : "Check-down EV"}</span>
            <strong
              className={
                recommendation.callEv !== null && recommendation.callEv < 0
                  ? "negative"
                  : "positive"
              }
            >
              {recommendation.callEv !== null
                ? signedPreciseMoney(recommendation.callEv)
                : preciseMoney(recommendation.checkDownValue)}
            </strong>
            <small>
              {context.toCall > 0
                ? "Average profit per call"
                : "Pot share if checked down"}
            </small>
          </div>
        </div>

        <p className="decision-math-readout">
          {context.toCall > 0 ? (
            <>
              Your{" "}
              <strong>{percent(recommendation.decisionEquity)} equity</strong>{" "}
              is{" "}
              <strong>
                {percent(
                  Math.abs(
                    recommendation.decisionEquity - recommendation.potOdds,
                  ),
                )}
              </strong>{" "}
              {recommendation.decisionEquity >= recommendation.potOdds
                ? "above"
                : "below"}{" "}
              the{" "}
              <strong>
                {percent(recommendation.potOdds)} pot-odds threshold
              </strong>
              {", making this simplified call "}
              <strong
                className={
                  (recommendation.callEv ?? 0) >= 0 ? "positive" : "negative"
                }
              >
                {(recommendation.callEv ?? 0) >= 0 ? "+EV" : "-EV"}
              </strong>
              .
            </>
          ) : (
            <>
              Checking costs nothing, so your pot odds are <strong>0%</strong>.
              The EV shown is your estimated share of the current pot if the
              hand checks down from here.
            </>
          )}
        </p>
      </section>

      <PotOddsBreakdown recommendation={recommendation} context={context} />

      <CallEvBreakdown recommendation={recommendation} context={context} />

      <section className="coach-section strength-section">
        <div className="section-heading compact">
          <div>
            <div className="coach-heading-label">
              <span className="eyebrow">Full hand analysis</span>
              <CoachInfoButton
                label="Explain how your hand is evaluated"
                onClick={() => setHelpTopic("strength")}
              />
            </div>
            <h3>Now vs. by the river</h3>
          </div>
          <span className="analysis-sample">
            {analysis.samples.toLocaleString()} deals
          </span>
        </div>

        <div className="strength-stage-grid">
          <div>
            <span>Current equity</span>
            <strong>
              {analysis.currentStrengthAvailable
                ? percent(analysis.currentEquity)
                : "Preflop"}
            </strong>
            <small>
              {analysis.currentStrengthAvailable
                ? `${percent(analysis.aheadNow)} ahead · ${percent(analysis.tieNow)} tied · ${percent(analysis.behindNow)} behind`
                : "No five-card made hand yet"}
            </small>
          </div>
          <div>
            <span>Showdown equity</span>
            <strong>{percent(analysis.equity)}</strong>
            <small>
              {percent(analysis.win)} win · {percent(analysis.tie)} tie ·{" "}
              {percent(analysis.loss)} lose
            </small>
          </div>
        </div>

        {analysis.currentStrengthAvailable ? (
          <div className="potential-grid">
            <div>
              <span>Comeback chance</span>
              <strong>
                {analysis.behindNow + analysis.tieNow > 0
                  ? percent(analysis.positivePotential)
                  : "N/A"}
              </strong>
            </div>
            <div>
              <span>Overtake risk</span>
              <strong>
                {analysis.aheadNow + analysis.tieNow > 0
                  ? percent(analysis.negativePotential)
                  : "N/A"}
              </strong>
            </div>
            <div>
              <span>Hand improves</span>
              <strong>{percent(analysis.improveByRiver)}</strong>
            </div>
            <div>
              <span>Next-card improvements</span>
              <strong>
                {snapshot.street === "river"
                  ? "None"
                  : analysis.improvingCards || "None"}
              </strong>
            </div>
          </div>
        ) : (
          <p className="preflop-analysis-note">
            Current equity and hand potential begin on the flop. Preflop
            showdown equity comes from complete board runouts.
          </p>
        )}

        <div className="final-hand-distribution">
          <div className="subsection-heading">
            <div>
              <span className="eyebrow">Your river result</span>
              <h4>Final hand categories</h4>
            </div>
            <span>Wins and losses</span>
          </div>
          <FinalHandDistribution analysis={analysis} />
        </div>

        {analysis.currentStrengthAvailable ? (
          <div className="current-threats">
            <div className="subsection-heading">
              <div>
                <span className="eyebrow">Current street only</span>
                <h4>Possible hands ahead now</h4>
              </div>
              <span className="danger-number">
                {percent(analysis.superiorNow)}
              </span>
            </div>
            {analysis.superiorHands.length ? (
              <div className="superior-list">
                {analysis.superiorHands.map((hand) => (
                  <div className="superior-row" key={hand.name}>
                    <div>
                      <strong>{hand.name}</strong>
                      <div className="superior-examples">
                        {hand.examples.map((cards, exampleIndex) => (
                          <div
                            className="mini-hand"
                            key={`${cards
                              .map((card) => `${card.rank}-${card.suit}`)
                              .join("-")}-${exampleIndex}`}
                            role="group"
                            aria-label={cards
                              .map(
                                (card) =>
                                  `${card.rank === "T" ? "10" : card.rank} of ${card.suit}`,
                              )
                              .join(" and ")}
                          >
                            {cards.map((card, cardIndex) => (
                              <div
                                className={`mini-card ${
                                  card.suit === "hearts" ||
                                  card.suit === "diamonds"
                                    ? "red-card"
                                    : ""
                                }`}
                                key={`${card.rank}-${card.suit}-${cardIndex}`}
                                aria-hidden="true"
                              >
                                <span>
                                  {card.rank === "T" ? "10" : card.rank}
                                </span>
                                <b>{SUIT_SYMBOLS[card.suit]}</b>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                    <b className="superior-probability">
                      {percent(hand.probability)}
                    </b>
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty-note">
                No stronger current category appeared in the sample.
              </p>
            )}
          </div>
        ) : null}
      </section>

      <section className="coach-section situation-section">
        <div className="coach-heading-label">
          <span className="eyebrow">Read the whole spot</span>
          <CoachInfoButton
            label="Explain how to read the whole spot"
            onClick={() => setHelpTopic("situation")}
          />
        </div>
        <div className="situation-list">
          <div>
            <span>Position</span>
            <strong>{context.position}</strong>
          </div>
          <div>
            <span>Players in hand</span>
            <strong>
              {snapshot.inProgress
                ? context.activeOpponents + 1
                : snapshot.activeSeats.length}
            </strong>
          </div>
          <div>
            <span>To call</span>
            <strong>{money(context.toCall)}</strong>
          </div>
          <div>
            <span>Effective stack</span>
            <strong>{money(effectiveStack)}</strong>
          </div>
          <div>
            <span>Stack-to-pot ratio</span>
            <strong>{spr.toFixed(1)}</strong>
          </div>
          <div>
            <span>Street</span>
            <strong>{snapshot.street}</strong>
          </div>
        </div>
      </section>

      <p className="method-note">
        Random legal ranges · {analysis.samples.toLocaleString()} Monte Carlo
        runouts · approximately {percentagePoints(analysis.marginOfError)} at
        95% confidence. Hidden bot cards are never read.
      </p>

      {helpTopic ? (
        <CoachHelpModal
          topic={helpTopic}
          samples={analysis.samples}
          onClose={closeHelp}
        />
      ) : null}
    </div>
  );
}

function HistoryStorage({
  historySessionId,
  historyStatus,
  savedFrames,
}: {
  historySessionId: string;
  historyStatus: HistoryStatus;
  savedFrames: number;
}) {
  const [storedSessions, setStoredSessions] = useState<
    StoredHistorySession[]
  >([]);

  useEffect(() => {
    if (historyStatus === "saving") return;
    const controller = new AbortController();
    void fetch("/api/game-history", {
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to list game history");
        return (await response.json()) as {
          sessions?: StoredHistorySession[];
        };
      })
      .then((payload) => setStoredSessions(payload.sessions ?? []))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
      });
    return () => controller.abort();
  }, [historyStatus, savedFrames]);

  const earlierSessions = storedSessions
    .filter((session) => session.sessionId !== historySessionId)
    .slice(0, 5);

  return (
    <section className="history-storage">
      <div className="section-heading compact">
        <div>
          <span className="eyebrow">File storage</span>
          <h3>Game history</h3>
        </div>
        <span className={`history-status ${historyStatus}`}>
          {historyStatus === "saving"
            ? "Saving"
            : historyStatus === "saved"
              ? "Saved"
              : "Save failed"}
        </span>
      </div>
      <p>
        {savedFrames
          ? `${savedFrames} decision ${savedFrames === 1 ? "frame" : "frames"} stored`
          : "Preparing session file"}
      </p>
      <a
        className="history-download"
        href={`/api/game-history?sessionId=${encodeURIComponent(historySessionId)}&download=1`}
        download
      >
        <Download size={15} />
        Download current session
      </a>
      {earlierSessions.length ? (
        <div className="stored-session-list">
          <span className="eyebrow">Earlier sessions</span>
          {earlierSessions.map((session) => (
            <a
              href={`/api/game-history?sessionId=${encodeURIComponent(session.sessionId)}&download=1`}
              download
              key={session.sessionId}
            >
              <span>
                {new Date(session.updatedAt).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </span>
              <b>
                {session.latestSequence}{" "}
                {session.latestSequence === 1 ? "frame" : "frames"}
              </b>
              <Download size={14} />
            </a>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function StatsPanel({
  stats,
  onReset,
  historySessionId,
  historyStatus,
  savedFrames,
}: {
  stats: SessionStats;
  onReset: () => void;
  historySessionId: string;
  historyStatus: HistoryStatus;
  savedFrames: number;
}) {
  const average =
    stats.decisions > 0 ? Math.round(stats.scoreTotal / stats.decisions) : 0;
  const optimalRate =
    stats.decisions > 0 ? stats.optimal / stats.decisions : 0;

  return (
    <div className="stats-content">
      <section className="stats-hero">
        <span className="eyebrow">Decision quality</span>
        <div className="stats-score-row">
          <strong>{average || "—"}</strong>
          <span>/ 100</span>
        </div>
        <div className="quality-track">
          <span style={{ width: `${average}%` }} />
        </div>
        <p>
          {stats.decisions
            ? `${stats.optimal} of ${stats.decisions} decisions matched the model closely.`
            : "Play a hand to begin measuring your decisions."}
        </p>
      </section>

      <section className="stats-grid">
        <div>
          <span>Hands</span>
          <strong>{stats.hands}</strong>
        </div>
        <div>
          <span>Optimal rate</span>
          <strong>{percent(optimalRate)}</strong>
        </div>
        <div>
          <span>Session net</span>
          <strong className={stats.net < 0 ? "negative" : "positive"}>
            {stats.net >= 0 ? "+" : ""}
            {money(stats.net)}
          </strong>
        </div>
        <div>
          <span>Estimated EV missed</span>
          <strong>{money(stats.estimatedRegret)}</strong>
        </div>
      </section>

      <section className="street-breakdown">
        <div className="section-heading compact">
          <h3>By street</h3>
        </div>
        {(Object.keys(stats.byStreet) as Street[]).map((street) => {
          const row = stats.byStreet[street];
          const score = row.decisions
            ? Math.round(row.scoreTotal / row.decisions)
            : 0;
          return (
            <div className="street-row" key={street}>
              <span>{street}</span>
              <div className="mini-track">
                <i style={{ width: `${score}%` }} />
              </div>
              <strong>{score || "—"}</strong>
            </div>
          );
        })}
      </section>

      <section className="recent-decisions">
        <div className="section-heading compact">
          <h3>Recent decisions</h3>
        </div>
        {stats.recent.length ? (
          stats.recent.map((decision, index) => (
            <div
              className="decision-row"
              key={`${decision.id}-${index}`}
            >
              <div>
                <span>
                  Hand {decision.hand} · {decision.street}
                </span>
                <strong>
                  {decision.action}{" "}
                  <ChevronRight size={13} aria-hidden="true" /> coach:{" "}
                  {decision.recommended}
                </strong>
              </div>
              <b className={decision.score >= 90 ? "good-score" : ""}>
                {decision.score}
              </b>
            </div>
          ))
        ) : (
          <p className="empty-note">No decisions recorded yet.</p>
        )}
      </section>

      <HistoryStorage
        historySessionId={historySessionId}
        historyStatus={historyStatus}
        savedFrames={savedFrames}
      />

      <button className="reset-stats" type="button" onClick={onReset}>
        <RotateCcw size={15} />
        Reset training stats
      </button>
    </div>
  );
}

function commentaryTone(score: number): "good" | "mixed" | "poor" {
  if (score >= 78) return "good";
  if (score >= 58) return "mixed";
  return "poor";
}

const COMMENTARY_HIGHLIGHT_PATTERN =
  /(\$[\d,.]+|\d+(?:\.\d+)?%|\d+\/100|\b(?:showdown equity|current equity|pot odds|stack-to-pot ratio|effective stack|multiway|position|opening range|range pressure|polarized|polarization|value|bluffs?|draws?|VPIP|preflop raises|aggression)\b)/gi;
const COMMENTARY_METRIC_PATTERN =
  /^(?:\$[\d,.]+|\d+(?:\.\d+)?%|\d+\/100)$/i;
const COMMENTARY_TERM_PATTERN =
  /^(?:showdown equity|current equity|pot odds|stack-to-pot ratio|effective stack|multiway|position|opening range|range pressure|polarized|polarization|value|bluffs?|draws?|VPIP|preflop raises|aggression)$/i;

function EmphasizedCommentary({ text }: { text: string }) {
  return (
    <>
      {text.split(COMMENTARY_HIGHLIGHT_PATTERN).map((part, index) => {
        if (!part) return null;
        if (COMMENTARY_METRIC_PATTERN.test(part)) {
          return (
            <strong
              className="commentary-metric"
              key={`${part}-${index}`}
            >
              {part}
            </strong>
          );
        }
        if (COMMENTARY_TERM_PATTERN.test(part)) {
          return (
            <strong
              className="commentary-key-term"
              key={`${part}-${index}`}
            >
              {part}
            </strong>
          );
        }
        return <span key={`${part}-${index}`}>{part}</span>;
      })}
    </>
  );
}

function CommentaryParagraph({
  text,
  lead,
}: {
  text: string;
  lead: boolean;
}) {
  const firstSentenceEnd = lead ? text.indexOf(". ") : -1;
  if (firstSentenceEnd < 0) {
    return (
      <p>
        <EmphasizedCommentary text={text} />
      </p>
    );
  }

  const firstSentence = text.slice(0, firstSentenceEnd + 1);
  const remainder = text.slice(firstSentenceEnd + 2);
  return (
    <p>
      <strong className="commentary-lead">
        <EmphasizedCommentary text={firstSentence} />
      </strong>{" "}
      <EmphasizedCommentary text={remainder} />
    </p>
  );
}

function CommentatorPanel({
  entries,
  playerModels,
  onReset,
}: {
  entries: CommentaryEntry[];
  playerModels: PlayerModel[];
  onReset: () => void;
}) {
  const heroModel = playerModels.find((model) => model.seat === HERO_SEAT);
  const heroRead = heroModel ? readPlayer(heroModel) : null;
  const observedActions = playerModels.reduce(
    (total, model) => total + model.decisions,
    0,
  );

  return (
    <div className="commentator-content">
      <section className="commentator-masthead">
        <div className="commentator-title-row">
          <div className="commentator-mark" aria-hidden="true">
            <Gavel size={18} />
          </div>
          <div>
            <span className="eyebrow">Independent table analysis</span>
            <h2>The Judge</h2>
          </div>
          <button
            className="commentator-reset"
            type="button"
            onClick={onReset}
            aria-label="Reset commentator reads"
            title="Reset commentator reads"
          >
            <RotateCcw size={15} />
          </button>
        </div>
        <p>
          Every voluntary action is graded from the price, position, sizing,
          player history, and information legitimately available at the table.
        </p>
        <div className="commentator-summary">
          <div>
            <span>Rulings</span>
            <strong>{entries.length}</strong>
          </div>
          <div>
            <span>Actions learned</span>
            <strong>{observedActions}</strong>
          </div>
          <div>
            <span>Your live read</span>
            <strong>{heroRead?.archetype ?? "developing"}</strong>
          </div>
        </div>
      </section>

      {entries.length ? (
        <div
          className="commentary-feed"
          aria-live="polite"
          aria-relevant="additions text"
        >
          {entries.map((entry) => (
            <article
              className="commentary-entry"
              key={entry.id}
              data-testid="commentary-entry"
            >
              <header>
                <div>
                  <span>
                    Hand {entry.hand} · {entry.street} · {entry.playerName}
                  </span>
                  <strong>{entry.concept}</strong>
                </div>
                <b className={`commentary-verdict ${commentaryTone(entry.score)}`}>
                  {entry.verdict}
                </b>
              </header>
              <p className="commentary-action">
                <em>{entry.actionText}</em>
              </p>
              <div className="commentary-copy">
                {entry.paragraphs.map((paragraph, index) => (
                  <CommentaryParagraph
                    key={`${entry.id}-paragraph-${index}`}
                    text={paragraph}
                    lead={index === 0}
                  />
                ))}
              </div>
              <footer>
                <span>{entry.scoreLabel}</span>
                <strong>{entry.score}/100</strong>
                <i />
                <span>{entry.confidence} confidence</span>
              </footer>
            </article>
          ))}
        </div>
      ) : (
        <div className="commentator-empty">
          <Gavel size={22} />
          <h3>The table is under review</h3>
          <p>
            The first voluntary action will start the live call and establish
            the opening player reads.
          </p>
        </div>
      )}

      <p className="commentator-method">
        Your decisions use your known cards and the coach&apos;s Monte Carlo
        analysis. Opponent grades use only public actions, profile priors, and
        observed tendencies. The Judge never reads hidden bot cards; those
        grades are range-based assessments, not solver-certified verdicts.
      </p>
    </div>
  );
}

export default function PokerTrainer() {
  const tableRef = useRef<InstanceType<typeof Table> | null>(null);
  const engineStateRef = useRef<PokerEngineState | null>(null);
  const versionRef = useRef(0);
  const handNumberRef = useRef(0);
  const potFloorRef = useRef({ handNumber: 0, pot: 0 });
  const eventLogRef = useRef<string[]>([]);
  const historyWriteChainRef = useRef<Promise<void>>(Promise.resolve());
  const historySaveTokenRef = useRef(0);
  const initializationRef = useRef(false);
  const heroSubmissionVersionRef = useRef<number | null>(null);
  const betAmountRef = useRef(6);
  const commentarySequenceRef = useRef(0);
  const [gameId, setGameId] = useState<string | null>(null);
  const [gameLoadError, setGameLoadError] = useState<string | null>(null);
  const [historyStatus, setHistoryStatus] =
    useState<HistoryStatus>("saving");
  const [savedFrames, setSavedFrames] = useState(0);
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [handActions, setHandActions] = useState<EngineAction[]>([]);
  const [eventLog, setEventLog] = useState<string[]>([]);
  const [lastActions, setLastActions] = useState<Record<number, string>>({});
  const [botReview, setBotReview] = useState<BotDecisionReview | null>(null);
  const [betAmount, setBetAmount] = useState(6);
  const [betAmountInput, setBetAmountInput] = useState("6");
  const [commentary, setCommentary] = useState<CommentaryEntry[]>([]);
  const [playerModels, setPlayerModels] =
    useState<PlayerModel[]>(loadPlayerModels);
  const playerModelsRef = useRef(playerModels);
  const [hintsEnabled, setHintsEnabled] = useState(true);
  const [rightTab, setRightTab] = useState<
    "coach" | "commentator" | "stats"
  >("coach");
  const [stats, setStats] = useState<SessionStats>(() => {
    if (typeof window === "undefined") return EMPTY_STATS;
    try {
      const saved = window.localStorage.getItem(STATS_KEY);
      return saved ? (JSON.parse(saved) as SessionStats) : EMPTY_STATS;
    } catch {
      return EMPTY_STATS;
    }
  });

  const updateBetAmount = useCallback((amount: number) => {
    betAmountRef.current = amount;
    setBetAmount(amount);
    setBetAmountInput(String(amount));
  }, []);

  const updatePlayerModels = useCallback((models: PlayerModel[]) => {
    playerModelsRef.current = models;
    setPlayerModels(models);
  }, []);

  const pushEvent = useCallback((message: string) => {
    eventLogRef.current = [message, ...eventLogRef.current];
    setEventLog(eventLogRef.current);
  }, []);

  useEffect(() => {
    window.localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  }, [stats]);

  useEffect(() => {
    window.localStorage.setItem(
      PLAYER_MODELS_KEY,
      JSON.stringify(playerModels),
    );
  }, [playerModels]);

  const finishTable = useCallback(
    (table: InstanceType<typeof Table>): HandFinish | undefined => {
      let finish: HandFinish | undefined;

      while (
        table.isHandInProgress() &&
        !table.isBettingRoundInProgress()
      ) {
        if (!table.areBettingRoundsCompleted()) {
          const previousStreet = table.roundOfBetting();
          table.endBettingRound();
          if (
            table.isHandInProgress() &&
            table.isBettingRoundInProgress()
          ) {
            const nextStreet = table.roundOfBetting();
            if (nextStreet !== previousStreet) {
              const nextBoard = asPokerCards(table.communityCards());
              const revealedCards =
                nextStreet === "flop" ? nextBoard : nextBoard.slice(-1);
              const boardText =
                nextStreet === "flop"
                  ? ""
                  : ` Board: ${describeCards(nextBoard)}.`;
              pushEvent(
                `${nextStreet[0].toUpperCase()}${nextStreet.slice(1)}: ${describeCards(revealedCards)}.${boardText} Pot ${money(currentPot(table))}.`,
              );
            }
          }
          continue;
        }

        const street = table.roundOfBetting();
        const board = asPokerCards(table.communityCards());
        const holeCards = table.holeCards().map((cards) =>
          cards ? asPokerCards(cards) : null,
        );
        const eligibleSeats = Array.from(
          new Set(table.pots().flatMap((pot) => pot.eligiblePlayers)),
        );
        const finalPot = currentPot(table);
        table.showdown();
        const potWinners = table.winners();
        const winners = Array.from(
          new Set(
            potWinners.flatMap((winnersForPot) =>
              winnersForPot.map(([seatIndex]) => seatIndex),
            ),
          ),
        );
        const winningHandLabel =
          eligibleSeats.length > 1 && potWinners[0]?.[0]?.[1]
            ? describeEvaluatedHand({
                cards: asPokerCards(potWinners[0][0][1].cards),
                ranking: potWinners[0][0][1].ranking,
              })
            : null;
        const winningCardKeys =
          eligibleSeats.length > 1
            ? cardKeysFormingEvaluatedHands(
                potWinners.flatMap((winnersForPot) =>
                  winnersForPot.map(([, hand]) => ({
                    cards: asPokerCards(hand.cards),
                    ranking: hand.ranking,
                  })),
                ),
              )
            : [];
        const heroStartingStack =
          engineStateRef.current?.buyIns[HERO_SEAT] ?? TABLE_CONFIG.buyIn;
        const heroEndingStack = table.seats()[HERO_SEAT]?.totalChips ?? 0;
        const heroDelta = heroEndingStack - heroStartingStack;
        const winnerText = describeFinish(winners, eligibleSeats, heroDelta);
        finish = {
          street,
          finalPot,
          board,
          holeCards,
          eligibleSeats,
          winners,
          winnerText,
          winningHandLabel,
          winningCardKeys,
          heroDelta,
        };
        if (eligibleSeats.length > 1) {
          const shownHands = eligibleSeats
            .map((seat) => {
              const cards = holeCards[seat] ?? [];
              return `${playerName(seat)} show${seat === HERO_SEAT ? "" : "s"} ${describeCards(cards)}`;
            })
            .join("; ");
          pushEvent(`Showdown: ${shownHands}.`);
        }
        pushEvent(
          winningHandLabel
            ? `${winnerText}: ${winningHandLabel}.`
            : eligibleSeats.length === 1
              ? `${winnerText} uncontested.`
              : `${winnerText}.`,
        );
        setStats((current) => ({
          ...current,
          hands: current.hands + 1,
          net: current.net + heroDelta,
        }));
      }

      return finish;
    },
    [pushEvent],
  );

  const publishSnapshot = useCallback(
    (
      finish?: HandFinish,
      transition: SnapshotTransition = "action",
    ) => {
      const table = tableRef.current;
      if (!table) return;
      versionRef.current += 1;
      const nextSnapshot = buildSnapshot(
        table,
        versionRef.current,
        handNumberRef.current,
        finish,
        transition,
      );
      const potFloor = potFloorRef.current;
      if (potFloor.handNumber === nextSnapshot.handNumber) {
        nextSnapshot.pot = Math.max(potFloor.pot, nextSnapshot.pot);
      }
      potFloorRef.current = {
        handNumber: nextSnapshot.handNumber,
        pot: nextSnapshot.pot,
      };
      setSnapshot(nextSnapshot);
      if (nextSnapshot.chipRange) {
        updateBetAmount(
          Math.max(
            nextSnapshot.chipRange.min,
            Math.min(nextSnapshot.chipRange.max, betAmountRef.current),
          ),
        );
      }
    },
    [updateBetAmount],
  );

  const startNewHand = useCallback(() => {
    const previousSeats = tableRef.current?.seats() ?? [];
    const buyIns = tableRef.current
      ? nextHandBuyIns(previousSeats)
      : Array(TABLE_CONFIG.seats).fill(TABLE_CONFIG.buyIn);
    const rebuySeats = previousSeats.flatMap((seat, seatIndex) =>
      !seat || seat.totalChips <= 0 ? [seatIndex] : [],
    );
    handNumberRef.current += 1;
    updatePlayerModels(
      beginPlayerHand(playerModelsRef.current, handNumberRef.current),
    );
    const engineState: PokerEngineState = {
      schemaVersion: 1,
      seed: createHandSeed(),
      handNumber: handNumberRef.current,
      buyIns,
      actions: [],
    };
    const table = createPokerTable(engineState);
    engineStateRef.current = engineState;
    setHandActions([]);
    potFloorRef.current = {
      handNumber: handNumberRef.current,
      pot: currentPot(table),
    };
    const button = table.button();
    tableRef.current = table;
    setLastActions({});
    setBotReview(null);
    eventLogRef.current = [];
    setEventLog([]);
    const buttonText =
      button === HERO_SEAT
        ? "You have the button."
        : `${playerName(button)} has the button.`;
    const smallBlindSeat = (button + 1) % TABLE_CONFIG.seats;
    const bigBlindSeat = (button + 2) % TABLE_CONFIG.seats;
    const heroCards = asPokerCards(table.holeCards()[HERO_SEAT]);
    pushEvent(`Hand ${handNumberRef.current} begins. ${buttonText}`);
    for (const seat of rebuySeats) {
      pushEvent(
        `${playerName(seat)} rebuys for ${money(TABLE_CONFIG.buyIn)} after running out of chips.`,
      );
    }
    pushEvent(
      `${playerName(smallBlindSeat)} posts the small blind ${money(TABLE_CONFIG.smallBlind)}.`,
    );
    pushEvent(
      `${playerName(bigBlindSeat)} posts the big blind ${money(TABLE_CONFIG.bigBlind)}.`,
    );
    pushEvent(
      `You are ${positionForSeat(HERO_SEAT, button)} with ${describeCards(heroCards)}.`,
    );
    publishSnapshot(undefined, "deal");
  }, [publishSnapshot, pushEvent, updatePlayerModels]);

  useEffect(() => {
    if (initializationRef.current) return;
    initializationRef.current = true;
    const controller = new AbortController();

    const restoreGame = (state: PersistedGameState) => {
      if (
        state.schemaVersion !== 1 ||
        !state.engine ||
        !state.view?.snapshot
      ) {
        throw new Error("The saved game state is invalid.");
      }
      const table = restorePokerTable(state.engine);
      const { view } = state;
      tableRef.current = table;
      engineStateRef.current = {
        ...state.engine,
        actions: [...state.engine.actions],
      };
      setHandActions([...state.engine.actions]);
      versionRef.current = view.snapshot.version;
      handNumberRef.current = view.snapshot.handNumber;
      potFloorRef.current = {
        handNumber: view.snapshot.handNumber,
        pot: view.snapshot.pot,
      };
      eventLogRef.current = [...view.eventLog];
      playerModelsRef.current = view.commentator.playerModels;
      commentarySequenceRef.current = view.commentator.entries.reduce(
        (highest, entry) => Math.max(highest, entry.sequence),
        0,
      );
      betAmountRef.current = view.hero.betAmount;
      setSnapshot(view.snapshot);
      setEventLog(view.eventLog);
      setLastActions(view.lastActions);
      setBotReview(view.botReview);
      setCommentary(view.commentator.entries);
      setPlayerModels(view.commentator.playerModels);
      setBetAmount(view.hero.betAmount);
      setBetAmountInput(String(view.hero.betAmount));
      setHintsEnabled(view.ui.hintsEnabled);
      setRightTab(view.ui.rightTab);
      setStats(view.stats);
      setSavedFrames(view.snapshot.version);
      setHistoryStatus("saved");
    };

    const initialize = async () => {
      const url = new URL(window.location.href);
      const requestedGameId = url.searchParams.get("game");

      if (requestedGameId) {
        const response = await fetch(
          `/api/games/${encodeURIComponent(requestedGameId)}`,
          { credentials: "same-origin", signal: controller.signal },
        );
        if (!response.ok) {
          throw new Error(
            response.status === 404
              ? "This game is no longer available in server memory."
              : "The saved game could not be loaded.",
          );
        }
        const payload = (await response.json()) as {
          gameId: string;
          state: PersistedGameState;
        };
        setGameId(payload.gameId);
        restoreGame(payload.state);
        return;
      }

      const response = await fetch("/api/games", {
        method: "POST",
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error("A new game could not be created.");
      }
      const payload = (await response.json()) as { gameId: string };
      url.searchParams.set("game", payload.gameId);
      window.history.replaceState(null, "", `${url.pathname}?${url.searchParams}`);
      setGameId(payload.gameId);
      startNewHand();
    };

    void initialize().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setGameLoadError(
        error instanceof Error ? error.message : "The game could not be loaded.",
      );
    });

    return () => controller.abort();
  }, [startNewHand]);

  const heroCards = useMemo(
    () => snapshot?.holeCards[HERO_SEAT] ?? [],
    [snapshot],
  );
  const activeOpponents = Math.max(
    1,
    (snapshot?.activeSeats.filter((seat) => seat !== HERO_SEAT).length ?? 1),
  );

  const analysis = useMemo(
    () =>
      estimateEquity({
        heroCards,
        board: snapshot?.board ?? [],
        opponentCount: activeOpponents,
        iterations: COACH_ANALYSIS_ITERATIONS,
      }),
    [activeOpponents, heroCards, snapshot?.board],
  );

  const decisionContext = useMemo<DecisionContext>(() => {
    const heroSeat = snapshot?.seats[HERO_SEAT];
    const currentBet = Math.max(
      0,
      ...(snapshot?.activeSeats.map(
        (seat) => snapshot.seats[seat]?.betSize ?? 0,
      ) ?? [0]),
    );
    const heroBet = heroSeat?.betSize ?? 0;
    const toCall = Math.max(0, currentBet - heroBet);
    const preflopRaises = handActions.filter(
      (entry) => entry.action === "raise" || entry.action === "bet",
    );
    const lastRaise = preflopRaises.at(-1);
    const isHeroTurn = snapshot?.actor === HERO_SEAT;
    const legalActions = isHeroTurn
      ? snapshot?.legalActions ?? []
      : toCall > 0
        ? ["fold", "call", "raise"]
        : ["check", "raise"];
    return {
      street: snapshot?.street ?? "preflop",
      legalActions,
      minBet: snapshot?.chipRange?.min,
      maxBet: snapshot?.chipRange?.max,
      pot: snapshot?.pot ?? 0,
      toCall,
      currentBet,
      heroBet,
      activeOpponents,
      position: snapshot
        ? positionForSeat(HERO_SEAT, snapshot.button)
        : "BTN",
      stack: heroSeat?.stack ?? TABLE_CONFIG.buyIn,
      holeCards: heroCards,
      raiseCount: preflopRaises.length,
      lastAggressorPosition:
        snapshot && lastRaise
          ? positionForSeat(lastRaise.actor, snapshot.button)
          : undefined,
      lastAggressorTightness:
        lastRaise && lastRaise.actor !== HERO_SEAT
          ? BOT_PROFILES[lastRaise.actor - 1]?.tightness
          : undefined,
      isHeroTurn,
    };
  }, [activeOpponents, handActions, heroCards, snapshot]);

  const recommendation = useMemo(
    () => recommendAction(decisionContext, analysis),
    [analysis, decisionContext],
  );

  useEffect(() => {
    const engineState = engineStateRef.current;
    if (!snapshot || !gameId || !engineState) return;

    const saveToken = historySaveTokenRef.current + 1;
    historySaveTokenRef.current = saveToken;
    const recordedAt = new Date().toISOString();

    const frame = {
      schemaVersion: 1,
      sessionId: gameId,
      sequence: snapshot.version,
      recordedAt,
      tableConfig: TABLE_CONFIG,
      engine: {
        ...engineState,
        actions: [...engineState.actions],
      },
      view: {
        snapshot,
        eventLog,
        lastActions,
        botReview,
        commentator: {
          entries: commentary,
          playerModels,
        },
        hero: {
          cards: heroCards,
          analysis,
          decisionContext,
          recommendation,
          betAmount,
        },
        ui: {
          hintsEnabled,
          rightTab,
        },
        stats,
      },
    };
    const gameState: PersistedGameState = {
      schemaVersion: 1,
      gameId,
      savedAt: recordedAt,
      engine: frame.engine,
      view: frame.view,
    };

    historyWriteChainRef.current = historyWriteChainRef.current
      .catch(() => undefined)
      .then(async () => {
        if (historySaveTokenRef.current === saveToken) {
          setHistoryStatus("saving");
        }
        const [gameResponse, historyResponse] = await Promise.all([
          fetch(`/api/games/${encodeURIComponent(gameId)}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(gameState),
            credentials: "same-origin",
            keepalive: true,
          }),
          fetch("/api/game-history", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(frame),
            credentials: "same-origin",
            keepalive: true,
          }),
        ]);
        if (!gameResponse.ok || !historyResponse.ok) {
          throw new Error(
            `Game save failed with ${gameResponse.status}/${historyResponse.status}`,
          );
        }
      })
      .then(
        () => {
          if (historySaveTokenRef.current !== saveToken) return;
          setSavedFrames(snapshot.version);
          setHistoryStatus("saved");
        },
        () => {
          if (historySaveTokenRef.current !== saveToken) return;
          setHistoryStatus("error");
        },
      );
  }, [
    analysis,
    betAmount,
    botReview,
    commentary,
    decisionContext,
    eventLog,
    heroCards,
    hintsEnabled,
    gameId,
    lastActions,
    playerModels,
    recommendation,
    rightTab,
    snapshot,
    stats,
  ]);

  const takeAction = useCallback(
    (
      action: LegalAction,
      amount?: number,
      coaching?: {
        analysis: EquityAnalysis;
        context: DecisionContext;
        recommendation: Recommendation;
      },
    ) => {
      const table = tableRef.current;
      if (
        !table ||
        !table.isHandInProgress() ||
        !table.isBettingRoundInProgress()
      ) {
        return;
      }

      const actor = table.playerToAct();
      const boardCountBefore = table.communityCards().length;
      const boardBefore = asPokerCards(table.communityCards());
      const street = table.roundOfBetting();
      const position = positionForSeat(actor, table.button());
      const activePlayers = table.numActivePlayers();
      const legalActions = table.legalActions().actions as LegalAction[];
      const potBefore = currentPot(table);
      const stackBefore = table.seats()[actor]?.stack ?? 0;
      const handPlayers = table.handPlayers();
      const currentBet = Math.max(
        0,
        ...handPlayers.map((seat) => seat?.betSize ?? 0),
      );
      const actorBet = handPlayers[actor]?.betSize ?? 0;
      const callAmount = Math.max(0, currentBet - actorBet);
      const actionLabel = formatAction(action, amount, callAmount);
      const heroResult =
        actor === HERO_SEAT && coaching
          ? scoreDecision({
              chosenAction: action,
              amount,
              recommendation: coaching.recommendation,
              context: coaching.context,
            })
          : undefined;
      table.actionTaken(action, amount);
      const recordedAction = { actor, action, amount };
      engineStateRef.current?.actions.push(recordedAction);
      setHandActions((current) => [...current, recordedAction]);
      const potAfter = currentPot(table);
      const logText = `${playerName(actor)}: ${actionLabel}. Pot ${money(potAfter)}.`;
      setLastActions((current) => ({ ...current, [actor]: actionLabel }));
      pushEvent(logText);

      const currentModel = playerModelsRef.current.find(
        (model) => model.seat === actor,
      );
      if (currentModel) {
        commentarySequenceRef.current += 1;
        const judged = judgePokerAction({
          observation: {
            id: `commentary-${handNumberRef.current}-${commentarySequenceRef.current}`,
            sequence: commentarySequenceRef.current,
            hand: handNumberRef.current,
            actor,
            playerName: playerName(actor),
            isHero: actor === HERO_SEAT,
            street,
            position,
            action,
            actionLabel,
            logText,
            amount,
            toCall: callAmount,
            potBefore,
            potAfter,
            currentBet,
            actorBet,
            stackBefore,
            activePlayers,
            board: boardBefore,
            legalActions,
          },
          playerModel: currentModel,
          heroEvidence:
            actor === HERO_SEAT && coaching && heroResult
              ? {
                  analysis: coaching.analysis,
                  recommendation: coaching.recommendation,
                  score: heroResult.score,
                  estimatedRegret: heroResult.estimatedRegret,
                }
              : undefined,
        });
        updatePlayerModels(
          playerModelsRef.current.map((model) =>
            model.seat === actor ? judged.playerModel : model,
          ),
        );
        setCommentary((current) =>
          [judged.entry, ...current].slice(0, MAX_COMMENTARY_ENTRIES),
        );
      }

      if (actor === HERO_SEAT && coaching && heroResult) {
        const record: DecisionRecord = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          hand: handNumberRef.current,
          street: coaching.context.street,
          action: actionLabel,
          recommended: `${coaching.recommendation.action}${
            coaching.recommendation.amount
              ? ` ${money(coaching.recommendation.amount)}`
              : ""
          }`,
          score: heroResult.score,
          regret: heroResult.estimatedRegret,
        };
        setStats((current) => ({
          ...current,
          decisions: current.decisions + 1,
          scoreTotal: current.scoreTotal + heroResult.score,
          optimal: current.optimal + (heroResult.score >= 90 ? 1 : 0),
          estimatedRegret:
            current.estimatedRegret + heroResult.estimatedRegret,
          byStreet: {
            ...current.byStreet,
            [coaching.context.street]: {
              decisions:
                current.byStreet[coaching.context.street].decisions + 1,
              scoreTotal:
                current.byStreet[coaching.context.street].scoreTotal +
                heroResult.score,
            },
          },
          recent: [record, ...current.recent].slice(0, 8),
        }));
      }

      const finish = finishTable(table);
      const boardCountAfter = finish
        ? finish.board.length
        : table.isHandInProgress()
          ? table.communityCards().length
          : boardCountBefore;
      const transition =
        boardCountAfter > boardCountBefore
          ? "board"
          : "action";
      publishSnapshot(finish, transition);
    },
    [finishTable, publishSnapshot, pushEvent, updatePlayerModels],
  );

  const runBotStep = useCallback(
    (actor: number) => {
      const table = tableRef.current;
      if (
        actor === HERO_SEAT ||
        !table ||
        !table.isHandInProgress() ||
        !table.isBettingRoundInProgress() ||
        table.playerToAct() !== actor
      ) {
        return;
      }

      const legal = table.legalActions();
      const seats = table.seats();
      const handPlayers = table.handPlayers();
      const currentBet = Math.max(
        ...handPlayers.map((seat) => seat?.betSize ?? 0),
      );
      const actorBet = handPlayers[actor]?.betSize ?? 0;
      const profile = BOT_PROFILES[actor - 1];
      const potBefore = currentPot(table);
      const toCall = Math.max(0, currentBet - actorBet);
      const street = table.roundOfBetting();
      const position = positionForSeat(actor, table.button());
      const decision = chooseBotDecision({
        profile,
        legalActions: legal.actions,
        chipRange: legal.chipRange
          ? { min: legal.chipRange.min, max: legal.chipRange.max }
          : undefined,
        holeCards: asPokerCards(table.holeCards()[actor]),
        board: asPokerCards(table.communityCards()),
        street,
        activeOpponents: Math.max(1, table.numActivePlayers() - 1),
        pot: potBefore,
        toCall,
        currentBet,
        stack: seats[actor]?.stack ?? 0,
        position,
      });
      const potAfter =
        potBefore +
        chipsAddedByAction(
          decision.action,
          decision.amount,
          toCall,
          actorBet,
        );

      takeAction(decision.action, decision.amount);
      setBotReview({
        seat: actor,
        actionLabel: formatAction(
          decision.action,
          decision.amount,
          toCall,
        ),
        thinking: decision.thinking,
        strength: decision.strength,
        strengthLabel: decision.strengthLabel,
        potOdds: decision.potOdds,
        toCall,
        potBefore,
        potAfter,
        position,
        street,
        style: profile.style,
      });
    },
    [takeAction],
  );

  const advanceFromBotReview = useCallback(() => {
    if (
      !snapshot?.inProgress ||
      !snapshot.betting ||
      snapshot.actor === null ||
      snapshot.actor === HERO_SEAT
    ) {
      setBotReview(null);
      return;
    }
    runBotStep(snapshot.actor);
  }, [runBotStep, snapshot]);

  useEffect(() => {
    if (botReview) {
      const timer = window.setTimeout(
        advanceFromBotReview,
        BOT_REVIEW_DELAY_MS,
      );
      return () => window.clearTimeout(timer);
    }

    if (!snapshot?.inProgress || !snapshot.betting) return;

    if (snapshot.actor === null || snapshot.actor === HERO_SEAT) return;
    const actor = snapshot.actor;
    const delay =
      snapshot.transition === "deal"
        ? HERO_DEAL_HOLD_MS
        : snapshot.transition === "board"
          ? BOARD_REVEAL_HOLD_MS
          : BOT_THINK_DELAY_MS;
    const timer = window.setTimeout(
      () => runBotStep(actor),
      delay,
    );
    return () => window.clearTimeout(timer);
  }, [
    advanceFromBotReview,
    botReview,
    runBotStep,
    snapshot,
  ]);

  const submitHeroAction = (action: LegalAction) => {
    if (!snapshot) return;
    if (heroSubmissionVersionRef.current === snapshot.version) return;
    heroSubmissionVersionRef.current = snapshot.version;
    const amount =
      action === "bet" || action === "raise"
        ? commitBetAmountInput()
        : undefined;
    setBotReview(null);
    takeAction(action, amount, {
      analysis,
      context: decisionContext,
      recommendation,
    });
  };

  const resolveBetAmountInput = () => {
    const parsed = Number(betAmountInput);
    const candidate =
      betAmountInput.trim() && Number.isFinite(parsed)
        ? Math.round(parsed)
        : betAmount;
    const minimum = snapshot?.chipRange?.min ?? candidate;
    const maximum = snapshot?.chipRange?.max ?? candidate;
    return Math.max(minimum, Math.min(maximum, candidate));
  };

  const commitBetAmountInput = () => {
    const amount = resolveBetAmountInput();
    updateBetAmount(amount);
    return amount;
  };

  const resetStats = () => {
    setStats(EMPTY_STATS);
    window.localStorage.removeItem(STATS_KEY);
  };

  const resetCommentator = () => {
    const freshModels = createPlayerModels(PLAYER_MODEL_SEEDS);
    updatePlayerModels(
      snapshot?.handNumber
        ? beginPlayerHand(freshModels, snapshot.handNumber)
        : freshModels,
    );
    commentarySequenceRef.current = 0;
    setCommentary([]);
  };

  if (gameLoadError) {
    return (
      <main className="trainer-loading">
        <strong>Game unavailable</strong>
        <span>{gameLoadError}</span>
        <button type="button" onClick={() => window.location.assign("/")}>
          Start a new game
        </button>
      </main>
    );
  }

  if (!snapshot || !gameId) {
    return <main className="trainer-loading">Preparing the table...</main>;
  }

  const isHeroTurn =
    snapshot.inProgress &&
    snapshot.betting &&
    snapshot.actor === HERO_SEAT;
  const aggressiveAction = snapshot.legalActions.includes("raise")
    ? "raise"
    : snapshot.legalActions.includes("bet")
      ? "bet"
      : null;
  const heroSeat = snapshot.seats[HERO_SEAT];
  const winningCardKeys = new Set(snapshot.finish?.winningCardKeys ?? []);
  const botIsReady =
    snapshot.inProgress &&
    snapshot.betting &&
    snapshot.actor !== null &&
    snapshot.actor !== HERO_SEAT;

  return (
    <main className="trainer-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Target size={18} />
          </div>
          <div>
            <strong>River Room</strong>
            <span>Poker trainer</span>
          </div>
        </div>
        <div className="game-config" aria-label="Table configuration">
          <span>
            {money(TABLE_CONFIG.smallBlind)}/{money(TABLE_CONFIG.bigBlind)}
          </span>
          <i />
          <span>{money(TABLE_CONFIG.buyIn)} buy-in</span>
          <i />
          <span>{TABLE_CONFIG.seats}-handed</span>
        </div>
        <button
          className={`hint-toggle ${hintsEnabled ? "enabled" : ""}`}
          type="button"
          onClick={() => setHintsEnabled((current) => !current)}
          aria-pressed={hintsEnabled}
        >
          {hintsEnabled ? <Eye size={16} /> : <EyeOff size={16} />}
          Hints {hintsEnabled ? "on" : "off"}
        </button>
      </header>

      <div className="workspace">
        <section className="game-column" aria-label="Poker table">
          <div className="table-stage">
            <div className="poker-table">
              <div className="table-rail" />
              {BOT_PROFILES.map((profile, index) => (
                <OpponentSeat
                  key={profile.name}
                  seat={index + 1}
                  profile={profile}
                  snapshot={snapshot}
                  lastAction={lastActions[index + 1]}
                  winningCardKeys={winningCardKeys}
                />
              ))}

              <div className="table-center">
                <div className="pot-line">
                  <span>Total pot</span>
                  <strong
                    className="pot-value-change"
                    key={`${snapshot.handNumber}-${snapshot.pot}`}
                  >
                    {money(snapshot.pot)}
                  </strong>
                </div>
                <div className="community-cards" data-testid="community-cards">
                  {Array.from({ length: 5 }, (_, index) => (
                    <Card
                      key={
                        snapshot.board[index]
                          ? `${snapshot.handNumber}-${index}-${snapshot.board[index].rank}-${snapshot.board[index].suit}`
                          : `empty-${snapshot.handNumber}-${index}`
                      }
                      card={snapshot.board[index]}
                      motion="board"
                      delayMs={
                        snapshot.board.length === 3 ? index * 130 : 0
                      }
                      winning={
                        snapshot.board[index]
                          ? winningCardKeys.has(
                              cardCode(snapshot.board[index]),
                            )
                          : false
                      }
                      winDelayMs={180 + index * 75}
                    />
                  ))}
                </div>
                <div className="street-line">
                  <span
                    className="street-name-change"
                    key={`${snapshot.handNumber}-${snapshot.street}`}
                  >
                    {snapshot.street}
                  </span>
                  <i />
                  <span>{snapshot.activeSeats.length} players</span>
                </div>
              </div>

              <div
                className={`hero-seat ${isHeroTurn ? "acting" : ""}`}
                data-testid="hero-seat"
              >
                <div className="hero-cards" data-testid="hero-cards">
                  <Card
                    key={`${snapshot.handNumber}-hero-0-${heroCards[0]?.rank}-${heroCards[0]?.suit}`}
                    card={heroCards[0]}
                    motion="deal"
                    winning={
                      heroCards[0]
                        ? winningCardKeys.has(cardCode(heroCards[0]))
                        : false
                    }
                  />
                  <Card
                    key={`${snapshot.handNumber}-hero-1-${heroCards[1]?.rank}-${heroCards[1]?.suit}`}
                    card={heroCards[1]}
                    motion="deal"
                    delayMs={160}
                    winning={
                      heroCards[1]
                        ? winningCardKeys.has(cardCode(heroCards[1]))
                        : false
                    }
                    winDelayMs={90}
                  />
                </div>
                <div className="hero-seat-box">
                  <div>
                    <div className="hero-name-row">
                      <strong>You</strong>
                      <span>
                        {positionForSeat(HERO_SEAT, snapshot.button)}
                      </span>
                    </div>
                    <div className="hero-stack">
                      Stack {money(heroSeat?.stack ?? 0)}
                      {heroSeat?.betSize ? (
                        <span>Bet {money(heroSeat.betSize)}</span>
                      ) : null}
                    </div>
                  </div>
                  {snapshot.button === HERO_SEAT ? (
                    <span className="dealer-chip">D</span>
                  ) : null}
                </div>
              </div>
            </div>
          </div>

          <section
            className={`action-console ${
              !snapshot.inProgress && !botReview
                ? "hand-complete-console"
                : ""
            }`}
            aria-label="Betting controls"
          >
            <div className="turn-copy" aria-live="polite">
              <span className="turn-kicker">
                {botReview
                  ? `${playerName(botReview.seat)} decided`
                  : snapshot.inProgress
                  ? isHeroTurn
                    ? "Your decision"
                    : `${playerName(snapshot.actor ?? 1)} is next`
                  : "Hand complete"}
              </span>
              <strong>
                {botReview
                  ? botReview.actionLabel
                  : snapshot.finish?.winnerText ??
                    (isHeroTurn
                      ? decisionContext.toCall > 0
                        ? `${money(decisionContext.toCall)} to call`
                        : "Action is on you"
                      : "Thinking...")}
              </strong>
              {!snapshot.inProgress && snapshot.finish && !botReview ? (
                <span className="winning-hand-callout">
                  <Trophy size={13} />
                  {snapshot.finish.winningHandLabel ? (
                    <>
                      Winning hand
                      <b>{snapshot.finish.winningHandLabel}</b>
                    </>
                  ) : (
                    <b>Won uncontested</b>
                  )}
                </span>
              ) : null}
            </div>

            {botReview ? (
              <div
                className="bot-review"
                key={`review-${snapshot.version}-${botReview.seat}`}
              >
                <div className="bot-review-copy">
                  <div className="bot-review-meta">
                    <span>{botReview.style}</span>
                    <span>{botReview.position}</span>
                    <span>{botReview.street}</span>
                  </div>
                  {hintsEnabled ? (
                    <>
                      <p>
                        <strong>{playerName(botReview.seat)}</strong>{" "}
                        {botReview.thinking}.
                      </p>
                      <div className="bot-review-metrics">
                        <span>
                          {botReview.strengthLabel}{" "}
                          <b>{percent(botReview.strength)}</b>
                        </span>
                        <span>
                          Price <b>{money(botReview.toCall)}</b>
                        </span>
                        <span>
                          Pot odds <b>{percent(botReview.potOdds)}</b>
                        </span>
                        <span>
                          Pot before <b>{money(botReview.potBefore)}</b>
                        </span>
                        <span>
                          Pot after <b>{money(botReview.potAfter)}</b>
                        </span>
                      </div>
                    </>
                  ) : (
                    <p className="reasoning-hidden">Reasoning hidden</p>
                  )}
                </div>
              </div>
            ) : isHeroTurn ? (
              <>
                {aggressiveAction && snapshot.chipRange ? (
                  <div className="bet-control">
                    <div className="bet-control-label">
                      <span>
                        {aggressiveAction === "raise"
                          ? "Raise to"
                          : "Bet size"}
                      </span>
                      <label className="bet-amount-field">
                        <span aria-hidden="true">$</span>
                        <input
                          type="number"
                          min={snapshot.chipRange.min}
                          max={snapshot.chipRange.max}
                          step="1"
                          inputMode="numeric"
                          value={betAmountInput}
                          onChange={(event) => {
                            const rawValue = event.target.value;
                            const parsed = Number(rawValue);
                            setBetAmountInput(rawValue);
                            if (
                              rawValue &&
                              Number.isFinite(parsed) &&
                              parsed >= snapshot.chipRange!.min &&
                              parsed <= snapshot.chipRange!.max
                            ) {
                              updateBetAmount(Math.round(parsed));
                            }
                          }}
                          onBlur={commitBetAmountInput}
                          onFocus={(event) => event.currentTarget.select()}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.currentTarget.blur();
                            } else if (event.key === "Escape") {
                              event.preventDefault();
                              setBetAmountInput(String(betAmount));
                              event.currentTarget.select();
                            }
                          }}
                          aria-label={
                            aggressiveAction === "raise"
                              ? "Raise amount"
                              : "Bet amount"
                          }
                        />
                      </label>
                    </div>
                    <input
                      type="range"
                      min={snapshot.chipRange.min}
                      max={snapshot.chipRange.max}
                      value={betAmount}
                      onChange={(event) =>
                        updateBetAmount(Number(event.target.value))
                      }
                      aria-label="Bet or raise amount"
                    />
                    <div className="bet-presets">
                      {[0.33, 0.5, 0.75, 1].map((fraction) => {
                        const target = Math.max(
                          snapshot.chipRange!.min,
                          Math.min(
                            snapshot.chipRange!.max,
                            aggressiveAction === "raise"
                              ? decisionContext.currentBet +
                                  Math.round(snapshot.pot * fraction)
                              : Math.round(snapshot.pot * fraction),
                          ),
                        );
                        return (
                          <button
                            type="button"
                            key={fraction}
                            onClick={() => updateBetAmount(target)}
                          >
                            {fraction === 1
                              ? "Pot"
                              : `${Math.round(fraction * 100)}%`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="bet-control-spacer" />
                )}

                <div className="action-buttons">
                  {snapshot.legalActions.includes("fold") &&
                  !snapshot.legalActions.includes("check") ? (
                    <button
                      className="action-button fold-button"
                      type="button"
                      onClick={() => submitHeroAction("fold")}
                    >
                      Fold
                    </button>
                  ) : null}
                  {snapshot.legalActions.includes("check") ? (
                    <button
                      className="action-button neutral-button"
                      type="button"
                      onClick={() => submitHeroAction("check")}
                    >
                      Check
                    </button>
                  ) : null}
                  {snapshot.legalActions.includes("call") ? (
                    <button
                      className="action-button neutral-button"
                      type="button"
                      onClick={() => submitHeroAction("call")}
                    >
                      Call {money(decisionContext.toCall)}
                    </button>
                  ) : null}
                  {aggressiveAction ? (
                    <button
                      className="action-button primary-button"
                      type="button"
                      onClick={() => submitHeroAction(aggressiveAction)}
                    >
                      {aggressiveAction === "raise" ? "Raise" : "Bet"}{" "}
                      {money(betAmount)}
                    </button>
                  ) : null}
                </div>
              </>
            ) : botIsReady ? (
              <div
                className="step-ready"
                key={`ready-${snapshot.version}-${snapshot.actor}`}
              >
                <span>
                  {playerName(snapshot.actor ?? 1)} ·{" "}
                  {BOT_PROFILES[(snapshot.actor ?? 1) - 1]?.style} ·{" "}
                  {positionForSeat(snapshot.actor ?? 1, snapshot.button)}
                </span>
                <button
                  className="step-button"
                  type="button"
                  onClick={() => runBotStep(snapshot.actor!)}
                  data-testid="show-decision"
                >
                  Reveal decision now
                  <ChevronRight size={17} />
                </button>
              </div>
            ) : (
              <button
                className="new-hand-button"
                type="button"
                onClick={startNewHand}
                data-testid="new-hand"
              >
                Deal next hand
                <ChevronRight size={17} />
              </button>
            )}
          </section>

          <section className="action-log" aria-label="Hand history">
            <div className="log-heading">
              <span>Hand {snapshot.handNumber}</span>
              <strong>Action log</strong>
            </div>
            <div
              className="log-items"
              aria-live="polite"
              aria-relevant="additions text"
              data-testid="action-log"
            >
              {eventLog.map((entry, index) => (
                <span key={`${entry}-${index}`}>{entry}</span>
              ))}
            </div>
          </section>
        </section>

        <aside className="analysis-panel" aria-label="Poker analysis">
          <div className="panel-tabs" role="tablist">
            <button
              type="button"
              className={rightTab === "coach" ? "active" : ""}
              onClick={() => setRightTab("coach")}
              role="tab"
              aria-selected={rightTab === "coach"}
            >
              <Brain size={16} />
              Live coach
            </button>
            <button
              type="button"
              className={rightTab === "commentator" ? "active" : ""}
              onClick={() => setRightTab("commentator")}
              role="tab"
              aria-selected={rightTab === "commentator"}
            >
              <AudioLines size={16} />
              Commentator
            </button>
            <button
              type="button"
              className={rightTab === "stats" ? "active" : ""}
              onClick={() => setRightTab("stats")}
              role="tab"
              aria-selected={rightTab === "stats"}
            >
              <BarChart3 size={16} />
              Your stats
            </button>
          </div>

          {rightTab === "coach" ? (
            hintsEnabled ? (
              <CoachPanel
                snapshot={snapshot}
                analysis={analysis}
                recommendation={recommendation}
                context={decisionContext}
              />
            ) : (
              <div className="coach-hidden">
                <EyeOff size={24} />
                <h2>Coach hidden</h2>
                <p>
                  Play the spot on your own. Your decision quality is still
                  recorded and can be reviewed afterward.
                </p>
                <button type="button" onClick={() => setHintsEnabled(true)}>
                  <Eye size={16} />
                  Show live analysis
                </button>
              </div>
            )
          ) : rightTab === "commentator" ? (
            <CommentatorPanel
              entries={commentary}
              playerModels={playerModels}
              onReset={resetCommentator}
            />
          ) : (
            <StatsPanel
              stats={stats}
              onReset={resetStats}
              historySessionId={gameId}
              historyStatus={historyStatus}
              savedFrames={savedFrames}
            />
          )}
        </aside>
      </div>
    </main>
  );
}
