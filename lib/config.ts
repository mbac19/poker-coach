export const TABLE_CONFIG = {
  smallBlind: 1,
  bigBlind: 2,
  buyIn: 1000,
  seats: 6,
} as const;

export const TABLE_POSITIONS = ["BTN", "SB", "BB", "UTG", "HJ", "CO"] as const;

export function positionForSeat(seat: number, button: number): string {
  const offset = (seat - button + TABLE_CONFIG.seats) % TABLE_CONFIG.seats;
  return TABLE_POSITIONS[offset] ?? "";
}
