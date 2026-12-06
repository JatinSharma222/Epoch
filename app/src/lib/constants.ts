import { PublicKey } from "@solana/web3.js";
import {
  findBatchPda,
  findCollateralVaultPda,
  findMarketPda,
  findQuoteMintPda,
  findUserPda,
  findVaultAuthorityPda,
} from "@epoch/sdk";
import epochConfig from "./epoch.config.json";

export const PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_PROGRAM_ID ||
    process.env.EPOCH_PROGRAM_ID ||
    epochConfig.programId
);

export const KEEPER_PUBKEY = new PublicKey(
  process.env.NEXT_PUBLIC_KEEPER_ADDRESS ||
    process.env.EPOCH_KEEPER_ADDRESS ||
    epochConfig.keeper
);

export const UPGRADE_AUTHORITY = new PublicKey(
  process.env.NEXT_PUBLIC_UPGRADE_AUTHORITY ||
    process.env.EPOCH_UPGRADE_AUTHORITY ||
    epochConfig.upgradeAuthority
);

export const PYTH_FEED_ID =
  process.env.NEXT_PUBLIC_PYTH_FEED_ID ||
  process.env.EPOCH_PYTH_FEED_ID ||
  epochConfig.pythFeed;

export const PYTH_RECEIVER_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_PYTH_RECEIVER ||
    process.env.EPOCH_PYTH_RECEIVER ||
    epochConfig.pythReceiver
);

export {
  CENTER_TICK,
  F_SCALE,
  K_TICKS,
  PRICE_TICK,
  RING_SIZE,
} from "@epoch/sdk";

/**
 * Deployment-level accounts can be pinned via env (NEXT_PUBLIC_* in the
 * browser, EPOCH_* in scripts); otherwise they are derived from PROGRAM_ID.
 * A pinned address has no known bump, so 255 is returned as a placeholder.
 *
 * Env vars must be read with literal `process.env.NAME` expressions: Next.js
 * only inlines NEXT_PUBLIC_* values into the browser bundle when written that way.
 */
function pinnedOr(
  pinned: string | undefined,
  derive: () => [PublicKey, number]
): [PublicKey, number] {
  return pinned ? [new PublicKey(pinned), 255] : derive();
}

export function getMarketPda(): [PublicKey, number] {
  return pinnedOr(
    process.env.NEXT_PUBLIC_MARKET_ADDRESS || process.env.EPOCH_MARKET_ADDRESS,
    () => findMarketPda(PROGRAM_ID)
  );
}

export function getBatchPda(ringIndex: number): [PublicKey, number] {
  return findBatchPda(PROGRAM_ID, ringIndex);
}

export function getUserPda(owner: PublicKey): [PublicKey, number] {
  return findUserPda(PROGRAM_ID, owner);
}

export function getVaultAuthorityPda(): [PublicKey, number] {
  return pinnedOr(
    process.env.NEXT_PUBLIC_VAULT_AUTHORITY_ADDRESS ||
      process.env.EPOCH_VAULT_AUTHORITY_ADDRESS,
    () => findVaultAuthorityPda(PROGRAM_ID)
  );
}

export function getVaultUserPda(): [PublicKey, number] {
  return pinnedOr(
    process.env.NEXT_PUBLIC_VAULT_USER_ADDRESS ||
      process.env.EPOCH_VAULT_USER_ADDRESS,
    () => findUserPda(PROGRAM_ID, getVaultAuthorityPda()[0])
  );
}

export function getQuoteMintPda(): [PublicKey, number] {
  return pinnedOr(
    process.env.NEXT_PUBLIC_MINT_ADDRESS || process.env.EPOCH_MINT_ADDRESS,
    () => findQuoteMintPda(PROGRAM_ID)
  );
}

export function getCollateralVaultPda(): [PublicKey, number] {
  return pinnedOr(
    process.env.NEXT_PUBLIC_VAULT_ADDRESS || process.env.EPOCH_VAULT_ADDRESS,
    () => findCollateralVaultPda(PROGRAM_ID)
  );
}
