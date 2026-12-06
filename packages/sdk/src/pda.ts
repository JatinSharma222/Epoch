import { PublicKey } from "@solana/web3.js";
import { RING_SIZE, SEEDS } from "./constants";

/**
 * PDA derivation for every account the Epoch program owns. Each helper takes
 * the program ID explicitly so callers targeting localnet or a redeployment
 * derive addresses for the right program.
 */

const seed = (s: string) => Buffer.from(s);

export function findMarketPda(programId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([seed(SEEDS.market)], programId);
}

export function findBatchPda(
  programId: PublicKey,
  ringIndex: number
): [PublicKey, number] {
  if (!Number.isInteger(ringIndex) || ringIndex < 0 || ringIndex >= RING_SIZE) {
    throw new RangeError(
      `ringIndex must be an integer in [0, ${RING_SIZE}), got ${ringIndex}`
    );
  }
  return PublicKey.findProgramAddressSync(
    [seed(SEEDS.batch), Buffer.from([ringIndex])],
    programId
  );
}

/** Ring slot a given batch ID lives in. */
export function ringIndexForBatch(batchId: number): number {
  return batchId % RING_SIZE;
}

export function findUserPda(
  programId: PublicKey,
  owner: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [seed(SEEDS.user), owner.toBuffer()],
    programId
  );
}

export function findVaultAuthorityPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([seed(SEEDS.vault)], programId);
}

/** The backstop vault's trading account: a user account owned by the vault PDA. */
export function findVaultUserPda(programId: PublicKey): [PublicKey, number] {
  const [vaultAuthority] = findVaultAuthorityPda(programId);
  return findUserPda(programId, vaultAuthority);
}

export function findQuoteMintPda(programId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([seed(SEEDS.quoteMint)], programId);
}

export function findCollateralVaultPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [seed(SEEDS.collateralVault)],
    programId
  );
}

export function findMintAuthorityPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [seed(SEEDS.mintAuthority)],
    programId
  );
}

/** Per-recipient faucet cooldown record (devnet-faucet builds only). */
export function findFaucetRecordPda(
  programId: PublicKey,
  recipient: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [seed(SEEDS.faucet), recipient.toBuffer()],
    programId
  );
}

/** Authority-oracle price account (authority-oracle builds only). */
export function findOraclePda(
  programId: PublicKey,
  market: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [seed(SEEDS.oracle), market.toBuffer()],
    programId
  );
}
