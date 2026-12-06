/**
 * Protocol constants mirrored from programs/epoch/src/state/constants.rs.
 * These are fixed by the on-chain account layout; changing them requires a
 * program change.
 */

/** Number of price ticks per batch (oracle-relative offsets). */
export const K_TICKS = 101;

/** Tick index that corresponds to the oracle price. */
export const CENTER_TICK = (K_TICKS - 1) / 2;

/** Number of batch accounts in the ring buffer. */
export const RING_SIZE = 8;

/** Maximum number of orders a single batch account can hold. */
export const MAX_ORDERS = 128;

/** Price tick size in micro-USDC. */
export const PRICE_TICK = 1000;

/** Fixed-point scale used for funding indices. */
export const F_SCALE = 1_000_000_000;

/** PDA seeds, exactly as declared in the program. */
export const SEEDS = {
  market: "market",
  batch: "batch",
  user: "user",
  vault: "vault",
  quoteMint: "quote_mint",
  collateralVault: "collateral_vault",
  mintAuthority: "mint_authority",
  faucet: "faucet",
  oracle: "oracle",
} as const;
