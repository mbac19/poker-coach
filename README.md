# River Room Poker Trainer

A local six-handed no-limit Texas Hold'em trainer. You play a $1/$2 cash-game
hand with a $1,000 buy-in against five bots while a live panel estimates equity,
outcome probabilities, pot odds, call EV, stronger opponent holdings, and a
recommended action. Training stats persist in the browser, while full decision
frames are stored in local object storage and can be downloaded from the Stats
panel as a consolidated JSON session.

## Run it

```bash
npm install
npm run dev
```

Open the local URL printed by the development server.

## Configure the table

The blind level, buy-in, and seat count are defined in `TABLE_CONFIG` in
`lib/config.ts`.

## Model

- `poker-ts` owns the game state machine: blinds, legal actions, betting rounds,
  pots, side pots, community cards, and showdown.
- `pokersolver` evaluates and compares Hold'em hands.
- `pokersolver` gives the exact current made-hand category. The coach then uses
  2,400 Monte Carlo deals from unseen legal cards to estimate immediate equity,
  run-to-river showdown equity, positive/negative hand potential, and the
  hero's final hand-category distribution.
- Opponent holdings are sampled from a uniform legal-card range. The coach
  never reads a bot's actual hole cards and does not claim to have inferred an
  action-weighted range.
- Bots combine private-hand equity, pot odds, position, player count, stack
  pressure, configurable tightness/aggression, and randomized bluff/value
  frequencies. They are useful practice opponents, not a GTO solver.
- The Commentator's Judge grades every voluntary action. Hero rulings use the
  known hand and coach analysis; opponent rulings use public price, position,
  sizing, board texture, profile metadata, and Bayesian-smoothed tendencies
  learned across hands. Public-line scores never read hidden bot cards.
- Opponent actions advance automatically after a readable pause. The optional
  control can reveal a pending decision immediately.
- Decision quality compares each choice with the coach's highest estimated-value
  line and records a transparent heuristic score. The EV estimate is a
  check-down/call approximation and does not model every future betting branch.

The `poker-ts` package ships Node-only `assert` and `crypto.randomInt` imports.
`patch-package` applies a small browser compatibility patch after installation;
the table rules themselves are unchanged.

Local game-history objects persist in Wrangler's ignored `.wrangler` state
directory through the `HISTORY` R2 binding.

## Research basis

- The University of Alberta Computer Poker Research Group separates immediate
  hand strength from positive/negative hand potential and effective hand
  strength:
  https://poker.cs.ualberta.ca/publications/AAAI98.pdf
- Billings' opponent-modeling work explains why uniform legal holdings are a
  neutral baseline and why a stronger opponent-specific model reweights each
  holding from observed actions:
  https://poker.cs.ualberta.ca/publications/billings.phd.pdf
- Bayes' Bluff motivates combining informed player priors with observed action
  frequencies while preserving uncertainty in an imperfect-information game:
  https://poker.cs.ualberta.ca/publications/UAI05.pdf
- DIVAT motivates grading decision process against a reasonable baseline
  instead of treating noisy short-term winnings as proof of good play:
  https://poker.cs.ualberta.ca/publications/divat-icgaj.pdf
- Exact enumeration is appropriate when the unknown state is tractable;
  bounded Monte Carlo sampling is appropriate when the multiway state space is
  too large:
  https://github.com/poker-apprentice/hand-evaluator
- Brown and Sandholm's Pluribus work showed that strong multiplayer poker bots
  combine an offline strategy with limited real-time search:
  https://pubmed.ncbi.nlm.nih.gov/31296650/
- Monte Carlo CFR is a standard family for imperfect-information game solving:
  https://papers.nips.cc/paper_files/paper/2009/hash/00411460f7c92d2124a67ea0f4cb5f85-Abstract.html
- OpenSpiel documents practical game-theory and reinforcement-learning
  algorithms for imperfect-information games:
  https://arxiv.org/abs/1908.09453
- PokerStars' learning material informed the beginner-facing decision checklist
  for pot odds, equity, position, stack depth, implied odds, and bet sizing:
  https://www.pokerstars.com/poker/learn/lesson/pot-odds/
  https://www.pokerstars.com/poker/learn/lesson/position/

## Checks

```bash
npm test
npm run lint
```
