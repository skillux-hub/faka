import type { TreasuryAdapter } from "./types.js";

export function createTreasury(code: string, message: string, ready: boolean): TreasuryAdapter {
  return { code, message, ready: () => ready };
}
