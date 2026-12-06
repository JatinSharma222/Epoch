import { AnchorProvider, Program, Provider } from "@coral-xyz/anchor";
import type { IdlAccounts } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import idlJson from "./idl/epoch.json";
import type { Epoch } from "./idl/epoch";

export type { Epoch };
export type EpochProgram = Program<Epoch>;

export type MarketAccount = IdlAccounts<Epoch>["market"];
export type BatchAccount = IdlAccounts<Epoch>["batch"];
export type UserAccount = IdlAccounts<Epoch>["userAccount"];

/** The generated IDL (all program features). */
export const EPOCH_IDL = idlJson as Epoch;

/** Program ID the IDL was generated for (the v1 devnet deployment). */
export const DEFAULT_PROGRAM_ID = new PublicKey(EPOCH_IDL.address);

/**
 * Typed Anchor client for the Epoch program.
 *
 * Pass `programId` to target a different deployment (e.g. localnet); the IDL's
 * embedded address is overridden so instructions and account fetches go to it.
 */
export function createEpochProgram(
  provider: Provider | AnchorProvider,
  programId: PublicKey = DEFAULT_PROGRAM_ID
): EpochProgram {
  const idl = programId.equals(DEFAULT_PROGRAM_ID)
    ? EPOCH_IDL
    : ({ ...EPOCH_IDL, address: programId.toBase58() } as Epoch);
  return new Program<Epoch>(idl, provider);
}
