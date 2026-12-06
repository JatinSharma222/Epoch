import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  ComputeBudgetProgram,
  sendAndConfirmTransaction,
  Blockhash,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import * as fs from "fs";
import * as path from "path";
import { KeeperConfig, BatchSummary, TxLogEntry, VaultStatus } from "./types";
import { KeeperLogger } from "./logger";
import { PythOracleService } from "./oracle";
import { AuthorityOracleService } from "./authority_oracle";
import idl from "./epoch_idl.json";
import type { Epoch } from "./epoch_types";

type MarketAccount = anchor.IdlAccounts<Epoch>["market"];
type BatchAccount = anchor.IdlAccounts<Epoch>["batch"];
type UserAccountData = anchor.IdlAccounts<Epoch>["userAccount"];
type ProgramUserAccount = anchor.ProgramAccount<UserAccountData>;

// ─── Constants ───────────────────────────────────────────────────────────────
const RING_SIZE = 8;
const BLOCKHASH_REFRESH_MS = 10_000;
const HEALTH_LOG_INTERVAL_MS = 30_000;
const BALANCE_CHECK_INTERVAL_MS = 60_000;
const LOW_BALANCE_WARN_SOL = 3.0;
const LOW_BALANCE_STOP_SOL = 0.5;

// ─── Compute Unit & Priority Fee Calibration ────────────────────────────────
// CU limits calibrated to measured execution + 40-50% margin:
const CU_LIMIT_CLEAR_AND_SETTLE = 130_000; // measured ~60k-95k CU with Pyth post
const CU_LIMIT_CLEAR_STANDALONE = 130_000; // measured ~50k-85k CU with Pyth post
const CU_LIMIT_SETTLE_STANDALONE = 60_000; // measured ~20k-40k CU
const CU_LIMIT_VAULT_QUOTE = 60_000; // measured ~21k CU
const CU_LIMIT_EXPIRE_RELEASE = 50_000; // measured ~7k-11k CU
const CU_LIMIT_LIQUIDATE = 80_000; // measured ~40k CU
const CU_LIMIT_ORACLE_CADENCE = 80_000; // measured ~35k-50k CU

// Default priority fee: 10,000 micro-lamports (10x reduction from 100,000).
// At 130,000 CU: 130,000 * 10,000 / 1e6 = 1,300 lamports (0.0000013 SOL).
// Prevents priority fee drain (formerly 40,000 lamports/tx = 100k microLamports * 400k CU).
const DEFAULT_PRIORITY_FEE_MICRO_LAMPORTS = 10_000;

/**
 * Derives the WebSocket URL from an RPC URL.
 * Automatically maps standard localnet JSON-RPC port (8899) to the PubSub WebSocket port (8900).
 */
export function deriveWsUrl(rpcUrl: string, explicitWsUrl?: string): string {
  if (explicitWsUrl) return explicitWsUrl;
  let ws = rpcUrl
    .replace(/^https:\/\//, "wss://")
    .replace(/^http:\/\//, "ws://");
  // If localnet default port 8899 is targeted, map to Solana PubSub port 8900
  if (ws.includes(":8899")) {
    ws = ws.replace(":8899", ":8900");
  }
  return ws;
}

export class EpochKeeper {
  public config: KeeperConfig;
  public connection: Connection;
  public keypair: Keypair;
  public wallet: anchor.Wallet;
  public provider: anchor.AnchorProvider;
  public program: anchor.Program<Epoch>;
  public logger: KeeperLogger;
  public oracle: PythOracleService | AuthorityOracleService;

  public marketPda: PublicKey;
  public marketBump: number;
  public vaultAuthority: PublicKey;
  public vaultUser: PublicKey;

  // ─── State ───────────────────────────────────────────────────────────────
  private isRunning: boolean = false;
  private clearSettleTimeout: NodeJS.Timeout | null = null;
  private vaultQuoteTimeout: NodeJS.Timeout | null = null;
  private oracleCadenceTimeout: NodeJS.Timeout | null = null;
  private _lastCadencePostMs: number = 0;
  public priorityFeeMicroLamports: number;
  private slotSubId: number | null = null;

  /** Locally tracked slot from slotSubscribe — updated by WebSocket, never fetched. */
  private _trackedSlot: number = 0;
  private _lastSlotUpdateTs: number = 0;
  private _resubscribePromise: Promise<void> | null = null;
  /** Tracked signatures for idempotency and lost confirmation recovery */
  private _trackedSignatures: Map<
    string,
    {
      submitSlot: number;
      blockhash: Blockhash;
      lastValidBlockHeight: number;
      kind?: string;
    }
  > = new Map();
  private _confirmedSignatures: Set<string> = new Set();
  /** Set of batch IDs the vault has already quoted into. Cleared when a batch passes close_slot. */
  private _quotedBatches: Set<number> = new Set();
  /** Cached recent blockhash + last-valid-block-height. */
  private _cachedBlockhash: {
    blockhash: Blockhash;
    lastValidBlockHeight: number;
  } | null = null;
  private _lastBlockhashFetchMs: number = 0;
  /** Balance tracking */
  private _lastBalanceSol: number = Infinity;
  private _lastBalanceCheckMs: number = 0;
  /** Health counters */
  private _stats = {
    vaultQuoteAttempts: 0,
    vaultQuoteSuccess: 0,
    vaultQuoteExpected: 0, // 6007/6008/6009/6010 — counted, not warned
    clearAttempts: 0,
    clearSuccess: 0,
    settleAttempts: 0,
    settleSuccess: 0,
    lastHealthLogMs: 0,
  };
  /** Guards against re-entrant ticks */
  private _clearSettleBusy = false;
  private _vaultQuoteBusy = false;
  /** Cached market to avoid redundant fetches within a single tick */
  private _cachedMarket: MarketAccount | null = null;
  private _cachedMarketTs: number = 0;
  private _lastMarketWarnTs: number = 0;
  private _lastLiqScanTs: number = 0;

  constructor(config: KeeperConfig, walletKeypair?: Keypair) {
    this.config = config;
    // Derive WebSocket URL from RPC URL if not explicitly set
    const wsEndpoint = deriveWsUrl(config.rpcUrl, config.wsUrl);
    this.connection = new Connection(config.rpcUrl, {
      commitment: config.commitment || "confirmed",
      wsEndpoint,
    });

    // Resolve keypair
    let keypair = walletKeypair;
    const defaultCliPath = path.join(
      process.env.HOME || "",
      ".config/solana/id.json"
    );
    const resolvedKeyPath =
      config.keypairPath ||
      (fs.existsSync(defaultCliPath) ? defaultCliPath : undefined);

    if (!keypair && resolvedKeyPath && fs.existsSync(resolvedKeyPath)) {
      try {
        const raw = fs.readFileSync(resolvedKeyPath, "utf-8");
        keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
      } catch (err) {
        console.warn(`[keeper] Failed to load keypair from file:`, err);
      }
    }
    if (!keypair) {
      keypair = Keypair.generate();
    }

    this.keypair = keypair;
    this.wallet = new anchor.Wallet(keypair);
    this.provider = new anchor.AnchorProvider(this.connection, this.wallet, {
      commitment: config.commitment || "confirmed",
      preflightCommitment: config.commitment || "confirmed",
    });

    this.program = new anchor.Program<Epoch>(idl as Epoch, this.provider);

    this.logger = new KeeperLogger(config.logFilePath);

    const [marketPda, marketBump] = PublicKey.findProgramAddressSync(
      [Buffer.from("market")],
      config.programId
    );
    this.marketPda = marketPda;
    this.marketBump = marketBump;

    const [vaultAuthority] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault")],
      config.programId
    );
    this.vaultAuthority = vaultAuthority;

    const [vaultUser] = PublicKey.findProgramAddressSync(
      [Buffer.from("user"), vaultAuthority.toBuffer()],
      config.programId
    );
    this.vaultUser = vaultUser;

    const oracleMode =
      config.oracleMode ||
      (process.env.EPOCH_ORACLE_MODE === "authority" ? "authority" : "pyth");

    if (oracleMode === "authority") {
      this.oracle = new AuthorityOracleService(
        this.connection,
        this.marketPda,
        this.program
      );
    } else {
      this.oracle = new PythOracleService(this.connection, config.oracleFeedId);
    }

    this.priorityFeeMicroLamports = parseInt(
      process.env.EPOCH_PRIORITY_FEE_MICRO_LAMPORTS ||
        String(DEFAULT_PRIORITY_FEE_MICRO_LAMPORTS),
      10
    );
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  public getBatchPda(ringIndex: number): PublicKey {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("batch"), Buffer.from([ringIndex])],
      this.config.programId
    )[0];
  }

  /** The locally tracked slot from WebSocket slotSubscribe. */
  public get trackedSlot(): number {
    return this._trackedSlot;
  }

  public get lastSlotUpdateTs(): number {
    return this._lastSlotUpdateTs;
  }

  public get confirmedSignatures(): Set<string> {
    return this._confirmedSignatures;
  }

  public get trackedSignatures(): Map<
    string,
    {
      submitSlot: number;
      blockhash: Blockhash;
      lastValidBlockHeight: number;
      kind?: string;
    }
  > {
    return this._trackedSignatures;
  }

  /**
   * Resolves the current slot with a slot freshness watchdog.
   * If WebSocket updates have lagged > 2500ms, falls back to HTTP getSlot("processed"),
   * updates tracked state, and triggers an asynchronous WebSocket re-subscription.
   */
  public async getCurrentSlot(): Promise<number> {
    const now = Date.now();
    const isStale =
      !this._trackedSlot ||
      (this._lastSlotUpdateTs > 0 && now - this._lastSlotUpdateTs > 2500);

    if (isStale) {
      const elapsed =
        this._lastSlotUpdateTs > 0 ? now - this._lastSlotUpdateTs : Infinity;
      try {
        const slot = await this.executeWithBackoff(() =>
          this.connection.getSlot("processed")
        );
        this._trackedSlot = slot;
        this._lastSlotUpdateTs = Date.now();
        this.logger.warn(
          `[keeper] Slot freshness watchdog: WebSocket slot stale (${
            elapsed === Infinity ? "uninitialized" : `${elapsed}ms`
          } > 2500ms). Polled slot ${slot} via HTTP processed.`
        );
        this.resubscribeWebSocket().catch((err) => {
          this.logger.warn("[keeper] Async resubscription failed:", err);
        });
      } catch (err: any) {
        this.logger.warn(
          `[keeper] Failed to poll fallback slot via HTTP: ${
            err?.message || err
          }`
        );
      }
    }

    return this._trackedSlot;
  }

  /**
   * Executes an asynchronous operation with exponential backoff on HTTP 429 rate limit errors.
   */
  public async executeWithBackoff<T>(
    fn: () => Promise<T>,
    maxRetries: number = 4,
    baseDelayMs: number = 500
  ): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        return await fn();
      } catch (err: any) {
        attempt++;
        const errStr = String(err?.message || err);
        const is429 =
          errStr.includes("429") ||
          errStr.includes("Too Many Requests") ||
          err?.status === 429 ||
          errStr.includes("rate limit");

        if (is429 && attempt <= maxRetries) {
          const jitter = Math.floor(Math.random() * 200);
          const delayMs = Math.min(
            baseDelayMs * Math.pow(2, attempt - 1) + jitter,
            8000
          );
          this.logger.warn(
            `[keeper] HTTP 429 rate limit encountered. Backing off ${delayMs}ms (attempt ${attempt}/${maxRetries})...`
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }
        throw err;
      }
    }
  }

  /**
   * Unsubscribes stale WebSocket subscription and registers a fresh onSlotChange listener.
   */
  public async resubscribeWebSocket(): Promise<void> {
    if (this._resubscribePromise) return this._resubscribePromise;
    this._resubscribePromise = (async () => {
      try {
        if (this.slotSubId !== null) {
          try {
            await this.connection.removeSlotChangeListener(this.slotSubId);
          } catch {}
          this.slotSubId = null;
        }
        this.slotSubId = this.connection.onSlotChange((slotInfo) => {
          this._trackedSlot = slotInfo.slot;
          this._lastSlotUpdateTs = Date.now();
        });
        this.logger.info(
          `[keeper] Resubscribed to onSlotChange (new subId=${this.slotSubId}) [MEASURED]`
        );
      } catch (err: any) {
        this.logger.warn(
          "[keeper] Failed to resubscribe via WebSocket:",
          err?.message || err
        );
      } finally {
        this._resubscribePromise = null;
      }
    })();
    return this._resubscribePromise;
  }

  /**
   * Fetches on-chain Market configuration account with a 2 s cache.
   */
  public async getMarket(): Promise<any> {
    const now = Date.now();
    if (this._cachedMarket && now - this._cachedMarketTs < 2000) {
      return this._cachedMarket;
    }
    try {
      this._cachedMarket = await this.executeWithBackoff(() =>
        this.program.account.market.fetchNullable(this.marketPda)
      );
      this._cachedMarketTs = now;
      return this._cachedMarket;
    } catch {
      return null;
    }
  }

  /** Invalidate cached market (forces refetch on next access). */
  public invalidateMarketCache(): void {
    this._cachedMarketTs = 0;
  }

  public getVaultAuthority(): PublicKey {
    return this.vaultAuthority;
  }

  public getVaultUser(): PublicKey {
    return this.vaultUser;
  }

  /**
   * Queries on-chain Backstop Vault UserAccount state.
   */
  public async getVaultStatus(): Promise<VaultStatus | null> {
    try {
      const user = await this.program.account.userAccount.fetch(this.vaultUser);
      const market = await this.getMarket();
      const oraclePrice = market ? market.lastOraclePrice.toNumber() : 0;
      const basePos = user.basePosition.toNumber();
      const quotePos = Number(user.quotePosition.toString());
      const collateral = user.collateral.toNumber();
      const fundingSnapshot = Number(user.fundingSnapshot.toString());
      const fundingIndex = market ? Number(market.fundingIndex.toString()) : 0;
      const delta = fundingIndex - fundingSnapshot;
      const pendingFunding = Math.floor((basePos * delta) / 1_000_000_000);
      const posVal = Math.floor((basePos * oraclePrice) / 1000);
      const pnl = quotePos + posVal - pendingFunding;
      const equity = collateral + pnl;

      return {
        vaultAuthority: this.vaultAuthority,
        vaultUser: this.vaultUser,
        inventoryLots: basePos,
        collateralMicroUsdc: collateral,
        quotePositionMicroUsdc: user.quotePosition.toString(),
        pnlMicroUsdc: pnl,
        equityMicroUsdc: equity,
        activeOrders: user.activeOrders,
      };
    } catch {
      return null;
    }
  }

  // ─── Cached Blockhash ────────────────────────────────────────────────────

  /**
   * Returns a recent blockhash, refreshing the cache every ~10 s.
   */
  private async getBlockhash(): Promise<{
    blockhash: Blockhash;
    lastValidBlockHeight: number;
  }> {
    const now = Date.now();
    if (
      this._cachedBlockhash &&
      now - this._lastBlockhashFetchMs < BLOCKHASH_REFRESH_MS
    ) {
      return this._cachedBlockhash;
    }
    this._cachedBlockhash = await this.executeWithBackoff(() =>
      this.connection.getLatestBlockhash("confirmed")
    );
    this._lastBlockhashFetchMs = now;
    return this._cachedBlockhash;
  }

  /**
   * Signs and sends a Transaction using cached blockhash and explicit signature tracking.
   * If confirmation throws a timeout or socket hangup, recovers on-chain status before re-signing.
   */
  private async sendTx(tx: Transaction, kind?: string): Promise<string> {
    const { blockhash, lastValidBlockHeight } = await this.getBlockhash();
    tx.recentBlockhash = blockhash;
    tx.feePayer = this.keypair.publicKey;

    // Explicitly sign with keypair to capture deterministic transaction signature
    tx.sign(this.keypair);
    const rawTx = tx.serialize();
    const sig = anchor.utils.bytes.bs58.encode(tx.signature!);

    this._trackedSignatures.set(sig, {
      submitSlot: this._trackedSlot,
      blockhash,
      lastValidBlockHeight,
      kind,
    });

    try {
      await this.executeWithBackoff(async () => {
        await this.connection.sendRawTransaction(rawTx, {
          skipPreflight: true,
          preflightCommitment: "confirmed",
        });
      });

      await this.confirmWithStatusRecovery(sig, lastValidBlockHeight);
      this._confirmedSignatures.add(sig);
      return sig;
    } catch (err: any) {
      // Check if signature landed despite timeout/network error
      const isLanded = await this.recoverLostConfirmation(
        sig,
        lastValidBlockHeight
      );
      if (isLanded) {
        this.logger.info(
          `[recovery] Recovered unconfirmed transaction ${sig} — confirmed on-chain [MEASURED]`
        );
        this._confirmedSignatures.add(sig);
        return sig;
      }
      throw err;
    }
  }

  public async confirmWithStatusRecovery(
    signature: string,
    lastValidBlockHeight: number,
    timeoutMs: number = 30_000
  ): Promise<boolean> {
    const startMs = Date.now();
    while (Date.now() - startMs < timeoutMs) {
      try {
        const statuses = await this.executeWithBackoff(async () => {
          return await this.connection.getSignatureStatuses([signature]);
        });
        const status = statuses?.value?.[0];
        if (status) {
          if (status.err) {
            throw new Error(
              `Transaction ${signature} failed on-chain: ${JSON.stringify(
                status.err
              )}`
            );
          }
          if (
            status.confirmationStatus === "confirmed" ||
            status.confirmationStatus === "finalized"
          ) {
            return true;
          }
        }
      } catch (err: any) {
        if (err.message && err.message.includes("failed on-chain")) {
          throw err;
        }
      }

      // Check block height expiration
      try {
        const currentBlockHeight = await this.executeWithBackoff(() =>
          this.connection.getBlockHeight("confirmed")
        );
        if (currentBlockHeight > lastValidBlockHeight) {
          throw new Error(
            `Transaction ${signature} expired: current block height ${currentBlockHeight} > ${lastValidBlockHeight}`
          );
        }
      } catch (bhErr: any) {
        if (bhErr.message && bhErr.message.includes("expired")) throw bhErr;
      }

      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(
      `Transaction ${signature} confirmation timeout after ${timeoutMs}ms`
    );
  }

  public async recoverLostConfirmation(
    signature: string,
    lastValidBlockHeight: number
  ): Promise<boolean> {
    try {
      const statuses = await this.executeWithBackoff(async () => {
        return await this.connection.getSignatureStatuses([signature]);
      });
      const status = statuses?.value?.[0];
      if (status && !status.err) {
        if (
          status.confirmationStatus === "confirmed" ||
          status.confirmationStatus === "finalized"
        ) {
          return true;
        }
      }

      // If status is not yet available, poll while block height remains valid
      let currentHeight = await this.executeWithBackoff(() =>
        this.connection.getBlockHeight("confirmed")
      );
      let attempts = 0;
      while (currentHeight <= lastValidBlockHeight && attempts < 5) {
        await new Promise((r) => setTimeout(r, 1000));
        attempts++;
        const check = await this.executeWithBackoff(async () => {
          return await this.connection.getSignatureStatuses([signature]);
        });
        const st = check?.value?.[0];
        if (
          st &&
          !st.err &&
          (st.confirmationStatus === "confirmed" ||
            st.confirmationStatus === "finalized")
        ) {
          return true;
        }
        currentHeight = await this.executeWithBackoff(() =>
          this.connection.getBlockHeight("confirmed")
        );
      }
    } catch {
      // Fallback
    }
    return false;
  }

  // ─── Balance Guard ───────────────────────────────────────────────────────

  /**
   * Checks keeper SOL balance. Returns true if quoting is allowed.
   */
  private async checkBalance(): Promise<boolean> {
    const now = Date.now();
    if (
      now - this._lastBalanceCheckMs < BALANCE_CHECK_INTERVAL_MS &&
      this._lastBalanceSol !== Infinity
    ) {
      return this._lastBalanceSol >= LOW_BALANCE_STOP_SOL;
    }
    try {
      const lamports = await this.executeWithBackoff(() =>
        this.connection.getBalance(this.keypair.publicKey)
      );
      this._lastBalanceSol = lamports / LAMPORTS_PER_SOL;
      this._lastBalanceCheckMs = now;

      if (this._lastBalanceSol < LOW_BALANCE_STOP_SOL) {
        this.logger.error(
          `[keeper] CRITICAL: Balance ${this._lastBalanceSol.toFixed(
            4
          )} SOL < ${LOW_BALANCE_STOP_SOL} SOL. Vault quoting STOPPED.`
        );
        return false;
      }
      if (this._lastBalanceSol < LOW_BALANCE_WARN_SOL) {
        this.logger.warn(
          `[keeper] WARNING: Balance ${this._lastBalanceSol.toFixed(
            4
          )} SOL < ${LOW_BALANCE_WARN_SOL} SOL. Fund the keeper wallet.`
        );
      }
      return true;
    } catch {
      return this._lastBalanceSol >= LOW_BALANCE_STOP_SOL;
    }
  }

  // ─── Health Logging ──────────────────────────────────────────────────────

  private logHealth(): void {
    const now = Date.now();
    if (now - this._stats.lastHealthLogMs < HEALTH_LOG_INTERVAL_MS) return;
    this._stats.lastHealthLogMs = now;

    const totalVQ = this._stats.vaultQuoteAttempts;
    const successVQ = this._stats.vaultQuoteSuccess;
    const expectedVQ = this._stats.vaultQuoteExpected;
    const rate = totalVQ > 0 ? ((successVQ / totalVQ) * 100).toFixed(1) : "N/A";

    const status =
      this._lastBalanceSol < LOW_BALANCE_STOP_SOL
        ? "CRITICAL"
        : this._lastBalanceSol < LOW_BALANCE_WARN_SOL
        ? "DEGRADED"
        : "HEALTHY";

    this.logger.logHealth({
      timestamp: new Date().toISOString(),
      slot: this._trackedSlot,
      keeperBalanceSol: this._lastBalanceSol,
      status,
      details: `vq_attempts=${totalVQ} vq_ok=${successVQ} vq_expected=${expectedVQ} vq_rate=${rate}% clears=${this._stats.clearSuccess}/${this._stats.clearAttempts} settles=${this._stats.settleSuccess}/${this._stats.settleAttempts} quoted_batches_cached=${this._quotedBatches.size}`,
    });

    this.logger.info(
      `[health] slot=${this._trackedSlot} bal=${this._lastBalanceSol.toFixed(
        3
      )}SOL vq=${successVQ}/${totalVQ}(${rate}%) expected=${expectedVQ} clears=${
        this._stats.clearSuccess
      } settles=${this._stats.settleSuccess} status=${status} [MEASURED]`
    );
  }

  // ─── Batch Summaries (single fetchMultiple per tick) ─────────────────────

  /**
   * Scans all 8 ring batch accounts in a single RPC call and returns structured summaries.
   */
  public async getBatchSummaries(): Promise<BatchSummary[]> {
    const market = await this.getMarket();
    if (!market) {
      return [];
    }
    const batchSlots = market.params.batchSlots;
    const startSlot = market.startSlot.toNumber();
    const summaries: BatchSummary[] = [];

    const statusNames = ["EMPTY", "OPEN", "CLEARED", "VOID", "SETTLED"];
    const batchPdas = Array.from({ length: RING_SIZE }, (_, r) =>
      this.getBatchPda(r)
    );

    try {
      const batches = await this.executeWithBackoff(() =>
        this.program.account.batch.fetchMultiple(batchPdas)
      );
      for (let r = 0; r < RING_SIZE; r++) {
        const batch = batches[r];
        if (!batch) continue;
        const batchId = batch.batchId.toNumber();
        const closeSlot = startSlot + (batchId + 1) * batchSlots;

        summaries.push({
          ringIndex: r,
          batchId,
          status: batch.status,
          statusName: statusNames[batch.status] || "UNKNOWN",
          numOrders: batch.numOrders,
          settledOrders: batch.settledOrders,
          closeSlot,
          matchedLots: batch.matchedLots.toNumber(),
          clearingPrice: batch.clearingPrice.toNumber(),
        });
      }
    } catch {
      // Transient RPC error
    }
    return summaries;
  }

  /**
   * On keeper boot, inspects on-chain market (`next_batch_to_clear`) and 8 ring batch states
   * directly from RPC to reconcile state before issuing transactions.
   */
  public async reconcileBootState(): Promise<{
    nextBatchToClear: number;
    openBatches: number[];
    staleBatches: number[];
    clearedBatches: number[];
  }> {
    this.logger.info(
      "[boot] Reconciling on-chain market & ring batch states directly from RPC..."
    );
    const market = await this.executeWithBackoff(() =>
      this.program.account.market.fetch(this.marketPda)
    );
    const nextBatchToClear = market.nextBatchToClear.toNumber();
    const startSlot = market.startSlot.toNumber();
    const batchSlots = market.params.batchSlots;
    const currentSlot = await this.getCurrentSlot();

    const batchPdas = Array.from({ length: RING_SIZE }, (_, r) =>
      this.getBatchPda(r)
    );
    const batches = await this.executeWithBackoff(() =>
      this.program.account.batch.fetchMultiple(batchPdas)
    );

    const openBatches: number[] = [];
    const staleBatches: number[] = [];
    const clearedBatches: number[] = [];

    for (let r = 0; r < RING_SIZE; r++) {
      const b = batches[r];
      if (!b) continue;
      const bId = b.batchId.toNumber();
      const closeSlot = startSlot + (bId + 1) * batchSlots;
      const maxClearDelay = market.params.maxClearDelaySlots || 20;

      if (b.status === 1) {
        // OPEN
        if (currentSlot > closeSlot + maxClearDelay) {
          staleBatches.push(bId);
        } else {
          openBatches.push(bId);
        }
      } else if (b.status === 2) {
        // CLEARED
        clearedBatches.push(bId);
      }

      // Reconcile quoted batches cache: if batch already has orders or passed close slot
      if (
        b.status !== 0 &&
        bId <= Math.floor((currentSlot - startSlot) / batchSlots)
      ) {
        this._quotedBatches.add(bId);
      }
    }

    this.logger.info(
      `[boot] On-chain state reconciled: nextBatchToClear=${nextBatchToClear}, open=[${openBatches}], stale=[${staleBatches}], cleared=[${clearedBatches}], currentSlot=${currentSlot} [MEASURED]`
    );

    return { nextBatchToClear, openBatches, staleBatches, clearedBatches };
  }

  // ─── Utility: is error "expected" (counted, not warned) ──────────────────

  private isExpectedError(errStr: string): boolean {
    return (
      errStr.includes("BatchClosed") ||
      errStr.includes("RingSlotBusy") ||
      errStr.includes("BatchTooFarAhead") ||
      errStr.includes("BatchInPast") ||
      errStr.includes("BatchNotOpen") ||
      errStr.includes("0x1777") || // 6007 RingSlotBusy
      errStr.includes("0x1778") || // 6008 BatchClosed
      errStr.includes("0x1779") || // 6009 BatchTooFarAhead
      errStr.includes("0x177a") || // 6010 BatchInPast
      errStr.includes('Custom":6007') ||
      errStr.includes('Custom":6008') ||
      errStr.includes('Custom":6009') ||
      errStr.includes('Custom":6010') ||
      errStr.includes("block height exceeded") ||
      errStr.includes("Blockhash not found")
    );
  }

  /** Extracts error string from any caught error. */
  private extractErrStr(err: any): string {
    const parts: string[] = [];
    if (err?.message) parts.push(err.message);
    if (err?.transactionMessage) parts.push(err.transactionMessage);
    if (Array.isArray(err?.logs)) parts.push(...err.logs);
    if (Array.isArray(err?.transactionLogs)) parts.push(...err.transactionLogs);
    if (parts.length === 0 && err) parts.push(String(err));
    return parts.join(" ");
  }

  // ─── Clear & Settle ──────────────────────────────────────────────────────

  /**
   * Bundles clear_batch + settle_users in ONE transaction when users fit one page.
   * Idempotent: returns cleanly if batch was already cleared or settled.
   */
  public async clearAndSettleBatch(
    batchId: number,
    ringIndex: number,
    maxPageUsers: number = 16
  ): Promise<{
    success: boolean;
    signature?: string;
    cu?: number;
    bundled: boolean;
    error?: string;
  }> {
    const batchPda = this.getBatchPda(ringIndex);
    const batch = await this.program.account.batch.fetch(batchPda);

    if (batch.status !== 1) {
      return { success: true, bundled: false };
    }

    // Collect distinct unsettled users
    const distinctUsers: PublicKey[] = [];
    const seenUsers = new Set<string>();

    for (let i = 0; i < batch.numOrders; i++) {
      const order = batch.orders[i];
      if (order.status !== 5 && order.status !== 3) {
        const userPdaStr = order.userPda.toBase58();
        if (!seenUsers.has(userPdaStr)) {
          seenUsers.add(userPdaStr);
          distinctUsers.push(order.userPda);
        }
      }
    }

    const market = await this.getMarket();
    const startSlot = market.startSlot.toNumber();
    const batchSlots = market.params.batchSlots;
    const closeSlot = startSlot + (batchId + 1) * batchSlots;

    const priceFeedAccount = await this.oracle.getPriceFeedAccount();
    const postIxs = await this.oracle.postPriceUpdateInstructions(this.wallet);

    this._stats.clearAttempts++;

    try {
      const clearIx = await this.program.methods
        .clearBatch(new anchor.BN(batchId), ringIndex)
        .accountsPartial({
          market: this.marketPda,
          batch: batchPda,
          priceUpdate: priceFeedAccount,
          cranker: this.wallet.publicKey,
        })
        .instruction();

      const settleIx = await this.program.methods
        .settleUsers(new anchor.BN(batchId), ringIndex)
        .accountsPartial({
          market: this.marketPda,
          batch: batchPda,
        })
        .remainingAccounts(
          distinctUsers.map((pubkey) => ({
            pubkey,
            isWritable: true,
            isSigner: false,
          }))
        )
        .instruction();

      const tx = new Transaction().add(
        ComputeBudgetProgram.setComputeUnitPrice({
          microLamports: this.priorityFeeMicroLamports,
        }),
        ComputeBudgetProgram.setComputeUnitLimit({
          units: CU_LIMIT_CLEAR_AND_SETTLE,
        }),
        ...postIxs,
        clearIx,
        settleIx
      );

      const submitSlot = this._trackedSlot;
      const txSig = await this.sendTx(tx);

      const txInfo = await this.connection.getTransaction(txSig, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });

      const landedSlot = Math.max(
        txInfo?.slot || this._trackedSlot,
        submitSlot
      );
      const cuConsumed = txInfo?.meta?.computeUnitsConsumed || 0;

      this._stats.clearSuccess++;
      this._stats.settleAttempts++;
      this._stats.settleSuccess++;

      this.logger.logTx({
        signature: txSig,
        kind: "clear_and_settle",
        source: "keeper",
        network: this.config.network || "devnet",
        submit_slot: submitSlot,
        landed_slot: landedSlot,
        cu_consumed: cuConsumed,
        success: true,
        error: null,
        created_at: new Date().toISOString(),
        batch_id: batchId,
        ring_index: ringIndex,
      });

      return { success: true, signature: txSig, cu: cuConsumed, bundled: true };
    } catch (err: any) {
      const errStr = this.extractErrStr(err);

      if (this.isExpectedError(errStr)) {
        this._stats.clearSuccess++;
        return { success: true, bundled: true };
      }

      this.logger.warn(
        `[keeper] clear_and_settle error for batch ${batchId}:`,
        errStr
      );
      // Fallback: try unbundled clearBatch
      const clearRes = await this.clearBatch(batchId, ringIndex);
      return { ...clearRes, bundled: false };
    }
  }

  /**
   * Clears an eligible OPEN batch whose close slot has passed.
   */
  public async clearBatch(
    batchId: number,
    ringIndex: number
  ): Promise<{
    success: boolean;
    signature?: string;
    cu?: number;
    error?: string;
  }> {
    const batchPda = this.getBatchPda(ringIndex);
    const batch = await this.program.account.batch.fetch(batchPda);

    if (batch.status !== 1) {
      return { success: true };
    }

    const market = await this.getMarket();
    const startSlot = market.startSlot.toNumber();
    const batchSlots = market.params.batchSlots;
    const closeSlot = startSlot + (batchId + 1) * batchSlots;

    const priceFeedAccount = await this.oracle.getPriceFeedAccount();
    const postIxs = await this.oracle.postPriceUpdateInstructions(this.wallet);

    this._stats.clearAttempts++;

    try {
      const ix = await this.program.methods
        .clearBatch(new anchor.BN(batchId), ringIndex)
        .accountsPartial({
          market: this.marketPda,
          batch: batchPda,
          priceUpdate: priceFeedAccount,
          cranker: this.wallet.publicKey,
        })
        .instruction();

      const tx = new Transaction().add(
        ComputeBudgetProgram.setComputeUnitPrice({
          microLamports: this.priorityFeeMicroLamports,
        }),
        ComputeBudgetProgram.setComputeUnitLimit({
          units: CU_LIMIT_CLEAR_STANDALONE,
        }),
        ...postIxs,
        ix
      );

      const submitSlot = this._trackedSlot;
      const txSig = await this.sendTx(tx);

      const txInfo = await this.connection.getTransaction(txSig, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });

      const landedSlot = Math.max(
        txInfo?.slot || this._trackedSlot,
        submitSlot
      );
      const cuConsumed = txInfo?.meta?.computeUnitsConsumed || 0;

      this._stats.clearSuccess++;

      this.logger.logTx({
        signature: txSig,
        kind: "clear_batch",
        source: "keeper",
        network: this.config.network || "devnet",
        submit_slot: submitSlot,
        landed_slot: landedSlot,
        cu_consumed: cuConsumed,
        success: true,
        error: null,
        created_at: new Date().toISOString(),
        batch_id: batchId,
        ring_index: ringIndex,
      });

      return { success: true, signature: txSig, cu: cuConsumed };
    } catch (err: any) {
      const errStr = this.extractErrStr(err);

      if (
        this.isExpectedError(errStr) ||
        errStr.includes("BatchNotOpen") ||
        errStr.includes("BatchIdMismatch") ||
        errStr.includes("AlreadyProcessed")
      ) {
        this._stats.clearSuccess++;
        return { success: true };
      }

      this.logger.warn(
        `[keeper] clear_batch error for batch ${batchId}:`,
        errStr
      );
      return { success: false, error: errStr };
    }
  }

  /**
   * Settles users for a CLEARED or VOID batch in pages.
   */
  public async settleUsers(
    batchId: number,
    ringIndex: number,
    pageSize: number = 10
  ): Promise<{ settledPages: number; totalCu: number }> {
    const batchPda = this.getBatchPda(ringIndex);
    const batch = await this.program.account.batch.fetch(batchPda);

    if (batch.status !== 2 && batch.status !== 3) {
      return { settledPages: 0, totalCu: 0 };
    }

    if (batch.settledOrders >= batch.numOrders) {
      return { settledPages: 0, totalCu: 0 };
    }

    const unsettledUsers: PublicKey[] = [];
    const seenUsers = new Set<string>();

    for (let i = 0; i < batch.numOrders; i++) {
      const order = batch.orders[i];
      if (order.status !== 5 && order.status !== 3) {
        const userPdaStr = order.userPda.toBase58();
        if (!seenUsers.has(userPdaStr)) {
          seenUsers.add(userPdaStr);
          unsettledUsers.push(order.userPda);
        }
      }
    }

    if (unsettledUsers.length === 0) {
      return { settledPages: 0, totalCu: 0 };
    }

    let settledPages = 0;
    let totalCu = 0;

    for (let i = 0; i < unsettledUsers.length; i += pageSize) {
      const chunk = unsettledUsers.slice(i, i + pageSize);

      this._stats.settleAttempts++;

      try {
        const ix = await this.program.methods
          .settleUsers(new anchor.BN(batchId), ringIndex)
          .accountsPartial({
            market: this.marketPda,
            batch: batchPda,
          })
          .remainingAccounts(
            chunk.map((pubkey) => ({
              pubkey,
              isWritable: true,
              isSigner: false,
            }))
          )
          .instruction();

        const tx = new Transaction().add(
          ComputeBudgetProgram.setComputeUnitPrice({
            microLamports: this.priorityFeeMicroLamports,
          }),
          ComputeBudgetProgram.setComputeUnitLimit({
            units: CU_LIMIT_SETTLE_STANDALONE,
          }),
          ix
        );

        const submitSlot = this._trackedSlot;
        const txSig = await this.sendTx(tx);

        const txInfo = await this.connection.getTransaction(txSig, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });

        const landedSlot = Math.max(
          txInfo?.slot || this._trackedSlot,
          submitSlot
        );
        const cuConsumed = txInfo?.meta?.computeUnitsConsumed || 0;
        totalCu += cuConsumed;
        settledPages++;
        this._stats.settleSuccess++;

        this.logger.logTx({
          signature: txSig,
          kind: "settle_users",
          source: "keeper",
          network: this.config.network || "devnet",
          submit_slot: submitSlot,
          landed_slot: landedSlot,
          cu_consumed: cuConsumed,
          success: true,
          error: null,
          created_at: new Date().toISOString(),
          batch_id: batchId,
          ring_index: ringIndex,
        });
      } catch (err: any) {
        const errStr = this.extractErrStr(err);

        if (
          this.isExpectedError(errStr) ||
          errStr.includes("BatchNotCleared")
        ) {
          break;
        }
        this.logger.warn(
          `[keeper] settle_users page error for batch ${batchId}:`,
          errStr
        );
      }
    }

    return { settledPages, totalCu };
  }

  /**
   * Voids a stale batch and clears users' pending lots/active_orders and releases margin.
   */
  public async expireAndRelease(
    batchId: number,
    ringIndex: number,
    pageSize: number = 10
  ): Promise<{ releasedPages: number; totalCu: number; success: boolean }> {
    const batchPda = this.getBatchPda(ringIndex);
    let batch: BatchAccount;
    try {
      batch = await this.program.account.batch.fetch(batchPda);
    } catch {
      return { releasedPages: 0, totalCu: 0, success: false };
    }

    if (batch.batchId.toNumber() !== batchId) {
      return { releasedPages: 0, totalCu: 0, success: false };
    }

    if (batch.status === 4) {
      return { releasedPages: 0, totalCu: 0, success: true };
    }

    const unsettledUsers: PublicKey[] = [];
    const seenUsers = new Set<string>();

    for (let i = 0; i < batch.numOrders; i++) {
      const order = batch.orders[i];
      if (order.status !== 5 && order.status !== 3) {
        const userPdaStr = order.userPda.toBase58();
        if (!seenUsers.has(userPdaStr)) {
          seenUsers.add(userPdaStr);
          unsettledUsers.push(order.userPda);
        }
      }
    }

    let releasedPages = 0;
    let totalCu = 0;

    const chunks =
      unsettledUsers.length === 0
        ? [[]] // still call once with no remaining accounts
        : Array.from(
            { length: Math.ceil(unsettledUsers.length / pageSize) },
            (_, i) => unsettledUsers.slice(i * pageSize, (i + 1) * pageSize)
          );

    for (const chunk of chunks) {
      try {
        const ix = await this.program.methods
          .expireAndRelease(new anchor.BN(batchId), ringIndex)
          .accountsPartial({
            market: this.marketPda,
            batch: batchPda,
            caller: this.wallet.publicKey,
          })
          .remainingAccounts(
            chunk.map((pubkey: PublicKey) => ({
              pubkey,
              isWritable: true,
              isSigner: false,
            }))
          )
          .instruction();

        const tx = new Transaction().add(
          ComputeBudgetProgram.setComputeUnitPrice({
            microLamports: this.priorityFeeMicroLamports,
          }),
          ComputeBudgetProgram.setComputeUnitLimit({
            units: CU_LIMIT_EXPIRE_RELEASE,
          }),
          ix
        );

        const submitSlot = this._trackedSlot;
        const txSig = await this.sendTx(tx);

        const txInfo = await this.connection.getTransaction(txSig, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });
        const landedSlot = Math.max(
          txInfo?.slot || this._trackedSlot,
          submitSlot
        );
        const cuConsumed = txInfo?.meta?.computeUnitsConsumed || 0;
        totalCu += cuConsumed;
        releasedPages++;

        this.logger.logTx({
          signature: txSig,
          kind: "expire_and_release",
          source: "keeper",
          network: this.config.network || "devnet",
          submit_slot: submitSlot,
          landed_slot: landedSlot,
          cu_consumed: cuConsumed,
          success: true,
          error: null,
          created_at: new Date().toISOString(),
          batch_id: batchId,
          ring_index: ringIndex,
        });

        this.logger.info(
          `[keeper] expire_and_release: batch ${batchId} page ${releasedPages} released ${chunk.length} users (CU: ${cuConsumed}) [MEASURED]`
        );
      } catch (err: any) {
        const errStr = this.extractErrStr(err);
        this.logger.warn(
          `[keeper] expire_and_release page error for batch ${batchId}:`,
          errStr
        );
        break;
      }
    }

    return { releasedPages, totalCu, success: releasedPages > 0 };
  }

  // ─── Vault Quoting ───────────────────────────────────────────────────────

  /**
   * Permissionlessly places Backstop Vault automated quotes into the target batch.
   *
   * Uses the locally tracked slot (from slotSubscribe) and targets current + L.
   * Skips if this batch has already been quoted (tracked in _quotedBatches).
   */
  public async vaultQuote(): Promise<{
    success: boolean;
    signature?: string;
    cu?: number;
    error?: string;
  }> {
    const currentSlot = await this.getCurrentSlot();
    const market = await this.getMarket();
    if (!market) {
      return { success: false, error: "Market uninitialized" };
    }

    const batchSlots = market.params.batchSlots;
    const startSlot = market.startSlot.toNumber();
    const currentBatch = Math.floor((currentSlot - startSlot) / batchSlots);
    const L = market.params.lookahead; // on-chain value (4)
    const targetBatch = currentBatch + L;
    const ringIndex = targetBatch % RING_SIZE;
    const batchPda = this.getBatchPda(ringIndex);

    // Skip if already quoted into this batch
    if (this._quotedBatches.has(targetBatch)) {
      return { success: true };
    }

    // Prune old entries from _quotedBatches
    for (const qb of this._quotedBatches) {
      if (qb < currentBatch) {
        this._quotedBatches.delete(qb);
      }
    }

    this._stats.vaultQuoteAttempts++;

    try {
      const priceFeedAccount = await this.oracle.getPriceFeedAccount();

      const ix = await this.program.methods
        .vaultQuote({
          targetBatch: new anchor.BN(targetBatch),
          ringIndex,
        })
        .accountsPartial({
          market: this.marketPda,
          batch: batchPda,
          vaultAuthority: this.vaultAuthority,
          vaultUser: this.vaultUser,
          priceUpdate: priceFeedAccount,
          cranker: this.wallet.publicKey,
        })
        .instruction();

      const tx = new Transaction().add(
        ComputeBudgetProgram.setComputeUnitPrice({
          microLamports: this.priorityFeeMicroLamports,
        }),
        ComputeBudgetProgram.setComputeUnitLimit({
          units: CU_LIMIT_VAULT_QUOTE,
        }),
        ix
      );

      const submitSlot = this._trackedSlot;
      const txSig = await this.sendTx(tx);

      const txInfo = await this.connection.getTransaction(txSig, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });

      const landedSlot = Math.max(
        txInfo?.slot || this._trackedSlot,
        submitSlot
      );
      const cuConsumed = txInfo?.meta?.computeUnitsConsumed || 0;

      this._stats.vaultQuoteSuccess++;
      this._quotedBatches.add(targetBatch);

      this.logger.logTx({
        signature: txSig,
        kind: "vault_quote",
        source: "keeper",
        network: this.config.network || "devnet",
        submit_slot: submitSlot,
        landed_slot: landedSlot,
        cu_consumed: cuConsumed,
        success: true,
        error: null,
        created_at: new Date().toISOString(),
        batch_id: targetBatch,
        ring_index: ringIndex,
      });

      return { success: true, signature: txSig, cu: cuConsumed };
    } catch (err: any) {
      const errStr = this.extractErrStr(err);

      if (this.isExpectedError(errStr)) {
        this._stats.vaultQuoteExpected++;
        // If RingSlotBusy, the batch already has quotes — mark as quoted
        if (
          errStr.includes("RingSlotBusy") ||
          errStr.includes("6007") ||
          errStr.includes("0x1777")
        ) {
          this._quotedBatches.add(targetBatch);
        }
        return { success: true };
      }

      this.logger.warn(
        `[keeper] vault_quote error for batch ${targetBatch}:`,
        errStr
      );
      return { success: false, error: errStr };
    }
  }

  // ─── Liquidation ─────────────────────────────────────────────────────────

  /**
   * Liquidates an undercollateralized or bankrupt user with generalized ADL chunking
   * and MTU wire size guard (T-G2-04).
   *
   * 1. Dynamically discovers opposing candidate counterparties from on-chain accounts.
   * 2. Filters out flat positions, same-direction positions, self/vault, and unpromising accounts.
   * 3. Ranks candidates by Score = Leverage * UPnL%.
   * 4. Chunks candidates into batches of K <= 16 counterparties.
   * 5. Pre-broadcast wire guard: serializes transaction and verifies wire size <= 1232 bytes.
   * 6. Loops over chunks until position is flattened or residual lots cured.
   */
  public async liquidateUserWithAdl(
    userPda: PublicKey,
    liquidateeOwner: PublicKey,
    candidateAccounts?: ProgramUserAccount[]
  ): Promise<{
    success: boolean;
    signatures: string[];
    chunksExecuted: number;
    remainingLots: number;
    error?: string;
  }> {
    let userAcc: UserAccountData;
    try {
      userAcc = await this.executeWithBackoff(() =>
        this.program.account.userAccount.fetch(userPda)
      );
      if (userAcc.basePosition.toNumber() === 0) {
        return {
          success: true,
          signatures: [],
          chunksExecuted: 0,
          remainingLots: 0,
        };
      }
    } catch {
      return {
        success: false,
        signatures: [],
        chunksExecuted: 0,
        remainingLots: 0,
        error: "User account not found",
      };
    }

    const market = await this.getMarket();
    if (!market) {
      return {
        success: false,
        signatures: [],
        chunksExecuted: 0,
        remainingLots: 0,
        error: "Market uninitialized",
      };
    }

    const oracleData = await this.oracle.getLatestPrice(
      market.lastOraclePrice.toNumber() || 150_000_000
    );
    const oraclePrice = oracleData.price.toNumber();
    const fundingIndex = Number(market.fundingIndex.toString());

    // 1. Discover opposing counterparties dynamically from on-chain accounts
    let users = candidateAccounts;
    if (!users) {
      try {
        users = await this.executeWithBackoff(() =>
          this.program.account.userAccount.all()
        );
      } catch (err: any) {
        this.logger.warn(
          "[keeper] Failed to fetch user accounts for ADL:",
          err?.message || err
        );
        users = [];
      }
    }

    const liquidateeBase = userAcc.basePosition.toNumber();
    const isLiquidateeLong = liquidateeBase > 0;

    interface AdlCandidate {
      publicKey: PublicKey;
      score: number;
      lots: number;
    }

    const seenPubkeys = new Set<string>();
    seenPubkeys.add(userPda.toBase58());
    seenPubkeys.add(this.vaultUser.toBase58());

    const candidates: AdlCandidate[] = [];

    for (const u of users) {
      const pubkeyStr = u.publicKey.toBase58();
      if (seenPubkeys.has(pubkeyStr)) continue;

      const basePos = u.account.basePosition.toNumber();
      if (basePos === 0) continue;

      // Opposing positions required
      if (isLiquidateeLong && basePos > 0) continue;
      if (!isLiquidateeLong && basePos < 0) continue;

      // Pending funding & equity
      const delta = fundingIndex - Number(u.account.fundingSnapshot.toString());
      const pendingFunding = Math.floor((basePos * delta) / 1_000_000_000);
      const posVal = Math.floor((basePos * oraclePrice) / 1000);
      const quotePos = Number(u.account.quotePosition.toString());
      const collateral = u.account.collateral.toNumber();
      const equity = collateral + quotePos + posVal - pendingFunding;
      const upnl = quotePos + posVal;

      // Only profitable positions with positive equity are eligible for ADL
      if (equity <= 0 || upnl <= 0) continue;

      // Deterministic ranking score: Leverage * UPnL% = ((upnl * 1_000_000) / equity)
      const score = Math.floor((upnl * 1_000_000) / equity);

      seenPubkeys.add(pubkeyStr);
      candidates.push({
        publicKey: u.publicKey,
        score,
        lots: Math.abs(basePos),
      });
    }

    // Rank candidates descending by score (tie-breaker: pubkey string)
    candidates.sort(
      (a, b) =>
        b.score - a.score ||
        b.publicKey.toBase58().localeCompare(a.publicKey.toBase58())
    );

    // Chunk remaining accounts into batches of K <= 16 counterparties
    const CHUNK_SIZE = 16;
    const chunks: PublicKey[][] = [];
    if (candidates.length === 0) {
      chunks.push([]);
    } else {
      for (let i = 0; i < candidates.length; i += CHUNK_SIZE) {
        chunks.push(
          candidates.slice(i, i + CHUNK_SIZE).map((c) => c.publicKey)
        );
      }
    }

    const signatures: string[] = [];
    let chunksExecuted = 0;
    let currentLots = Math.abs(liquidateeBase);

    const priceFeedAccount = await this.oracle.getPriceFeedAccount();

    for (const chunk of chunks) {
      try {
        const ix = await this.program.methods
          .liquidate()
          .accountsPartial({
            market: this.marketPda,
            vaultAuthority: this.vaultAuthority,
            vaultUser: this.vaultUser,
            user: userPda,
            liquidatee: liquidateeOwner,
            priceUpdate: priceFeedAccount,
            liquidator: this.wallet.publicKey,
          })
          .remainingAccounts(
            chunk.map((pubkey) => ({
              pubkey,
              isWritable: true,
              isSigner: false,
            }))
          )
          .instruction();

        const cuLimit = chunk.length > 0 ? 200_000 : CU_LIMIT_LIQUIDATE;
        const tx = new Transaction().add(
          ComputeBudgetProgram.setComputeUnitPrice({
            microLamports: this.priorityFeeMicroLamports,
          }),
          ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }),
          ix
        );

        // Pre-broadcast wire guard: serialize and assert length <= 1232
        const { blockhash } = await this.getBlockhash();
        tx.recentBlockhash = blockhash;
        tx.feePayer = this.keypair.publicKey;
        tx.sign(this.keypair);

        const serialized = tx.serialize();
        if (serialized.length > 1232) {
          throw new Error(
            `Wire guard violation: serialized liquidation tx size ${serialized.length} > 1232 bytes (K=${chunk.length})`
          );
        }

        const txSig = await this.sendTx(tx, "liquidate");
        signatures.push(txSig);
        chunksExecuted++;

        this.logger.info(
          `[keeper] Liquidated user ${userPda.toBase58()} chunk ${chunksExecuted} (K=${
            chunk.length
          }, wire=${serialized.length}B, sig=${txSig}) [MEASURED]`
        );

        // Re-query liquidatee after each chunk
        let freshAcc: UserAccountData | null = null;
        try {
          freshAcc = await this.executeWithBackoff(() =>
            this.program.account.userAccount.fetch(userPda)
          );
        } catch {
          break;
        }

        if (!freshAcc) break;
        currentLots = Math.abs(freshAcc.basePosition.toNumber());

        // If position is flat, liquidation is complete!
        if (currentLots === 0) {
          break;
        }

        // If residual lots remain and user is quarantined under LIQUIDATING (flag 1), loop continues
        const isQuarantined = (freshAcc.flags & 1) !== 0;
        if (!isQuarantined) {
          break;
        }
      } catch (err: any) {
        const errStr = this.extractErrStr(err);
        if (
          errStr.includes("NotLiquidatable") ||
          errStr.includes("PositionFlat") ||
          errStr.includes("Position is flat")
        ) {
          return {
            success: true,
            signatures,
            chunksExecuted,
            remainingLots: 0,
          };
        }
        this.logger.warn(
          `[keeper] liquidateUserWithAdl error on chunk ${chunksExecuted + 1}:`,
          errStr
        );
        return {
          success: false,
          signatures,
          chunksExecuted,
          remainingLots: currentLots,
          error: errStr,
        };
      }
    }

    return {
      success: true,
      signatures,
      chunksExecuted,
      remainingLots: currentLots,
    };
  }

  /**
   * Liquidates an undercollateralized user position directly against the Backstop Vault.
   */
  public async liquidateUser(
    userPda: PublicKey,
    liquidateeOwner: PublicKey
  ): Promise<{
    success: boolean;
    signature?: string;
    cu?: number;
    error?: string;
  }> {
    const res = await this.liquidateUserWithAdl(userPda, liquidateeOwner);
    return {
      success: res.success,
      signature: res.signatures[0],
      error: res.error,
    };
  }

  /**
   * Scans all UserAccount instances and liquidates any position with equity < MMR.
   */
  public async liquidateEligibleUsers(): Promise<number> {
    let liquidatedCount = 0;
    try {
      const users = await this.program.account.userAccount.all();
      const market = await this.getMarket();
      const oracleData = await this.oracle.getLatestPrice(
        market.lastOraclePrice.toNumber() || 150_000_000
      );
      const oraclePrice = oracleData.price.toNumber();
      const mmrBps = market.params.mmrBps;

      for (const u of users) {
        if (u.publicKey.equals(this.vaultUser)) continue;

        const basePos = u.account.basePosition.toNumber();
        if (basePos === 0) continue;

        if (
          u.account.pendingBuyLots.toNumber() > 0 ||
          u.account.pendingSellLots.toNumber() > 0 ||
          u.account.activeOrders > 0
        ) {
          continue;
        }

        const collateral = u.account.collateral.toNumber();
        const quotePos = Number(u.account.quotePosition.toString());
        const fundingSnapshot = Number(u.account.fundingSnapshot.toString());
        const fundingIndex = Number(market.fundingIndex.toString());

        const delta = fundingIndex - fundingSnapshot;
        const pendingFunding = Math.floor((basePos * delta) / 1_000_000_000);
        const posVal = Math.floor((basePos * oraclePrice) / 1000);
        const equity = collateral + quotePos + posVal - pendingFunding;

        const absBase = Math.abs(basePos);
        const mmrReq = Math.floor(
          (mmrBps * absBase * oraclePrice) / 1000 / 10_000
        );

        if (equity < mmrReq) {
          const res = await this.liquidateUserWithAdl(
            u.publicKey,
            u.account.owner,
            users
          );
          if (res.success) {
            liquidatedCount++;
          }
        }
      }
    } catch (err: any) {
      this.logger.warn("[keeper] liquidation scan error:", err.toString());
    }
    return liquidatedCount;
  }

  // ─── Independent Loop 1: Clear & Settle ──────────────────────────────────

  /**
   * One clear/settle tick: inspects all batches, clears closed ones, settles cleared ones.
   */
  public async clearSettleTick(): Promise<{
    clearedCount: number;
    settledCount: number;
    liquidatedCount: number;
    currentSlot: number;
  }> {
    const currentSlot = await this.getCurrentSlot();
    const market = await this.getMarket();
    if (!market) {
      const now = Date.now();
      if (!this._lastMarketWarnTs || now - this._lastMarketWarnTs > 10000) {
        this._lastMarketWarnTs = now;
        this.logger.warn(
          `[keeper] Market account ${this.marketPda.toBase58()} is not yet initialized. Waiting...`
        );
      }
      return {
        clearedCount: 0,
        settledCount: 0,
        liquidatedCount: 0,
        currentSlot,
      };
    }

    const summaries = await this.getBatchSummaries();

    let clearedCount = 0;
    let settledCount = 0;
    let liquidatedCount = 0;

    for (const b of summaries) {
      const maxClearDelay = market.params.maxClearDelaySlots || 20;
      const isStale = currentSlot > b.closeSlot + maxClearDelay;

      if (
        (b.status === 1 && isStale) ||
        (b.status === 3 && b.settledOrders < b.numOrders)
      ) {
        this.logger.info(
          `[keeper] Batch ${b.batchId} stale/void (${b.settledOrders}/${b.numOrders}). Expiring...`
        );
        const res = await this.expireAndRelease(
          b.batchId,
          b.ringIndex,
          this.config.pageSize || 10
        );
        if (res.releasedPages > 0) settledCount += res.releasedPages;
      } else if (b.status === 1 && currentSlot >= b.closeSlot) {
        const res = await this.clearAndSettleBatch(b.batchId, b.ringIndex);
        if (res.success) {
          clearedCount++;
          if (res.bundled) settledCount++;
        }
      } else if (
        (b.status === 2 || b.status === 3) &&
        b.settledOrders < b.numOrders
      ) {
        const pageSize = this.config.pageSize || 10;
        const res = await this.settleUsers(b.batchId, b.ringIndex, pageSize);
        if (res.settledPages > 0) settledCount += res.settledPages;
      }
    }

    // Liquidation scan (throttled to every 5 seconds)
    const now = Date.now();
    if (now - this._lastLiqScanTs >= 5000) {
      this._lastLiqScanTs = now;
      try {
        liquidatedCount = await this.liquidateEligibleUsers();
      } catch (err: any) {
        this.logger.warn(
          "[keeper] liquidation scan tick error:",
          err.toString()
        );
      }
    }

    return { clearedCount, settledCount, liquidatedCount, currentSlot };
  }

  // ─── Independent Loop 2: Vault Quoting ───────────────────────────────────

  /**
   * One vault quoting tick: places Backstop Vault quotes into the target batch.
   */
  public async vaultQuoteTick(): Promise<{
    vaultQuotesCount: number;
    currentSlot: number;
  }> {
    const currentSlot = await this.getCurrentSlot();
    let vaultQuotesCount = 0;

    // Balance guard
    const canQuote = await this.checkBalance();
    if (!canQuote) {
      return { vaultQuotesCount: 0, currentSlot };
    }

    try {
      const vaultStatus = await this.getVaultStatus();
      if (vaultStatus && vaultStatus.collateralMicroUsdc > 0) {
        const quoteRes = await this.vaultQuote();
        if (quoteRes.success) vaultQuotesCount++;

        this.logger.info(
          `[vault] inventory=${vaultStatus.inventoryLots} lots, collateral=${vaultStatus.collateralMicroUsdc} micro-USDC, quote_pos=${vaultStatus.quotePositionMicroUsdc}, pnl=${vaultStatus.pnlMicroUsdc} micro-USDC, equity=${vaultStatus.equityMicroUsdc} micro-USDC [MEASURED]`
        );
      }
    } catch (err: any) {
      this.logger.warn("[keeper] vault tick error:", err.toString());
    }

    // Emit health log periodically
    this.logHealth();

    return { vaultQuotesCount, currentSlot };
  }

  // ─── Combined tick (for --once mode) ─────────────────────────────────────

  /**
   * One combined execution tick. Used by --once mode.
   */
  public async tick(slotOverride?: number): Promise<{
    clearedCount: number;
    settledCount: number;
    vaultQuotesCount: number;
    liquidatedCount: number;
    currentSlot: number;
  }> {
    if (slotOverride) {
      this._trackedSlot = slotOverride;
      this._lastSlotUpdateTs = Date.now();
    }
    const currentSlot = await this.getCurrentSlot();

    const cs = await this.clearSettleTick();
    const vq = await this.vaultQuoteTick();

    return {
      clearedCount: cs.clearedCount,
      settledCount: cs.settledCount,
      vaultQuotesCount: vq.vaultQuotesCount,
      liquidatedCount: cs.liquidatedCount,
      currentSlot: this._trackedSlot,
    };
  }

  // ─── Start / Stop ────────────────────────────────────────────────────────

  /**
   * Posts a standalone price update on a regular cadence (every 10s)
   * if no clear transactions have occurred recently, keeping on-chain feed fresh.
   */
  public async postOracleCadenceIfNeeded(): Promise<boolean> {
    const now = Date.now();
    if (now - this._lastCadencePostMs < 10_000) return false;
    try {
      const postIxs = await this.oracle.postPriceUpdateInstructions(
        this.wallet
      );
      if (postIxs.length === 0) return false;

      const tx = new Transaction().add(
        ComputeBudgetProgram.setComputeUnitPrice({
          microLamports: this.priorityFeeMicroLamports,
        }),
        ComputeBudgetProgram.setComputeUnitLimit({
          units: CU_LIMIT_ORACLE_CADENCE,
        }),
        ...postIxs
      );

      const sig = await this.sendTx(tx);
      this._lastCadencePostMs = now;
      this.logger.info(
        `[keeper] Oracle cadence update posted: ${sig} [MEASURED]`
      );
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Starts the keeper with TWO independent loops, WebSocket slot tracking, and Hermes price streaming.
   */
  public async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    // 0. Reconcile on-chain market & ring batch states directly from RPC
    await this.reconcileBootState();

    // Seed initial slot and timestamp
    this._trackedSlot = await this.executeWithBackoff(() =>
      this.connection.getSlot()
    );
    this._lastSlotUpdateTs = Date.now();

    // Check initial balance
    await this.checkBalance();

    // Start Hermes SSE streaming in background
    try {
      this.oracle.startPriceStream();
      const summary = this.oracle.getConfigSummary();
      this.logger.info(
        `Hermes price streaming active: endpoint=${summary.endpoint} authenticated=${summary.hasKey} [MEASURED]`
      );
    } catch (err) {
      this.logger.warn("Failed to initiate Hermes price stream:", err);
    }

    this.logger.info(
      `Epoch Keeper started on ${
        this.config.network || "devnet"
      } (mode=WebSocket slotSubscribe, dual-loop, priorityFee=${
        this.priorityFeeMicroLamports
      }uL)`
    );

    // 1. Subscribe to slot changes over WebSocket — updates _trackedSlot and _lastSlotUpdateTs
    try {
      this.slotSubId = this.connection.onSlotChange((slotInfo) => {
        this._trackedSlot = slotInfo.slot;
        this._lastSlotUpdateTs = Date.now();
      });
      this.logger.info(
        `Subscribed to onSlotChange (subId=${this.slotSubId}) [MEASURED]`
      );
    } catch (err) {
      this.logger.warn("Failed to subscribe via WebSocket:", err);
    }

    // 2. Clear/Settle loop — runs every 1 s
    const clearSettleLoop = async () => {
      if (!this.isRunning) return;
      if (this._clearSettleBusy) {
        if (this.isRunning)
          this.clearSettleTimeout = setTimeout(clearSettleLoop, 1000);
        return;
      }
      this._clearSettleBusy = true;
      try {
        await this.clearSettleTick();
        await this.postOracleCadenceIfNeeded();
      } catch (err) {
        this.logger.error("Error in clearSettle loop:", err);
      } finally {
        this._clearSettleBusy = false;
      }
      if (this.isRunning) {
        this.clearSettleTimeout = setTimeout(clearSettleLoop, 1000);
      }
    };

    // 3. Vault quoting loop — runs every 2 s (one batch = 2 slots ≈ 800 ms; quoting every 2 s is sufficient)
    const vaultQuoteLoop = async () => {
      if (!this.isRunning) return;
      if (this._vaultQuoteBusy) {
        if (this.isRunning)
          this.vaultQuoteTimeout = setTimeout(vaultQuoteLoop, 2000);
        return;
      }
      this._vaultQuoteBusy = true;
      try {
        await this.vaultQuoteTick();
      } catch (err) {
        this.logger.error("Error in vaultQuote loop:", err);
      } finally {
        this._vaultQuoteBusy = false;
      }
      if (this.isRunning) {
        this.vaultQuoteTimeout = setTimeout(vaultQuoteLoop, 2000);
      }
    };

    clearSettleLoop();
    setTimeout(vaultQuoteLoop, 500); // offset slightly to avoid simultaneous RPC bursts
  }

  /**
   * Stops the keeper loops and unsubscribes from WebSocket notifications.
   */
  public stop(): void {
    this.isRunning = false;
    this.oracle.stopPriceStream();
    if (this.slotSubId !== null) {
      this.connection.removeSlotChangeListener(this.slotSubId).catch(() => {});
      this.slotSubId = null;
    }
    if (this.clearSettleTimeout) {
      clearTimeout(this.clearSettleTimeout);
      this.clearSettleTimeout = null;
    }
    if (this.vaultQuoteTimeout) {
      clearTimeout(this.vaultQuoteTimeout);
      this.vaultQuoteTimeout = null;
    }
    if (this.oracleCadenceTimeout) {
      clearTimeout(this.oracleCadenceTimeout);
      this.oracleCadenceTimeout = null;
    }
    this.logger.info("Epoch Keeper stopped.");
  }
}
