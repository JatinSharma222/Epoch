import { describe, expect, it } from "bun:test";
import * as fs from "fs";
import * as path from "path";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  CENTER_TICK,
  DEFAULT_PROGRAM_ID,
  EPOCH_IDL,
  F_SCALE,
  K_TICKS,
  MAX_ORDERS,
  PRICE_TICK,
  RING_SIZE,
  findBatchPda,
  findCollateralVaultPda,
  findMarketPda,
  findQuoteMintPda,
  findVaultAuthorityPda,
  findVaultUserPda,
  ringIndexForBatch,
} from "./index";

const repoRoot = path.resolve(__dirname, "../../..");
const deployed = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "epoch.config.json"), "utf-8")
);

describe("PDA derivation matches the v1 devnet deployment", () => {
  const programId = new PublicKey(deployed.programId);

  it("uses the deployed program ID as the IDL default", () => {
    expect(DEFAULT_PROGRAM_ID.toBase58()).toBe(deployed.programId);
  });

  it.each([
    ["market", findMarketPda, deployed.market],
    ["collateral vault", findCollateralVaultPda, deployed.collateralVault],
    ["quote mint", findQuoteMintPda, deployed.quoteMint],
    ["vault authority", findVaultAuthorityPda, deployed.vaultAuthority],
    ["vault user", findVaultUserPda, deployed.vaultUser],
  ])("derives the %s address", (_name, derive, expected) => {
    expect(derive(programId)[0].toBase58()).toBe(expected);
  });

  it("derives a distinct batch PDA for every ring slot", () => {
    const batches = Array.from({ length: RING_SIZE }, (_, r) =>
      findBatchPda(programId, r)[0].toBase58()
    );
    expect(new Set(batches).size).toBe(RING_SIZE);
  });

  it("rejects out-of-range ring indices", () => {
    expect(() => findBatchPda(programId, RING_SIZE)).toThrow(RangeError);
    expect(() => findBatchPda(programId, -1)).toThrow(RangeError);
  });

  it("depends on the program ID", () => {
    const other = Keypair.generate().publicKey;
    expect(findMarketPda(other)[0].equals(findMarketPda(programId)[0])).toBe(
      false
    );
  });

  it("maps batch IDs onto ring slots", () => {
    expect(ringIndexForBatch(0)).toBe(0);
    expect(ringIndexForBatch(RING_SIZE + 3)).toBe(3);
  });
});

describe("constants match programs/epoch/src/state/constants.rs", () => {
  const rust = fs.readFileSync(
    path.join(repoRoot, "programs/epoch/src/state/constants.rs"),
    "utf-8"
  );
  const rustConst = (name: string): number => {
    const m = rust.match(new RegExp(`pub const ${name}: \\w+ = ([0-9_]+);`));
    if (!m) throw new Error(`${name} not found in constants.rs`);
    return Number(m[1].replace(/_/g, ""));
  };

  it.each([
    ["K_TICKS", K_TICKS],
    ["MAX_ORDERS", MAX_ORDERS],
    ["PRICE_TICK", PRICE_TICK],
    ["RING_SIZE", RING_SIZE],
    ["F_SCALE", F_SCALE],
  ])("%s", (name, value) => {
    expect(value).toBe(rustConst(name));
  });

  it("CENTER_TICK is the middle tick", () => {
    expect(CENTER_TICK).toBe(50);
  });
});

describe("IDL", () => {
  it("includes the feature-gated instructions", () => {
    // The JSON IDL keeps the program's snake_case names.
    const names = EPOCH_IDL.instructions.map((ix) => ix.name as string);
    expect(names).toContain("faucet");
    expect(names).toContain("post_price");
  });
});
