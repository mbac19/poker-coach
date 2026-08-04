declare module "pokersolver" {
  export interface SolvedHand {
    name: string;
    descr: string;
    rank: number;
    cards: Array<{ value: string; suit: string }>;
  }

  export class Hand {
    static solve(cards: string[]): SolvedHand;
    static winners(hands: SolvedHand[]): SolvedHand[];
  }

  const pokerSolver: {
    Hand: typeof Hand;
  };

  export default pokerSolver;
}
