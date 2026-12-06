#!/usr/bin/env bun
/**
 * Epoch Permissionless Keeper CLI
 *
 * Runs the slot loop, oracle price fetching, clearing, and paged settlement.
 */

import { PublicKey } from "@solana/web3.js";
import { EpochKeeper } from "./keeper";
import { KeeperConfig } from "./types";

import * as fs from "fs";
import * as path from "path";

let defaultProgramId = "ER8SSfvp7roW6asG429Uv3mHY1aEd1jxGBdigLu27284";
try {
  const keeperIdlPath = path.resolve(__dirname, "./epoch_idl.json");
  if (fs.existsSync(keeperIdlPath)) {
    const rawIdl = JSON.parse(fs.readFileSync(keeperIdlPath, "utf-8"));
    if (rawIdl.address) defaultProgramId = rawIdl.address;
  }
  const configPath = path.resolve(__dirname, "../../epoch.config.json");
  if (fs.existsSync(configPath)) {
    const raw = JSON.parse(fs.readFileSync(configPath, "utf-8"));
    if (raw.programId) defaultProgramId = raw.programId;
  }
} catch {}

let rpcUrl = process.env.EPOCH_RPC_URL || "https://api.devnet.solana.com";
if (process.argv.includes("--local") || process.argv.includes("--localnet")) {
  rpcUrl = "http://127.0.0.1:8899";
}
const rpcIdx = process.argv.indexOf("--rpc");
if (rpcIdx !== -1 && process.argv[rpcIdx + 1]) {
  rpcUrl = process.argv[rpcIdx + 1];
}
const wsUrl = process.env.EPOCH_WS_URL;
const programIdStr = process.env.EPOCH_PROGRAM_ID || defaultProgramId;
const keypairPath =
  process.env.EPOCH_KEEPER_KEYPAIR_PATH || process.env.EPOCH_KEEPER_KEYPAIR;
const databaseUrl = process.env.EPOCH_DATABASE_URL;

const isOnce = process.argv.includes("--once");
const oracleMode: "pyth" | "authority" =
  process.argv.includes("--authority") ||
  process.env.EPOCH_ORACLE_MODE === "authority"
    ? "authority"
    : "pyth";
const pollIntervalMs = parseInt(
  process.env.EPOCH_KEEPER_INTERVAL_MS || "1000",
  10
);

const config: KeeperConfig = {
  rpcUrl,
  wsUrl,
  programId: new PublicKey(programIdStr),
  keypairPath,
  databaseUrl,
  commitment: "confirmed",
  pollIntervalMs,
  pageSize: 10,
  oracleMode,
  network: rpcUrl.includes("devnet")
    ? "devnet"
    : rpcUrl.includes("localhost") || rpcUrl.includes("127.0.0.1")
    ? "localnet"
    : "mainnet",
};

async function main() {
  console.log("=== Epoch Permissionless Keeper v1 ===");
  console.log(`RPC URL:     ${config.rpcUrl}`);
  console.log(`Program ID:  ${config.programId.toBase58()}`);
  console.log(`Oracle Mode: ${config.oracleMode} [CONFIGURED]`);
  console.log(`Network:     ${config.network} [SOURCED]`);
  console.log(
    `Mode:        ${isOnce ? "Single Tick (--once)" : "Continuous Loop"}`
  );
  console.log("======================================");

  const keeper = new EpochKeeper(config);

  if (isOnce) {
    console.log("[keeper] Executing single tick...");
    const res = await keeper.tick();
    console.log(
      `[keeper] Tick complete: slot=${res.currentSlot}, cleared=${res.clearedCount}, settled_pages=${res.settledCount}, vault_quotes=${res.vaultQuotesCount}, liquidated=${res.liquidatedCount}`
    );
    process.exit(0);
  } else {
    await keeper.start();

    const shutdown = () => {
      console.log("\n[keeper] Shutting down gracefully...");
      keeper.stop();
      process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  }
}

main().catch((err) => {
  console.error("[keeper] Fatal error:", err);
  process.exit(1);
});
