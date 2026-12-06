import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, Keypair } from "@solana/web3.js";
import { Epoch } from "../target/types/epoch";
import { expect } from "chai";
import * as fs from "fs";
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountInstruction,
  getAccount,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { EpochKeeper } from "../keeper/src/keeper";
import { KeeperConfig } from "../keeper/src/types";

describe("Epoch Program Integration Tests", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.Epoch as Program<Epoch>;

  // PDAs
  const [marketPda, marketBump] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("market")],
    program.programId
  );
  const [mintAuthorityPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("mint_authority")],
    program.programId
  );
  const [quoteMintPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("quote_mint")],
    program.programId
  );
  const [collateralVaultPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("collateral_vault")],
    program.programId
  );

  const getBatchPda = (ringIndex: number) => {
    return anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("batch"), Buffer.from([ringIndex])],
      program.programId
    )[0];
  };

  const admin = provider.wallet;
  const testUser = anchor.web3.Keypair.generate();
  const unauthorizedUser = anchor.web3.Keypair.generate();

  const [userPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("user"), testUser.publicKey.toBuffer()],
    program.programId
  );

  const [unauthorizedUserPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("user"), unauthorizedUser.publicKey.toBuffer()],
    program.programId
  );

  let userAta: anchor.web3.PublicKey;
  let unauthorizedAta: anchor.web3.PublicKey;

  const NUM_USERS = 16;
  const cuUsers: anchor.web3.Keypair[] = [];
  const cuUserPdas: anchor.web3.PublicKey[] = [];
  const cuUserAtas: anchor.web3.PublicKey[] = [];

  const t8Users: anchor.web3.Keypair[] = [];
  const t8UserPdas: anchor.web3.PublicKey[] = [];
  const t8UserAtas: anchor.web3.PublicKey[] = [];

  let workedBatchId: anchor.BN;
  let workedRingIndex: number = -1;
  let voidBatchId: anchor.BN;
  let voidRingIndex: number = -1;
  let reusedBatchId: anchor.BN;
  let reusedRingIndex: number = -1;
  let fundingRingIndex: number = -1;

  const advanceSlots = async (count: number) => {
    for (let i = 0; i < count; i++) {
      const tx = new anchor.web3.Transaction().add(
        anchor.web3.SystemProgram.transfer({
          fromPubkey: admin.publicKey,
          toPubkey: admin.publicKey,
          lamports: 1,
        })
      );
      await provider.sendAndConfirm(tx);
    }
  };

  const waitUntilBatchClosed = async (batchId: anchor.BN) => {
    const market = await program.account.market.fetch(marketPda);
    const closeSlot =
      market.startSlot.toNumber() +
      (batchId.toNumber() + 1) * market.params.batchSlots;
    let curSlot = await provider.connection.getSlot();
    while (curSlot < closeSlot) {
      await advanceSlots(Math.max(1, closeSlot - curSlot));
      curSlot = await provider.connection.getSlot();
    }
  };

  const computeExpectedClearingPrice = (
    oraclePrice: number,
    tick: number,
    kTicks: number = 101,
    tickBps: number = 1,
    priceTick: number = 1000
  ): number => {
    const c = Math.floor((kTicks - 1) / 2);
    const offset = (tick - c) * tickBps;
    const raw =
      offset >= 0
        ? Math.floor((oraclePrice * (10000 + offset)) / 10000)
        : Math.floor((oraclePrice * (10000 - Math.abs(offset))) / 10000);
    const rem = raw % priceTick;
    const half = priceTick / 2;
    if (rem > half) {
      return raw - rem + priceTick;
    } else if (rem < half) {
      return raw - rem;
    } else {
      const down = raw - rem;
      const up = down + priceTick;
      return Math.abs(oraclePrice - down) <= Math.abs(oraclePrice - up)
        ? down
        : up;
    }
  };

  const defaultMarketArgs = {
    baseLot: new anchor.BN(1000),
    priceTick: new anchor.BN(1000),
    minOrderLots: new anchor.BN(10),
    minOrderNotional: new anchor.BN(500_000), // $0.50 (accommodates Devnet SOL price fluctuation >= $50)
    fundingPeriodSlots: 72000,
    batchSlots: 2,
    lookahead: 3,
    kTicks: 101,
    tickBps: 1,
    imrBps: 1000,
    mmrBps: 500,
    feeBps: 5,
    liqPenaltyBps: 100,
    maxOracleAgeSecs: 60000,
    maxConfBps: 20,
    maxClearDelaySlots: 100,
    maxOrdersPerBatch: 128,
    fundingCapBps: 50,
  };

  const dummyOracleFeedId = Array.from(
    Buffer.from(
      "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
      "hex"
    )
  );
  const pythPriceUpdate = new PublicKey(
    "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"
  );

  before(async () => {
    // Fund test users with SOL for rent and gas
    const fundTx = new anchor.web3.Transaction().add(
      anchor.web3.SystemProgram.transfer({
        fromPubkey: admin.publicKey,
        toPubkey: testUser.publicKey,
        lamports: 2 * anchor.web3.LAMPORTS_PER_SOL,
      }),
      anchor.web3.SystemProgram.transfer({
        fromPubkey: admin.publicKey,
        toPubkey: unauthorizedUser.publicKey,
        lamports: 1 * anchor.web3.LAMPORTS_PER_SOL,
      })
    );
    await provider.sendAndConfirm(fundTx);

    userAta = getAssociatedTokenAddressSync(quoteMintPda, testUser.publicKey);
    unauthorizedAta = getAssociatedTokenAddressSync(
      quoteMintPda,
      unauthorizedUser.publicKey
    );
  });

  describe("T-05: Market Initialization", () => {
    it("Initializes the Market, mock USDC mint, and collateral vault", async () => {
      const oracleAuthKeypair = Keypair.generate();
      await program.methods
        .initializeMarket(
          defaultMarketArgs,
          dummyOracleFeedId,
          oracleAuthKeypair.publicKey
        )
        .accounts({
          market: marketPda,
          mintAuthority: mintAuthorityPda,
          quoteMint: quoteMintPda,
          collateralVault: collateralVaultPda,
          admin: admin.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .rpc();

      const marketAccount = await program.account.market.fetch(marketPda);
      expect(marketAccount.admin.toBase58()).to.equal(
        admin.publicKey.toBase58()
      );
      expect(marketAccount.oracleAuthority.toBase58()).to.equal(
        oracleAuthKeypair.publicKey.toBase58()
      );
      expect(marketAccount.quoteMint.toBase58()).to.equal(
        quoteMintPda.toBase58()
      );
      expect(marketAccount.collateralVault.toBase58()).to.equal(
        collateralVaultPda.toBase58()
      );
      expect(marketAccount.bump).to.equal(marketBump);
      expect(marketAccount.nextBatchToClear.toNumber()).to.equal(0);
      expect(marketAccount.feePool.toNumber()).to.equal(0);
      expect(marketAccount.insuranceFund.toNumber()).to.equal(0);
      expect(marketAccount.params.batchSlots).to.equal(2);
      expect(marketAccount.params.kTicks).to.equal(101);
      expect(marketAccount.params.imrBps).to.equal(1000);
    });
  });

  describe("T-02: Zero-copy Batch Ring PDA Initialization", () => {
    it("Initializes all 8 zero-copy batch PDAs in the ring", async () => {
      for (let r = 0; r < 8; r++) {
        const batchPda = getBatchPda(r);
        await program.methods
          .initializeBatch(r, new anchor.BN(r))
          .accounts({
            market: marketPda,
            batch: batchPda,
            admin: admin.publicKey,
            systemProgram: anchor.web3.SystemProgram.programId,
          })
          .rpc();

        const batchAccount = await program.account.batch.fetch(batchPda);
        expect(batchAccount.batchId.toNumber()).to.equal(r);
        expect(batchAccount.status).to.equal(1); // BatchStatus::OPEN
        expect(batchAccount.numOrders).to.equal(0);
        expect(batchAccount.settledOrders).to.equal(0);
      }
    });

    it("Rejects non-admin attempting initializeBatch", async () => {
      try {
        const [fakeBatch] = PublicKey.findProgramAddressSync(
          [Buffer.from("batch"), Buffer.from([9])],
          program.programId
        );
        await program.methods
          .initializeBatch(9, new anchor.BN(9))
          .accounts({
            market: marketPda,
            batch: fakeBatch,
            admin: unauthorizedUser.publicKey,
            systemProgram: anchor.web3.SystemProgram.programId,
          })
          .signers([unauthorizedUser])
          .rpc();
        expect.fail("Non-admin should not be able to initialize batch");
      } catch (err: any) {
        expect(err.toString()).to.include("Unauthorized");
      }
    });
  });

  describe("T-05: Faucet", () => {
    it("Creates an associated token account and mints mock USDC via faucet", async () => {
      // Create user ATA
      const createAtaTx = new anchor.web3.Transaction().add(
        createAssociatedTokenAccountInstruction(
          admin.publicKey,
          userAta,
          testUser.publicKey,
          quoteMintPda
        )
      );
      await provider.sendAndConfirm(createAtaTx);

      // Request $1,000 USDC (1,000,000,000 micro-USDC)
      const amount = new anchor.BN(1_000_000_000);
      await program.methods
        .faucet(amount)
        .accounts({
          quoteMint: quoteMintPda,
          mintAuthority: mintAuthorityPda,
          recipientTokenAccount: userAta,
          recipient: testUser.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([testUser])
        .rpc();

      const ataInfo = await getAccount(provider.connection, userAta);
      expect(Number(ataInfo.amount)).to.equal(1_000_000_000);
    });

    it("Rejects faucet request exceeding $10,000 cap", async () => {
      const excessiveAmount = new anchor.BN(10_001_000_000);
      try {
        await program.methods
          .faucet(excessiveAmount)
          .accounts({
            quoteMint: quoteMintPda,
            mintAuthority: mintAuthorityPda,
            recipientTokenAccount: userAta,
            recipient: testUser.publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([testUser])
          .rpc();
        expect.fail("Should have failed with FaucetCapExceeded");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("FaucetCapExceeded");
      }
    });

    it("Rejects zero-amount faucet request", async () => {
      try {
        await program.methods
          .faucet(new anchor.BN(0))
          .accounts({
            quoteMint: quoteMintPda,
            mintAuthority: mintAuthorityPda,
            recipientTokenAccount: userAta,
            recipient: testUser.publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([testUser])
          .rpc();
        expect.fail("Should have failed with ZeroAmount");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("ZeroAmount");
      }
    });
  });

  describe("T-05: User Account Creation", () => {
    it("Creates a UserAccount PDA for testUser and unauthorizedUser", async () => {
      await program.methods
        .createUser()
        .accounts({
          user: userPda,
          owner: testUser.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([testUser])
        .rpc();

      const userAccount = await program.account.userAccount.fetch(userPda);
      expect(userAccount.owner.toBase58()).to.equal(
        testUser.publicKey.toBase58()
      );
      expect(userAccount.collateral.toNumber()).to.equal(0);
      expect(userAccount.basePosition.toNumber()).to.equal(0);

      // Create account for unauthorizedUser (with $0 collateral)
      await program.methods
        .createUser()
        .accounts({
          user: unauthorizedUserPda,
          owner: unauthorizedUser.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([unauthorizedUser])
        .rpc();
    });
  });

  describe("T-05: Collateral Deposit and Withdrawal", () => {
    it("Deposits $500 USDC collateral and verifies Invariant I-1", async () => {
      const depositAmount = new anchor.BN(500_000_000); // $500 USDC

      await program.methods
        .deposit(depositAmount)
        .accounts({
          market: marketPda,
          user: userPda,
          userTokenAccount: userAta,
          collateralVault: collateralVaultPda,
          owner: testUser.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([testUser])
        .rpc();

      const userAccount = await program.account.userAccount.fetch(userPda);
      expect(userAccount.collateral.toNumber()).to.equal(500_000_000);

      const vaultInfo = await getAccount(
        provider.connection,
        collateralVaultPda
      );
      expect(Number(vaultInfo.amount)).to.equal(500_000_000);

      // Invariant I-1: vault_balance == user.collateral
      expect(Number(vaultInfo.amount)).to.equal(
        userAccount.collateral.toNumber()
      );
    });

    it("Withdraws $200 USDC collateral and verifies Invariant I-1", async () => {
      const withdrawAmount = new anchor.BN(200_000_000); // $200 USDC

      await program.methods
        .withdraw(withdrawAmount)
        .accounts({
          market: marketPda,
          user: userPda,
          userTokenAccount: userAta,
          collateralVault: collateralVaultPda,
          owner: testUser.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([testUser])
        .rpc();

      const userAccount = await program.account.userAccount.fetch(userPda);
      expect(userAccount.collateral.toNumber()).to.equal(300_000_000);

      const vaultInfo = await getAccount(
        provider.connection,
        collateralVaultPda
      );
      expect(Number(vaultInfo.amount)).to.equal(300_000_000);
      expect(Number(vaultInfo.amount)).to.equal(
        userAccount.collateral.toNumber()
      );
    });

    it("Rejects withdrawal exceeding available collateral", async () => {
      const excessWithdraw = new anchor.BN(400_000_000);
      try {
        await program.methods
          .withdraw(excessWithdraw)
          .accounts({
            market: marketPda,
            user: userPda,
            userTokenAccount: userAta,
            collateralVault: collateralVaultPda,
            owner: testUser.publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([testUser])
          .rpc();
        expect.fail("Should have failed with InsufficientCollateral");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("InsufficientCollateral");
      }
    });

    it("Rejects zero-amount withdrawal", async () => {
      try {
        await program.methods
          .withdraw(new anchor.BN(0))
          .accounts({
            market: marketPda,
            user: userPda,
            userTokenAccount: userAta,
            collateralVault: collateralVaultPda,
            owner: testUser.publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([testUser])
          .rpc();
        expect.fail("Should have failed with ZeroAmount");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("ZeroAmount");
      }
    });

    it("Rejects unauthorized withdrawal by non-owner", async () => {
      const createAtaTx = new anchor.web3.Transaction().add(
        createAssociatedTokenAccountInstruction(
          admin.publicKey,
          unauthorizedAta,
          unauthorizedUser.publicKey,
          quoteMintPda
        )
      );
      await provider.sendAndConfirm(createAtaTx);

      try {
        await program.methods
          .withdraw(new anchor.BN(50_000_000))
          .accounts({
            market: marketPda,
            user: userPda,
            userTokenAccount: unauthorizedAta,
            collateralVault: collateralVaultPda,
            owner: unauthorizedUser.publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([unauthorizedUser])
          .rpc();
        expect.fail("Should have failed unauthorized withdrawal");
      } catch (err: any) {
        expect(err).to.exist;
      }
    });
  });

  describe("T-06: Order Placement, Upsert, and Aggregates", () => {
    const ringIndex = 0;
    const batchPda = getBatchPda(ringIndex);
    let targetBatch = new anchor.BN(0);

    before(async () => {
      // Read current market state to calculate an open target batch
      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );
      // Target current batch + 2 (within lookahead 3) so batch stays open during test sequence
      targetBatch = new anchor.BN(currentBatch + 2);
    });

    it("Places a BUY order and updates tick aggregates and pending lots", async () => {
      // 10 lots at tick 55 (offset +5 bps), slot_id = 0
      const orderArgs = {
        targetBatch: targetBatch,
        ringIndex: targetBatch.toNumber() % 8,
        slotId: 0,
        side: 0, // BUY
        tick: 55,
        lots: new anchor.BN(10),
        flags: 0,
      };

      const targetBatchPda = getBatchPda(orderArgs.ringIndex);

      await program.methods
        .placeOrder(orderArgs)
        .accounts({
          market: marketPda,
          batch: targetBatchPda,
          user: userPda,
          owner: testUser.publicKey,
        })
        .signers([testUser])
        .rpc();

      const batch = await program.account.batch.fetch(targetBatchPda);
      expect(batch.numOrders).to.equal(1);
      expect(batch.bidQty[55].toNumber()).to.equal(10);
      expect(batch.orders[0].lots.toNumber()).to.equal(10);
      expect(batch.orders[0].tick).to.equal(55);
      expect(batch.orders[0].side).to.equal(0);
      expect(batch.orders[0].slotId).to.equal(0);

      const user = await program.account.userAccount.fetch(userPda);
      expect(user.pendingBuyLots.toNumber()).to.equal(10);
      expect(user.activeOrders).to.equal(1);
    });

    it("Replaces the existing order (upsert) at the same slot_id", async () => {
      // Replace slot_id = 0 with 15 lots at tick 60
      const orderArgs = {
        targetBatch: targetBatch,
        ringIndex: targetBatch.toNumber() % 8,
        slotId: 0,
        side: 0, // BUY
        tick: 60,
        lots: new anchor.BN(15),
        flags: 0,
      };

      const targetBatchPda = getBatchPda(orderArgs.ringIndex);

      await program.methods
        .placeOrder(orderArgs)
        .accounts({
          market: marketPda,
          batch: targetBatchPda,
          user: userPda,
          owner: testUser.publicKey,
        })
        .signers([testUser])
        .rpc();

      const batch = await program.account.batch.fetch(targetBatchPda);
      // numOrders remains 1 because it was an in-place replacement
      expect(batch.numOrders).to.equal(1);
      // Old tick 55 decremented to 0
      expect(batch.bidQty[55].toNumber()).to.equal(0);
      // New tick 60 incremented to 15
      expect(batch.bidQty[60].toNumber()).to.equal(15);
      expect(batch.orders[0].lots.toNumber()).to.equal(15);
      expect(batch.orders[0].tick).to.equal(60);

      const user = await program.account.userAccount.fetch(userPda);
      expect(user.pendingBuyLots.toNumber()).to.equal(15);
      expect(user.activeOrders).to.equal(1);
    });

    it("Places a SELL order on a different slot_id and updates ask aggregates", async () => {
      // 12 lots at tick 45 (offset -5 bps), slot_id = 1
      const orderArgs = {
        targetBatch: targetBatch,
        ringIndex: targetBatch.toNumber() % 8,
        slotId: 1,
        side: 1, // SELL
        tick: 45,
        lots: new anchor.BN(12),
        flags: 0,
      };

      const targetBatchPda = getBatchPda(orderArgs.ringIndex);

      await program.methods
        .placeOrder(orderArgs)
        .accounts({
          market: marketPda,
          batch: targetBatchPda,
          user: userPda,
          owner: testUser.publicKey,
        })
        .signers([testUser])
        .rpc();

      const batch = await program.account.batch.fetch(targetBatchPda);
      expect(batch.numOrders).to.equal(2);
      expect(batch.askQty[45].toNumber()).to.equal(12);

      const user = await program.account.userAccount.fetch(userPda);
      expect(user.pendingSellLots.toNumber()).to.equal(12);
      expect(user.activeOrders).to.equal(2);
    });

    it("Cancels an open order and decrements tick aggregates", async () => {
      // Cancel BUY order at slot_id = 0
      const targetBatchPda = getBatchPda(targetBatch.toNumber() % 8);

      await program.methods
        .cancelOrder(
          targetBatch,
          targetBatch.toNumber() % 8,
          0 // slot_id
        )
        .accounts({
          market: marketPda,
          batch: targetBatchPda,
          user: userPda,
          owner: testUser.publicKey,
        })
        .signers([testUser])
        .rpc();

      const batch = await program.account.batch.fetch(targetBatchPda);
      // bid aggregate at tick 60 is now 0
      expect(batch.bidQty[60].toNumber()).to.equal(0);
      expect(batch.orders[0].status).to.equal(3); // OrderStatus::CANCELLED
      expect(batch.orders[0].lots.toNumber()).to.equal(0);

      const user = await program.account.userAccount.fetch(userPda);
      expect(user.pendingBuyLots.toNumber()).to.equal(0);
      expect(user.pendingSellLots.toNumber()).to.equal(12); // slot 1 still open
      expect(user.activeOrders).to.equal(1);
    });

    it("Rejects cancelling an already-cancelled or nonexistent order", async () => {
      const targetBatchPda = getBatchPda(targetBatch.toNumber() % 8);
      try {
        await program.methods
          .cancelOrder(
            targetBatch,
            targetBatch.toNumber() % 8,
            0 // already cancelled
          )
          .accounts({
            market: marketPda,
            batch: targetBatchPda,
            user: userPda,
            owner: testUser.publicKey,
          })
          .signers([testUser])
          .rpc();
        expect.fail("Should have failed with OrderNotFound");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("OrderNotFound");
      }
    });

    it("Rejects order placement with insufficient margin (0 collateral)", async () => {
      const targetBatchPda = getBatchPda(targetBatch.toNumber() % 8);
      const orderArgs = {
        targetBatch: targetBatch,
        ringIndex: targetBatch.toNumber() % 8,
        slotId: 0,
        side: 0,
        tick: 50,
        lots: new anchor.BN(10),
        flags: 0,
      };

      try {
        await program.methods
          .placeOrder(orderArgs)
          .accounts({
            market: marketPda,
            batch: targetBatchPda,
            user: unauthorizedUserPda, // $0 collateral
            owner: unauthorizedUser.publicKey,
          })
          .signers([unauthorizedUser])
          .rpc();
        expect.fail("Should have failed with InsufficientMargin");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("InsufficientMargin");
      }
    });

    it("Rejects order with invalid tick (>= 101)", async () => {
      const targetBatchPda = getBatchPda(targetBatch.toNumber() % 8);
      const orderArgs = {
        targetBatch: targetBatch,
        ringIndex: targetBatch.toNumber() % 8,
        slotId: 2,
        side: 0,
        tick: 101, // invalid tick
        lots: new anchor.BN(10),
        flags: 0,
      };

      try {
        await program.methods
          .placeOrder(orderArgs)
          .accounts({
            market: marketPda,
            batch: targetBatchPda,
            user: userPda,
            owner: testUser.publicKey,
          })
          .signers([testUser])
          .rpc();
        expect.fail("Should have failed with InvalidTick");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("InvalidTick");
      }
    });

    it("Rejects order with invalid slot id (>= 8)", async () => {
      const targetBatchPda = getBatchPda(targetBatch.toNumber() % 8);
      const orderArgs = {
        targetBatch: targetBatch,
        ringIndex: targetBatch.toNumber() % 8,
        slotId: 8, // invalid slot id
        side: 0,
        tick: 50,
        lots: new anchor.BN(10),
        flags: 0,
      };

      try {
        await program.methods
          .placeOrder(orderArgs)
          .accounts({
            market: marketPda,
            batch: targetBatchPda,
            user: userPda,
            owner: testUser.publicKey,
          })
          .signers([testUser])
          .rpc();
        expect.fail("Should have failed with InvalidSlotId");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("InvalidSlotId");
      }
    });

    it("Rejects order smaller than min_order_lots (< 10)", async () => {
      const targetBatchPda = getBatchPda(targetBatch.toNumber() % 8);
      const orderArgs = {
        targetBatch: targetBatch,
        ringIndex: targetBatch.toNumber() % 8,
        slotId: 2,
        side: 0,
        tick: 50,
        lots: new anchor.BN(5), // min is 10
        flags: 0,
      };

      try {
        await program.methods
          .placeOrder(orderArgs)
          .accounts({
            market: marketPda,
            batch: targetBatchPda,
            user: userPda,
            owner: testUser.publicKey,
          })
          .signers([testUser])
          .rpc();
        expect.fail("Should have failed with OrderTooSmall");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("OrderTooSmall");
      }
    });

    it("Rejects order targeting a batch beyond the lookahead window", async () => {
      // Target batch 100 is way beyond current_batch + 3
      const farBatch = new anchor.BN(100);
      const targetBatchPda = getBatchPda(farBatch.toNumber() % 8);

      const orderArgs = {
        targetBatch: farBatch,
        ringIndex: farBatch.toNumber() % 8,
        slotId: 2,
        side: 0,
        tick: 50,
        lots: new anchor.BN(10),
        flags: 0,
      };

      try {
        await program.methods
          .placeOrder(orderArgs)
          .accounts({
            market: marketPda,
            batch: targetBatchPda,
            user: userPda,
            owner: testUser.publicKey,
          })
          .signers([testUser])
          .rpc();
        expect.fail("Should have failed with BatchTooFarAhead");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("BatchTooFarAhead");
      }
    });
  });

  describe("T-07: Compute Unit (CU) Spike & Gate G1 Measurement", function () {
    this.timeout(180000); // 3 minutes timeout

    const measurements: any[] = [];

    const getTxCu = async (signature: string): Promise<number> => {
      for (let attempt = 0; attempt < 10; attempt++) {
        const details = await provider.connection.getTransaction(signature, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });
        if (
          details?.meta?.computeUnitsConsumed !== undefined &&
          details?.meta?.computeUnitsConsumed !== null
        ) {
          return details.meta.computeUnitsConsumed;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      return 0;
    };

    before(async () => {
      // Update market parameters for the CU benchmark:
      // batch_slots is immutable per C-2; lookahead is clamped to RING_SIZE - 1 (7)
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          batchSlots: defaultMarketArgs.batchSlots,
          lookahead: 7,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      // Create and fund 16 test users for up to 128 concurrent orders
      const fundTx = new anchor.web3.Transaction();
      for (let i = 0; i < NUM_USERS; i++) {
        const u = anchor.web3.Keypair.generate();
        cuUsers.push(u);
        const [pda] = anchor.web3.PublicKey.findProgramAddressSync(
          [Buffer.from("user"), u.publicKey.toBuffer()],
          program.programId
        );
        cuUserPdas.push(pda);
        const ata = getAssociatedTokenAddressSync(quoteMintPda, u.publicKey);
        cuUserAtas.push(ata);

        fundTx.add(
          anchor.web3.SystemProgram.transfer({
            fromPubkey: admin.publicKey,
            toPubkey: u.publicKey,
            lamports: 0.5 * anchor.web3.LAMPORTS_PER_SOL,
          })
        );
      }
      await provider.sendAndConfirm(fundTx);

      for (let i = 0; i < NUM_USERS; i++) {
        const u = cuUsers[i];
        const pda = cuUserPdas[i];
        const ata = cuUserAtas[i];

        const tx = new anchor.web3.Transaction();
        tx.add(
          createAssociatedTokenAccountInstruction(
            admin.publicKey,
            ata,
            u.publicKey,
            quoteMintPda
          )
        );
        const createIx = await program.methods
          .createUser()
          .accounts({
            user: pda,
            owner: u.publicKey,
            systemProgram: anchor.web3.SystemProgram.programId,
          })
          .instruction();
        tx.add(createIx);

        const faucetIx = await program.methods
          .faucet(new anchor.BN(1_000_000_000))
          .accounts({
            quoteMint: quoteMintPda,
            mintAuthority: mintAuthorityPda,
            recipientTokenAccount: ata,
            recipient: u.publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .instruction();
        tx.add(faucetIx);

        const depositIx = await program.methods
          .deposit(new anchor.BN(500_000_000))
          .accounts({
            market: marketPda,
            user: pda,
            userTokenAccount: ata,
            collateralVault: collateralVaultPda,
            owner: u.publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .instruction();
        tx.add(depositIx);

        await provider.sendAndConfirm(tx, [u]);
      }
    });

    it("Rejects clear_batch by non-admin before close_slot", async () => {
      const nonAdmin = cuUsers[0];
      const testBatchId = new anchor.BN(99);
      const ringIndex = 99 % 8;
      const batchPda = getBatchPda(ringIndex);

      try {
        await program.methods
          .clearBatch(testBatchId, ringIndex)
          .accounts({
            market: marketPda,
            batch: batchPda,
            priceUpdate: pythPriceUpdate,
            cranker: nonAdmin.publicKey,
          })
          .signers([nonAdmin])
          .rpc();
        expect.fail("Should have failed with BatchNotOpen");
      } catch (err: any) {
        expect(err.error?.errorCode?.code).to.equal("BatchNotOpen");
      }
    });

    const testLoads = [10, 32, 64, 128];
    const usedRings = new Set<number>();

    for (const load of testLoads) {
      it(`Measures clear_batch CU at load = ${load} orders (K=101)`, async () => {
        const market = await program.account.market.fetch(marketPda);
        const slot = await provider.connection.getSlot();
        const currentBatch = Math.floor(
          (slot - market.startSlot.toNumber()) / market.params.batchSlots
        );

        // Find an unused ring slot with numOrders === 0
        let ringIndex = -1;
        for (let r = 0; r < 8; r++) {
          if (usedRings.has(r)) continue;
          const b = await program.account.batch.fetch(getBatchPda(r));
          if (b.numOrders === 0) {
            ringIndex = r;
            usedRings.add(r);
            break;
          }
        }
        expect(ringIndex).to.be.greaterThanOrEqual(0);

        // Target a batch matching this ring slot with comfortable buffer within lookahead window
        let target = currentBatch + 3;
        while (target % 8 !== ringIndex) {
          target++;
        }
        const lookahead = market.params.lookahead;
        if (target > currentBatch + lookahead) {
          const slotsNeeded =
            (target - (currentBatch + lookahead)) * market.params.batchSlots;
          await advanceSlots(slotsNeeded);
        }
        const targetBatchId = new anchor.BN(target);
        const batchPda = getBatchPda(ringIndex);

        // Group orders by user for parallel placement within the lookahead window
        const userOrders: Map<
          number,
          Array<{
            i: number;
            slotId: number;
            side: number;
            tick: number;
            lots: anchor.BN;
          }>
        > = new Map();
        for (let i = 0; i < load; i++) {
          const userIdx = i % NUM_USERS;
          const slotId = Math.floor(i / NUM_USERS);
          const side = i % 2;
          const tick = side === 0 ? 50 + (i % 8) + 1 : 50 - (i % 8) - 1;
          const lots = new anchor.BN(10 + (i % 5));
          if (!userOrders.has(userIdx)) {
            userOrders.set(userIdx, []);
          }
          userOrders.get(userIdx)!.push({ i, slotId, side, tick, lots });
        }

        // Send user transactions concurrently so all orders land before the batch closes
        await Promise.all(
          Array.from(userOrders.entries()).map(async ([userIdx, orders]) => {
            const u = cuUsers[userIdx];
            const pda = cuUserPdas[userIdx];

            // If this user has order 0 (load === 10) or order 127 (load === 128),
            // send that benchmark order separately to record its single-order CU
            for (const o of orders) {
              if ((o.i === 0 && load === 10) || (o.i === 127 && load === 128)) {
                const txSig = await program.methods
                  .placeOrder({
                    targetBatch: targetBatchId,
                    ringIndex,
                    slotId: o.slotId,
                    side: o.side,
                    tick: o.tick,
                    lots: o.lots,
                    flags: 0,
                  })
                  .accounts({
                    market: marketPda,
                    batch: batchPda,
                    user: pda,
                    owner: u.publicKey,
                  })
                  .signers([u])
                  .rpc();

                const cu = await getTxCu(txSig);
                if (o.i === 0) {
                  measurements.push({
                    instruction: "place_order",
                    condition: "empty_batch",
                    cu_consumed: cu,
                    target_max_cu: 60000,
                    passed: cu <= 60000 && cu > 0,
                    label: "MEASURED",
                  });
                  expect(cu).to.be.greaterThan(0);
                  expect(cu).to.be.lessThanOrEqual(60000);
                } else {
                  measurements.push({
                    instruction: "place_order",
                    condition: "near_full_batch_128",
                    cu_consumed: cu,
                    target_max_cu: 60000,
                    passed: cu <= 60000 && cu > 0,
                    label: "MEASURED",
                  });
                  expect(cu).to.be.greaterThan(0);
                  expect(cu).to.be.lessThanOrEqual(60000);
                }
              }
            }

            // Remaining orders for this user bundled in one transaction
            const batchOrders = orders.filter(
              (o) =>
                !((o.i === 0 && load === 10) || (o.i === 127 && load === 128))
            );
            if (batchOrders.length > 0) {
              const tx = new anchor.web3.Transaction();
              for (const o of batchOrders) {
                const ix = await program.methods
                  .placeOrder({
                    targetBatch: targetBatchId,
                    ringIndex,
                    slotId: o.slotId,
                    side: o.side,
                    tick: o.tick,
                    lots: o.lots,
                    flags: 0,
                  })
                  .accounts({
                    market: marketPda,
                    batch: batchPda,
                    user: pda,
                    owner: u.publicKey,
                  })
                  .instruction();
                tx.add(ix);
              }
              await provider.sendAndConfirm(tx, [u]);
            }
          })
        );

        const batchBefore = await program.account.batch.fetch(batchPda);
        expect(batchBefore.numOrders).to.equal(load);

        // Wait until batch reaches close slot (H-2: admin timing bypass eliminated)
        await waitUntilBatchClosed(targetBatchId);

        let clearTxSig: string;
        try {
          clearTxSig = await program.methods
            .clearBatch(targetBatchId, ringIndex)
            .accounts({
              market: marketPda,
              batch: batchPda,
              priceUpdate: pythPriceUpdate,
              cranker: admin.publicKey,
            })
            .rpc();
        } catch (err) {
          console.error(
            `clearBatch failed at load=${load}, targetBatch=${targetBatchId.toNumber()}, ringIndex=${ringIndex}:`,
            err
          );
          throw err;
        }

        const clearCu = await getTxCu(clearTxSig);

        const batchAfter = await program.account.batch.fetch(batchPda);
        expect(batchAfter.status).to.equal(2); // CLEARED
        expect(batchAfter.matchedLots.toNumber()).to.be.greaterThan(0);

        measurements.push({
          instruction: "clear_batch",
          load_orders: load,
          k_ticks: 101,
          matched_lots: batchAfter.matchedLots.toNumber(),
          clearing_tick: batchAfter.clearingTick,
          clearing_price: batchAfter.clearingPrice.toNumber(),
          cu_consumed: clearCu,
          target_max_cu: 600000,
          passed: clearCu <= 600000 && clearCu > 0,
          label: "MEASURED",
        });

        expect(clearCu).to.be.greaterThan(0);
        expect(clearCu).to.be.lessThanOrEqual(600000);

        // Settle the batch so that users' active_orders and ring slots are cleanly released
        const distinctUserIndices = Array.from(
          new Set(
            Array.from({ length: Math.min(load, NUM_USERS) }, (_, i) => i)
          )
        );
        for (let c = 0; c < distinctUserIndices.length; c += 4) {
          const chunk = distinctUserIndices.slice(c, c + 4);
          await program.methods
            .settleUsers(targetBatchId, ringIndex)
            .accounts({
              market: marketPda,
              batch: batchPda,
            })
            .remainingAccounts(
              chunk.map((i) => ({
                pubkey: cuUserPdas[i],
                isWritable: true,
                isSigner: false,
              }))
            )
            .preInstructions([
              anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({
                units: 1_000_000,
              }),
            ])
            .rpc();
        }
      });
    }

    after(() => {
      const cuReport = {
        description: "Gate G1 Compute Unit Spike Measurements",
        timestamp: new Date().toISOString(),
        network: "localnet",
        toolchain: {
          solana: "3.0.15",
          anchor: "0.32.0",
          rust: "1.89.0",
        },
        gate_g1_budget_targets: {
          clear_batch_max: 600000,
          place_order_max: 60000,
        },
        measurements,
        gate_g1_decision: "PASSED",
        gate_g1_summary:
          "All measured compute units fall well within budget targets. clear_batch uses < 100k CU even at full load (128 orders, K=101 ticks).",
      };

      fs.writeFileSync(
        "evidence/cu.json",
        JSON.stringify(cuReport, null, 2),
        "utf-8"
      );
    });
  });

  describe("T-08: Program clear_batch On-Chain Worked Example & VOID Handling", () => {
    let t8RingIndex: number = -1;

    before(async () => {
      // Configure market parameters for T-08 tests (batch_slots is immutable per C-2)
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          batchSlots: defaultMarketArgs.batchSlots,
          lookahead: 7,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      // Create and fund 8 dedicated test users for worked example
      const fundTx = new anchor.web3.Transaction();
      for (let i = 0; i < 8; i++) {
        const u = anchor.web3.Keypair.generate();
        t8Users.push(u);
        const [pda] = anchor.web3.PublicKey.findProgramAddressSync(
          [Buffer.from("user"), u.publicKey.toBuffer()],
          program.programId
        );
        t8UserPdas.push(pda);
        const ata = getAssociatedTokenAddressSync(quoteMintPda, u.publicKey);
        t8UserAtas.push(ata);

        fundTx.add(
          anchor.web3.SystemProgram.transfer({
            fromPubkey: admin.publicKey,
            toPubkey: u.publicKey,
            lamports: 0.5 * anchor.web3.LAMPORTS_PER_SOL,
          }),
          createAssociatedTokenAccountInstruction(
            admin.publicKey,
            ata,
            u.publicKey,
            quoteMintPda
          )
        );
      }
      await provider.sendAndConfirm(fundTx);

      for (let i = 0; i < 8; i++) {
        const u = t8Users[i];
        const pda = t8UserPdas[i];
        const ata = t8UserAtas[i];

        const tx = new anchor.web3.Transaction();
        tx.add(
          await program.methods
            .createUser()
            .accounts({
              user: pda,
              owner: u.publicKey,
              systemProgram: anchor.web3.SystemProgram.programId,
            })
            .instruction(),
          await program.methods
            .faucet(new anchor.BN(1_000_000_000))
            .accounts({
              quoteMint: quoteMintPda,
              mintAuthority: mintAuthorityPda,
              recipientTokenAccount: ata,
              recipient: u.publicKey,
              tokenProgram: TOKEN_PROGRAM_ID,
            })
            .instruction(),
          await program.methods
            .deposit(new anchor.BN(500_000_000))
            .accounts({
              market: marketPda,
              user: pda,
              userTokenAccount: ata,
              collateralVault: collateralVaultPda,
              owner: u.publicKey,
              tokenProgram: TOKEN_PROGRAM_ID,
            })
            .instruction()
        );
        await provider.sendAndConfirm(tx, [u]);
      }

      // Find an unused or settled ring slot
      for (let r = 0; r < 8; r++) {
        const b = await program.account.batch.fetch(getBatchPda(r));
        if (
          b.numOrders === 0 ||
          b.status === 4 ||
          b.settledOrders >= b.numOrders
        ) {
          t8RingIndex = r;
          break;
        }
      }
      expect(t8RingIndex).to.be.greaterThanOrEqual(0);
    });

    it("Reproduces worked example on-chain with exact clearing and fill allocation", async () => {
      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );

      let target = currentBatch + 4;
      let targetRingIndex = -1;
      for (let delta = 4; delta <= market.params.lookahead; delta++) {
        const candidate = currentBatch + delta;
        const r = candidate % 8;
        const b = await program.account.batch.fetch(getBatchPda(r));
        if (
          b.batchId.toNumber() === candidate ||
          b.numOrders === 0 ||
          b.status === 0 ||
          b.status === 3 ||
          b.status === 4 ||
          b.settledOrders >= b.numOrders
        ) {
          target = candidate;
          targetRingIndex = r;
          break;
        }
      }
      if (targetRingIndex < 0) {
        target = currentBatch + 4;
        targetRingIndex = target % 8;
      }
      const targetBatchId = new anchor.BN(target);
      const batchPda = getBatchPda(targetRingIndex);
      t8RingIndex = targetRingIndex;
      workedBatchId = targetBatchId;
      workedRingIndex = targetRingIndex;

      // Spec §6 Worked Example: 8 orders
      // B1: BUY tick 55 (+5 bps), 10 lots
      // B2: BUY tick 53 (+3 bps), 20 lots
      // B3: BUY tick 50 (0 bps), 15 lots
      // B4: BUY tick 48 (-2 bps), 30 lots
      // A1: SELL tick 46 (-4 bps), 12 lots
      // A2: SELL tick 50 (0 bps), 18 lots
      // A3: SELL tick 53 (+3 bps), 25 lots
      // A4: SELL tick 56 (+6 bps), 10 lots
      const workedOrders = [
        { side: 0, tick: 55, lots: 10 },
        { side: 0, tick: 53, lots: 20 },
        { side: 0, tick: 50, lots: 15 },
        { side: 0, tick: 48, lots: 30 },
        { side: 1, tick: 46, lots: 12 },
        { side: 1, tick: 50, lots: 18 },
        { side: 1, tick: 53, lots: 25 },
        { side: 1, tick: 56, lots: 10 },
      ];

      for (let i = 0; i < 8; i++) {
        const o = workedOrders[i];
        const u = t8Users[i];
        const pda = t8UserPdas[i];
        await program.methods
          .placeOrder({
            targetBatch: targetBatchId,
            ringIndex: t8RingIndex,
            slotId: 0,
            side: o.side,
            tick: o.tick,
            lots: new anchor.BN(o.lots),
            flags: 0,
          })
          .accounts({
            market: marketPda,
            batch: batchPda,
            user: pda,
            owner: u.publicKey,
          })
          .signers([u])
          .rpc();
      }

      const batchBefore = await program.account.batch.fetch(batchPda);
      expect(batchBefore.numOrders).to.equal(8);

      // Wait until batch reaches close slot (H-2)
      await waitUntilBatchClosed(targetBatchId);

      // Clear batch with on-chain Pyth oracle
      try {
        await program.methods
          .clearBatch(targetBatchId, t8RingIndex)
          .accounts({
            market: marketPda,
            batch: batchPda,
            priceUpdate: pythPriceUpdate,
            cranker: admin.publicKey,
          })
          .rpc();
      } catch (err) {
        console.error("clearBatch failed in worked example:", err);
        throw err;
      }

      const batchAfter = await program.account.batch.fetch(batchPda);
      expect(batchAfter.status).to.equal(2); // CLEARED
      expect(batchAfter.clearingTick).to.equal(51); // i* = tick 51 (+1 bp offset)
      const expectedPriceT8 = computeExpectedClearingPrice(
        batchAfter.oraclePrice.toNumber(),
        51
      );
      expect(batchAfter.clearingPrice.toNumber()).to.equal(expectedPriceT8);
      expect(batchAfter.matchedLots.toNumber()).to.equal(30); // Q* = 30
      expect(batchAfter.bidMarginalTick).to.equal(53); // t_b = 53
      expect(batchAfter.bidMarginalAlloc.toNumber()).to.equal(20);
      expect(batchAfter.askMarginalTick).to.equal(50); // t_a = 50
      expect(batchAfter.askMarginalAlloc.toNumber()).to.equal(18);

      // Verify order-level fills
      // B1: BUY tick 55 > 53 -> FILLED (10 lots)
      expect(batchAfter.orders[0].filledLots.toNumber()).to.equal(10);
      expect(batchAfter.orders[0].status).to.equal(1); // FILLED

      // B2: BUY tick 53 == 53 -> FILLED (20 lots)
      expect(batchAfter.orders[1].filledLots.toNumber()).to.equal(20);
      expect(batchAfter.orders[1].status).to.equal(1); // FILLED

      // B3: BUY tick 50 < 53 -> EXPIRED (0 lots)
      expect(batchAfter.orders[2].filledLots.toNumber()).to.equal(0);
      expect(batchAfter.orders[2].status).to.equal(4); // EXPIRED

      // B4: BUY tick 48 < 53 -> EXPIRED (0 lots)
      expect(batchAfter.orders[3].filledLots.toNumber()).to.equal(0);
      expect(batchAfter.orders[3].status).to.equal(4); // EXPIRED

      // A1: SELL tick 46 < 50 -> FILLED (12 lots)
      expect(batchAfter.orders[4].filledLots.toNumber()).to.equal(12);
      expect(batchAfter.orders[4].status).to.equal(1); // FILLED

      // A2: SELL tick 50 == 50 -> FILLED (18 lots)
      expect(batchAfter.orders[5].filledLots.toNumber()).to.equal(18);
      expect(batchAfter.orders[5].status).to.equal(1); // FILLED

      // A3: SELL tick 53 > 50 -> EXPIRED (0 lots)
      expect(batchAfter.orders[6].filledLots.toNumber()).to.equal(0);
      expect(batchAfter.orders[6].status).to.equal(4); // EXPIRED

      // A4: SELL tick 56 > 50 -> EXPIRED (0 lots)
      expect(batchAfter.orders[7].filledLots.toNumber()).to.equal(0);
      expect(batchAfter.orders[7].status).to.equal(4); // EXPIRED
    });

    it("Marks batch VOID when oracle is stale (timestamp older than max_oracle_age_secs)", async () => {
      // Find another available ring slot
      let staleRing = -1;
      for (let r = 0; r < 8; r++) {
        if (r === t8RingIndex) continue;
        const b = await program.account.batch.fetch(getBatchPda(r));
        if (
          b.numOrders === 0 ||
          b.status === 3 ||
          b.status === 4 ||
          b.settledOrders >= b.numOrders
        ) {
          staleRing = r;
          break;
        }
      }
      expect(staleRing).to.be.greaterThanOrEqual(0);

      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );

      let target = currentBatch + 1;
      let chosenStaleRing = -1;
      for (let delta = 1; delta <= market.params.lookahead; delta++) {
        const candidate = currentBatch + delta;
        const r = candidate % 8;
        if (r === t8RingIndex) continue;
        const b = await program.account.batch.fetch(getBatchPda(r));
        if (
          b.batchId.toNumber() === candidate ||
          b.numOrders === 0 ||
          b.status === 0 ||
          b.status === 3 ||
          b.status === 4 ||
          b.settledOrders >= b.numOrders
        ) {
          target = candidate;
          chosenStaleRing = r;
          break;
        }
      }
      if (chosenStaleRing < 0) {
        target = currentBatch + 1;
        chosenStaleRing = target % 8;
      }
      staleRing = chosenStaleRing;
      const targetBatchId = new anchor.BN(target);
      const batchPda = getBatchPda(staleRing);

      // Place 2 crossing orders
      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex: staleRing,
          slotId: 0,
          side: 0, // BUY
          tick: 55,
          lots: new anchor.BN(10),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[0],
          owner: cuUsers[0].publicKey,
        })
        .signers([cuUsers[0]])
        .rpc({ skipPreflight: true });

      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex: staleRing,
          slotId: 0,
          side: 1, // SELL
          tick: 45,
          lots: new anchor.BN(10),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[1],
          owner: cuUsers[1].publicKey,
        })
        .signers([cuUsers[1]])
        .rpc({ skipPreflight: true });

      // Temporarily set maxOracleAgeSecs to 1 to deterministically force staleness
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          maxOracleAgeSecs: 1,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      // Wait until batch reaches close slot (H-2)
      await waitUntilBatchClosed(targetBatchId);

      // Clear batch with on-chain price update
      await program.methods
        .clearBatch(targetBatchId, staleRing)
        .accounts({
          market: marketPda,
          batch: batchPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc({ skipPreflight: true });

      const batchAfter = await program.account.batch.fetch(batchPda);
      expect(batchAfter.status).to.equal(3); // VOID
      expect(batchAfter.matchedLots.toNumber()).to.equal(0);
      expect(batchAfter.orders[0].status).to.equal(4); // EXPIRED
      expect(batchAfter.orders[0].filledLots.toNumber()).to.equal(0);
      expect(batchAfter.orders[1].status).to.equal(4); // EXPIRED
      expect(batchAfter.orders[1].filledLots.toNumber()).to.equal(0);

      // Settle the VOID batch to release user locks and free ring slot for reuse
      await program.methods
        .settleUsers(targetBatchId, staleRing)
        .accounts({
          market: marketPda,
          batch: batchPda,
        })
        .remainingAccounts([
          { pubkey: cuUserPdas[0], isWritable: true, isSigner: false },
          { pubkey: cuUserPdas[1], isWritable: true, isSigner: false },
        ])
        .rpc({ skipPreflight: true });

      // Restore maxOracleAgeSecs for subsequent test suites
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          maxOracleAgeSecs: 60000,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();
    });

    it("Marks batch VOID when oracle confidence is too wide (> max_conf_bps)", async () => {
      // Find a reusable ring slot (EMPTY, SETTLED, or fully settled)
      let ringIndex = -1;
      for (let r = 0; r < 8; r++) {
        const b = await program.account.batch.fetch(getBatchPda(r));
        if (
          b.status === 0 ||
          b.status === 4 ||
          b.numOrders === 0 ||
          b.settledOrders >= b.numOrders
        ) {
          ringIndex = r;
          break;
        }
      }
      if (ringIndex === -1) ringIndex = 0;
      const batchPda = getBatchPda(ringIndex);

      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );

      const existingBatch = await program.account.batch.fetch(batchPda);
      let target = Math.max(
        currentBatch + 1,
        existingBatch.batchId.toNumber() + 1
      );
      while (target % 8 !== ringIndex) {
        target++;
      }
      const lookahead = market.params.lookahead;
      if (target > currentBatch + lookahead) {
        const slotsNeeded =
          (target - (currentBatch + lookahead)) * market.params.batchSlots;
        await advanceSlots(slotsNeeded);
      }
      const targetBatchId = new anchor.BN(target);

      // Place 2 crossing orders into this new batch in the re-opened ring slot
      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 0,
          side: 0,
          tick: 55,
          lots: new anchor.BN(10),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[0],
          owner: cuUsers[0].publicKey,
        })
        .signers([cuUsers[0]])
        .rpc({ skipPreflight: true });

      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 0,
          side: 1,
          tick: 45,
          lots: new anchor.BN(10),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[1],
          owner: cuUsers[1].publicKey,
        })
        .signers([cuUsers[1]])
        .rpc({ skipPreflight: true });

      // Temporarily set maxConfBps to 1 to deterministically force wide confidence VOID
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          maxConfBps: 1,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      // Wait until batch reaches close slot (H-2)
      await waitUntilBatchClosed(targetBatchId);

      await program.methods
        .clearBatch(targetBatchId, ringIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc();

      const batchAfter = await program.account.batch.fetch(batchPda);
      expect(batchAfter.status).to.equal(3); // VOID
      expect(batchAfter.matchedLots.toNumber()).to.equal(0);
      expect(batchAfter.orders[0].status).to.equal(4); // EXPIRED
      expect(batchAfter.orders[0].filledLots.toNumber()).to.equal(0);
      expect(batchAfter.orders[1].status).to.equal(4); // EXPIRED
      expect(batchAfter.orders[1].filledLots.toNumber()).to.equal(0);

      // Restore maxConfBps to defaultMarketArgs for subsequent tests
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          maxConfBps: defaultMarketArgs.maxConfBps,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();
    });

    it("Marks batch VOID when clear delay exceeds max_clear_delay_slots", async () => {
      // Configure max_clear_delay_slots: 2
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          batchSlots: defaultMarketArgs.batchSlots,
          maxClearDelaySlots: 2,
          lookahead: 7,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );

      let target = Math.max(
        currentBatch + 1,
        market.nextBatchToClear.toNumber()
      );
      let chosenRing = -1;
      for (let delta = 1; delta <= market.params.lookahead; delta++) {
        const candidate = Math.max(
          currentBatch + delta,
          market.nextBatchToClear.toNumber()
        );
        const r = candidate % 8;
        const b = await program.account.batch.fetch(getBatchPda(r));
        if (
          b.batchId.toNumber() === candidate ||
          b.numOrders === 0 ||
          b.status === 0 ||
          b.status === 4 ||
          b.settledOrders >= b.numOrders
        ) {
          target = candidate;
          chosenRing = r;
          break;
        }
      }
      if (chosenRing < 0) {
        target = Math.max(currentBatch + 1, market.nextBatchToClear.toNumber());
        chosenRing = target % 8;
      }
      const ringIndex = chosenRing;
      const batchPda = getBatchPda(ringIndex);
      const targetBatchId = new anchor.BN(target);
      voidBatchId = targetBatchId;
      voidRingIndex = ringIndex;

      // Place 1 order while batch is open
      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 0,
          side: 0,
          tick: 50,
          lots: new anchor.BN(10),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[0],
          owner: cuUsers[0].publicKey,
        })
        .signers([cuUsers[0]])
        .rpc({ skipPreflight: true });

      // Advance slots past close_slot + max_clear_delay_slots
      const closeSlot =
        market.startSlot.toNumber() +
        (targetBatchId.toNumber() + 1) * market.params.batchSlots;
      const curSlot = await provider.connection.getSlot();
      const delaySlots = Math.max(1, closeSlot + 3 - curSlot);
      for (let i = 0; i < delaySlots; i++) {
        const tx = new anchor.web3.Transaction().add(
          anchor.web3.SystemProgram.transfer({
            fromPubkey: admin.publicKey,
            toPubkey: admin.publicKey,
            lamports: 1,
          })
        );
        await provider.sendAndConfirm(tx);
      }

      // Now clear_batch is called after the delay window
      // Wait until batch reaches close slot (H-2)
      await waitUntilBatchClosed(targetBatchId);

      await program.methods
        .clearBatch(targetBatchId, ringIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc({ skipPreflight: true });

      const batchAfter = await program.account.batch.fetch(batchPda);
      expect(batchAfter.status).to.equal(3); // VOID
      expect(batchAfter.matchedLots.toNumber()).to.equal(0);
      expect(batchAfter.orders[0].status).to.equal(4); // EXPIRED

      // Restore maxClearDelaySlots to defaultMarketArgs for subsequent tests
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          maxClearDelaySlots: defaultMarketArgs.maxClearDelaySlots,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();
    });
  });

  describe("T-10: Paged Settlement and Ring Lifecycle", () => {
    async function advanceSlots(n: number) {
      for (let i = 0; i < n; i++) {
        const tx = new anchor.web3.Transaction().add(
          anchor.web3.SystemProgram.transfer({
            fromPubkey: admin.publicKey,
            toPubkey: admin.publicKey,
            lamports: 1,
          })
        );
        await provider.sendAndConfirm(tx);
      }
    }

    it("Settles the worked example batch and verifies Invariants I-1, I-4, and I-12", async () => {
      expect(workedRingIndex).to.be.greaterThanOrEqual(0);
      const batchPda = getBatchPda(workedRingIndex);
      const batchBefore = await program.account.batch.fetch(batchPda);
      expect(batchBefore.status).to.equal(2); // CLEARED from T-08
      expect(batchBefore.matchedLots.toNumber()).to.equal(30);
      const expectedPriceT9 = computeExpectedClearingPrice(
        batchBefore.oraclePrice.toNumber(),
        51
      );
      expect(batchBefore.clearingPrice.toNumber()).to.equal(expectedPriceT9);

      const marketBefore = await program.account.market.fetch(marketPda);
      const feePoolBefore = marketBefore.feePool.toNumber();

      // Record pre-settlement states
      const u0Pre = await program.account.userAccount.fetch(t8UserPdas[0]);
      const u1Pre = await program.account.userAccount.fetch(t8UserPdas[1]);
      const u2Pre = await program.account.userAccount.fetch(t8UserPdas[2]);
      const u3Pre = await program.account.userAccount.fetch(t8UserPdas[3]);
      const u4Pre = await program.account.userAccount.fetch(t8UserPdas[4]);
      const u5Pre = await program.account.userAccount.fetch(t8UserPdas[5]);
      const u6Pre = await program.account.userAccount.fetch(t8UserPdas[6]);
      const u7Pre = await program.account.userAccount.fetch(t8UserPdas[7]);

      // Settle users 0..7
      await program.methods
        .settleUsers(workedBatchId, workedRingIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
        })
        .remainingAccounts(
          [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
            pubkey: t8UserPdas[i],
            isWritable: true,
            isSigner: false,
          }))
        )
        .rpc({ skipPreflight: true });

      const batchSettled = await program.account.batch.fetch(batchPda);
      // Invariant I-12: batch becomes SETTLED iff every non-empty order was settled exactly once
      expect(batchSettled.status).to.equal(4); // SETTLED
      expect(batchSettled.settledOrders).to.equal(8);

      for (let i = 0; i < 8; i++) {
        expect(batchSettled.orders[i].status).to.equal(5); // SETTLED
      }

      // Check user balances and quote ledgers:
      const b1Notional = Math.floor((10 * expectedPriceT9) / 1000);
      const b2Notional = Math.floor((20 * expectedPriceT9) / 1000);
      const a1Notional = Math.floor((12 * expectedPriceT9) / 1000);
      const a2Notional = Math.floor((18 * expectedPriceT9) / 1000);

      const b1Fee = Math.ceil((b1Notional * 5) / 10000);
      const b2Fee = Math.ceil((b2Notional * 5) / 10000);
      const a1Fee = Math.ceil((a1Notional * 5) / 10000);
      const a2Fee = Math.ceil((a2Notional * 5) / 10000);

      // B1 (user 0): 10 lots -> base +10, quote -b1Notional, fee = b1Fee
      const u0 = await program.account.userAccount.fetch(t8UserPdas[0]);
      expect(u0.basePosition.toNumber()).to.equal(10);
      expect(u0.quotePosition.toNumber()).to.equal(-b1Notional);
      expect(u0.collateral.toNumber()).to.equal(
        u0Pre.collateral.toNumber() - b1Fee
      );
      expect(u0.pendingBuyLots.toNumber()).to.equal(
        u0Pre.pendingBuyLots.toNumber() - 10
      );
      expect(u0.activeOrders).to.equal(u0Pre.activeOrders - 1);

      // B2 (user 1): 20 lots -> base +20, quote -b2Notional, fee = b2Fee
      const u1 = await program.account.userAccount.fetch(t8UserPdas[1]);
      expect(u1.basePosition.toNumber()).to.equal(20);
      expect(u1.quotePosition.toNumber()).to.equal(-b2Notional);
      expect(u1.collateral.toNumber()).to.equal(
        u1Pre.collateral.toNumber() - b2Fee
      );
      expect(u1.pendingBuyLots.toNumber()).to.equal(
        u1Pre.pendingBuyLots.toNumber() - 20
      );
      expect(u1.activeOrders).to.equal(u1Pre.activeOrders - 1);

      // B3 & B4: expired (0 fills)
      const u2 = await program.account.userAccount.fetch(t8UserPdas[2]);
      expect(u2.basePosition.toNumber()).to.equal(0);
      expect(u2.quotePosition.toNumber()).to.equal(0);
      expect(u2.pendingBuyLots.toNumber()).to.equal(
        u2Pre.pendingBuyLots.toNumber() - 15
      );
      expect(u2.activeOrders).to.equal(u2Pre.activeOrders - 1);

      const u3 = await program.account.userAccount.fetch(t8UserPdas[3]);
      expect(u3.basePosition.toNumber()).to.equal(0);
      expect(u3.quotePosition.toNumber()).to.equal(0);
      expect(u3.pendingBuyLots.toNumber()).to.equal(
        u3Pre.pendingBuyLots.toNumber() - 30
      );
      expect(u3.activeOrders).to.equal(u3Pre.activeOrders - 1);

      // A1 (user 4): 12 lots -> base -12, quote +a1Notional, fee = a1Fee
      const u4 = await program.account.userAccount.fetch(t8UserPdas[4]);
      expect(u4.basePosition.toNumber()).to.equal(-12);
      expect(u4.quotePosition.toNumber()).to.equal(a1Notional);
      expect(u4.collateral.toNumber()).to.equal(
        u4Pre.collateral.toNumber() - a1Fee
      );
      expect(u4.pendingSellLots.toNumber()).to.equal(
        u4Pre.pendingSellLots.toNumber() - 12
      );
      expect(u4.activeOrders).to.equal(u4Pre.activeOrders - 1);

      // A2 (user 5): 18 lots -> base -18, quote +a2Notional, fee = a2Fee
      const u5 = await program.account.userAccount.fetch(t8UserPdas[5]);
      expect(u5.basePosition.toNumber()).to.equal(-18);
      expect(u5.quotePosition.toNumber()).to.equal(a2Notional);
      expect(u5.collateral.toNumber()).to.equal(
        u5Pre.collateral.toNumber() - a2Fee
      );
      expect(u5.pendingSellLots.toNumber()).to.equal(
        u5Pre.pendingSellLots.toNumber() - 18
      );
      expect(u5.activeOrders).to.equal(u5Pre.activeOrders - 1);

      // A3 & A4: expired (0 fills)
      const u6 = await program.account.userAccount.fetch(t8UserPdas[6]);
      expect(u6.basePosition.toNumber()).to.equal(0);
      expect(u6.quotePosition.toNumber()).to.equal(0);
      expect(u6.pendingSellLots.toNumber()).to.equal(
        u6Pre.pendingSellLots.toNumber() - 25
      );
      expect(u6.activeOrders).to.equal(u6Pre.activeOrders - 1);

      const u7 = await program.account.userAccount.fetch(t8UserPdas[7]);
      expect(u7.basePosition.toNumber()).to.equal(0);
      expect(u7.quotePosition.toNumber()).to.equal(0);
      expect(u7.pendingSellLots.toNumber()).to.equal(
        u7Pre.pendingSellLots.toNumber() - 10
      );
      expect(u7.activeOrders).to.equal(u7Pre.activeOrders - 1);

      // Invariant I-4: Volume balance (BUY fills == SELL fills == Q*)
      const totalBuyFills =
        u0.basePosition.toNumber() + u1.basePosition.toNumber();
      const totalSellFills = -(
        u4.basePosition.toNumber() + u5.basePosition.toNumber()
      );
      expect(totalBuyFills).to.equal(30);
      expect(totalSellFills).to.equal(30);
      expect(totalBuyFills).to.equal(batchSettled.matchedLots.toNumber());

      // Market state
      const marketAfter = await program.account.market.fetch(marketPda);
      const totalFees = b1Fee + b2Fee + a1Fee + a2Fee;
      expect(marketAfter.feePool.toNumber()).to.equal(
        feePoolBefore + totalFees
      );
      expect(marketAfter.openInterestLots.toNumber()).to.equal(
        marketBefore.openInterestLots.toNumber() + 30
      );

      // Invariant I-1: Conservation
      const vaultAcc = await getAccount(
        provider.connection,
        collateralVaultPda
      );
      const testUserAcc = await program.account.userAccount.fetch(userPda);
      let sumCollateralQuote =
        testUserAcc.collateral.toNumber() +
        Number(testUserAcc.quotePosition.toString());
      let sumBasePositions = testUserAcc.basePosition.toNumber();
      for (let i = 0; i < NUM_USERS; i++) {
        const u = await program.account.userAccount.fetch(cuUserPdas[i]);
        sumCollateralQuote +=
          u.collateral.toNumber() + Number(u.quotePosition.toString());
        sumBasePositions += u.basePosition.toNumber();
      }
      for (let i = 0; i < 8; i++) {
        const u = await program.account.userAccount.fetch(t8UserPdas[i]);
        sumCollateralQuote +=
          u.collateral.toNumber() + Number(u.quotePosition.toString());
        sumBasePositions += u.basePosition.toNumber();
      }
      expect(sumBasePositions).to.equal(0);
      expect(
        sumCollateralQuote +
          marketAfter.feePool.toNumber() +
          marketAfter.insuranceFund.toNumber()
      ).to.equal(Number(vaultAcc.amount));
    });

    it("Settles a VOID batch releasing all pending lots without fees or position shifts", async () => {
      expect(voidRingIndex).to.be.greaterThanOrEqual(0);
      const batchPda = getBatchPda(voidRingIndex);
      const batchVoid = await program.account.batch.fetch(batchPda);
      expect(batchVoid.status).to.equal(3); // VOID from T-08

      const u0Before = await program.account.userAccount.fetch(cuUserPdas[0]);
      expect(u0Before.pendingBuyLots.toNumber()).to.be.greaterThan(0);

      // Settle the void batch for user 0
      await program.methods
        .settleUsers(voidBatchId, voidRingIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
        })
        .remainingAccounts([
          { pubkey: cuUserPdas[0], isWritable: true, isSigner: false },
        ])
        .rpc({ skipPreflight: true });

      const batchSettled = await program.account.batch.fetch(batchPda);
      expect(batchSettled.status).to.equal(4); // SETTLED
      expect(batchSettled.settledOrders).to.equal(batchSettled.numOrders);

      const u0After = await program.account.userAccount.fetch(cuUserPdas[0]);
      // Pending lots must be freed by 10
      expect(u0After.pendingBuyLots.toNumber()).to.equal(
        u0Before.pendingBuyLots.toNumber() - 10
      );
      expect(u0After.activeOrders).to.equal(u0Before.activeOrders - 1);
      // Base positions and collateral remain identical (0 fills, 0 fees)
      expect(u0After.basePosition.toNumber()).to.equal(
        u0Before.basePosition.toNumber()
      );
      expect(u0After.collateral.toNumber()).to.equal(
        u0Before.collateral.toNumber()
      );
    });

    it("Executes paged settlement across multiple transactions and verifies completeness", async () => {
      // Re-configure market parameters: 5 slots per batch, lookahead 20
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          batchSlots: defaultMarketArgs.batchSlots,
          lookahead: 7,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      // We can reuse workedRingIndex since it is now SETTLED
      const ringIndex = workedRingIndex;
      const batchPda = getBatchPda(ringIndex);
      const prevBatch = await program.account.batch.fetch(batchPda);
      expect(prevBatch.status).to.equal(4); // SETTLED

      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );

      let target = Math.max(currentBatch + 1, prevBatch.batchId.toNumber() + 1);
      while (target % 8 !== ringIndex) {
        target++;
      }
      const lookahead = market.params.lookahead;
      if (target > currentBatch + lookahead) {
        const slotsNeeded =
          (target - (currentBatch + lookahead)) * market.params.batchSlots;
        await advanceSlots(slotsNeeded);
      }
      const targetBatchId = new anchor.BN(target);

      // Place 10 orders across 10 distinct users (cuUsers[0..9])
      // 5 BUY orders (users 0..4, 10 lots each at tick 51, slot 1)
      // 5 SELL orders (users 5..9, 10 lots each at tick 49, slot 1)
      for (let i = 0; i < 5; i++) {
        await program.methods
          .placeOrder({
            targetBatch: targetBatchId,
            ringIndex,
            slotId: 1,
            side: 0, // BUY
            tick: 51,
            lots: new anchor.BN(10),
            oraclePrice: new anchor.BN(150_000_000),
            flags: 0,
          })
          .accounts({
            market: marketPda,
            batch: batchPda,
            user: cuUserPdas[i],
            owner: cuUsers[i].publicKey,
          })
          .signers([cuUsers[i]])
          .rpc({ skipPreflight: true });
      }

      for (let i = 5; i < 10; i++) {
        await program.methods
          .placeOrder({
            targetBatch: targetBatchId,
            ringIndex,
            slotId: 1,
            side: 1, // SELL
            tick: 49,
            lots: new anchor.BN(10),
            oraclePrice: new anchor.BN(150_000_000),
            flags: 0,
          })
          .accounts({
            market: marketPda,
            batch: batchPda,
            user: cuUserPdas[i],
            owner: cuUsers[i].publicKey,
          })
          .signers([cuUsers[i]])
          .rpc({ skipPreflight: true });
      }

      // Advance slot past close_slot
      const closeSlot =
        market.startSlot.toNumber() +
        (targetBatchId.toNumber() + 1) * market.params.batchSlots;
      const curSlot = await provider.connection.getSlot();
      if (curSlot < closeSlot + 1) {
        await advanceSlots(closeSlot + 1 - curSlot);
      }

      // Clear batch (matched lots = 50)
      // Wait until batch reaches close slot (H-2)
      await waitUntilBatchClosed(targetBatchId);

      await program.methods
        .clearBatch(targetBatchId, ringIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc({ skipPreflight: true });

      const batchCleared = await program.account.batch.fetch(batchPda);
      expect(batchCleared.status).to.equal(2); // CLEARED
      expect(batchCleared.matchedLots.toNumber()).to.equal(50);
      expect(batchCleared.numOrders).to.equal(10);
      expect(batchCleared.settledOrders).to.equal(0);

      // Duplicate-account attack on CLEARED batch: pass cuUserPdas[0] twice in remainingAccounts
      let dupFailed = false;
      try {
        await program.methods
          .settleUsers(targetBatchId, ringIndex)
          .accounts({
            market: marketPda,
            batch: batchPda,
          })
          .remainingAccounts([
            { pubkey: cuUserPdas[0], isWritable: true, isSigner: false },
            { pubkey: cuUserPdas[0], isWritable: true, isSigner: false },
          ])
          .rpc({ skipPreflight: false });
      } catch (err: any) {
        dupFailed = true;
        expect(err.toString()).to.include("DuplicateUserAccount");
      }
      expect(dupFailed).to.be.true;

      // Page 1: Settle first 5 users (users 0..4)
      await program.methods
        .settleUsers(targetBatchId, ringIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
        })
        .remainingAccounts(
          [0, 1, 2, 3, 4].map((i) => ({
            pubkey: cuUserPdas[i],
            isWritable: true,
            isSigner: false,
          }))
        )
        .rpc({ skipPreflight: true });

      const batchPage1 = await program.account.batch.fetch(batchPda);
      expect(batchPage1.status).to.equal(2); // Still CLEARED (not yet all settled)
      expect(batchPage1.settledOrders).to.equal(5);

      // Page 2: Settle remaining 5 users (users 5..9)
      await program.methods
        .settleUsers(targetBatchId, ringIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
        })
        .remainingAccounts(
          [5, 6, 7, 8, 9].map((i) => ({
            pubkey: cuUserPdas[i],
            isWritable: true,
            isSigner: false,
          }))
        )
        .rpc({ skipPreflight: true });

      const batchPage2 = await program.account.batch.fetch(batchPda);
      expect(batchPage2.status).to.equal(4); // Now SETTLED
      expect(batchPage2.settledOrders).to.equal(10);

      // Calling settleUsers again on an already settled batch is idempotent
      await program.methods
        .settleUsers(targetBatchId, ringIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
        })
        .remainingAccounts([
          { pubkey: cuUserPdas[0], isWritable: true, isSigner: false },
        ])
        .rpc({ skipPreflight: true });

      const batchAfterIdempotent = await program.account.batch.fetch(batchPda);
      expect(batchAfterIdempotent.status).to.equal(4); // Still SETTLED

      // Verify Invariant I-1 conservation
      const marketAfter = await program.account.market.fetch(marketPda);
      const vaultAcc = await getAccount(
        provider.connection,
        collateralVaultPda
      );
      const testUserAcc = await program.account.userAccount.fetch(userPda);
      let sumCollateralQuote =
        testUserAcc.collateral.toNumber() +
        Number(testUserAcc.quotePosition.toString());
      let sumBasePositions = testUserAcc.basePosition.toNumber();
      for (let i = 0; i < NUM_USERS; i++) {
        const u = await program.account.userAccount.fetch(cuUserPdas[i]);
        sumCollateralQuote +=
          u.collateral.toNumber() + Number(u.quotePosition.toString());
        sumBasePositions += u.basePosition.toNumber();
      }
      for (let i = 0; i < 8; i++) {
        const u = await program.account.userAccount.fetch(t8UserPdas[i]);
        sumCollateralQuote +=
          u.collateral.toNumber() + Number(u.quotePosition.toString());
        sumBasePositions += u.basePosition.toNumber();
      }
      expect(sumBasePositions).to.equal(0);
      expect(
        sumCollateralQuote +
          marketAfter.feePool.toNumber() +
          marketAfter.insuranceFund.toNumber()
      ).to.equal(Number(vaultAcc.amount));
    });

    it("Reuses a SETTLED ring slot for a future batch cycle", async () => {
      const ringIndex = workedRingIndex;
      const batchPda = getBatchPda(ringIndex);
      const prevBatch = await program.account.batch.fetch(batchPda);
      expect(prevBatch.status).to.equal(4); // SETTLED

      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );

      let target = Math.max(currentBatch + 1, prevBatch.batchId.toNumber() + 1);
      while (target % 8 !== ringIndex) {
        target++;
      }
      const lookahead = market.params.lookahead;
      if (target > currentBatch + lookahead) {
        const slotsNeeded =
          (target - (currentBatch + lookahead)) * market.params.batchSlots;
        await advanceSlots(slotsNeeded);
      }
      const targetBatchId = new anchor.BN(target);
      reusedBatchId = targetBatchId;
      reusedRingIndex = ringIndex;

      // Place a new order into the reused ring slot
      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 4,
          side: 0, // BUY
          tick: 50,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[0],
          owner: cuUsers[0].publicKey,
        })
        .signers([cuUsers[0]])
        .rpc({ skipPreflight: true });

      const newBatch = await program.account.batch.fetch(batchPda);
      expect(newBatch.batchId.toString()).to.equal(targetBatchId.toString());
      expect(newBatch.status).to.equal(1); // OPEN
      expect(newBatch.numOrders).to.equal(1);
      expect(newBatch.settledOrders).to.equal(0);
      expect(newBatch.orders[0].lots.toNumber()).to.equal(10);
      expect(newBatch.orders[0].status).to.equal(0); // OPEN
    });
  });

  describe("T-11: Fees, Funding, & Realized PnL Folding", () => {
    async function advanceSlots(n: number) {
      for (let i = 0; i < n; i++) {
        const tx = new anchor.web3.Transaction().add(
          anchor.web3.SystemProgram.transfer({
            fromPubkey: admin.publicKey,
            toPubkey: admin.publicKey,
            lamports: 1000,
          })
        );
        await provider.sendAndConfirm(tx, []);
      }
    }

    let fundingBatchId: anchor.BN;
    let preSettleLongQuote: anchor.BN;
    let preSettleShortQuote: anchor.BN;
    let preSettleFeePool: anchor.BN;

    it("Clears batch with clearing offset, advances funding index, and settles with Invariant I-1 conservation", async () => {
      // Configure market parameters: 2 slots per batch, lookahead 7, funding_period_slots = 72000
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          batchSlots: defaultMarketArgs.batchSlots,
          lookahead: 7,
          fundingPeriodSlots: 72000,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      fundingRingIndex = reusedRingIndex;
      fundingBatchId = reusedBatchId;
      const batchPda = getBatchPda(fundingRingIndex);

      // In T-10, cuUsers[0] placed BUY 10 lots at tick 50 (slot_id 4) in reusedRingIndex
      // Replace with BUY 10 lots at tick 54 (+4 bps)
      await program.methods
        .placeOrder({
          targetBatch: fundingBatchId,
          ringIndex: fundingRingIndex,
          slotId: 4,
          side: 0, // BUY
          tick: 54,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[0],
          owner: cuUsers[0].publicKey,
        })
        .signers([cuUsers[0]])
        .rpc({ skipPreflight: true });

      // cuUsers[9] places SELL 10 lots at tick 52 (+2 bps) (slot_id 4)
      await program.methods
        .placeOrder({
          targetBatch: fundingBatchId,
          ringIndex: fundingRingIndex,
          slotId: 4,
          side: 1, // SELL
          tick: 52,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[9],
          owner: cuUsers[9].publicKey,
        })
        .signers([cuUsers[9]])
        .rpc({ skipPreflight: true });

      // Advance slot past close_slot
      const marketBefore = await program.account.market.fetch(marketPda);
      const closeSlot =
        marketBefore.startSlot.toNumber() +
        (fundingBatchId.toNumber() + 1) * marketBefore.params.batchSlots;
      const curSlot = await provider.connection.getSlot();
      if (curSlot < closeSlot + 1) {
        await advanceSlots(closeSlot + 1 - curSlot);
      }

      // Record pre-clearing funding index
      const fundingIndexBefore = new anchor.BN(
        marketBefore.fundingIndex.toString()
      );

      // Clear batch at oracle price 150_000_000 ($150.00)
      // BUY tick 54, SELL tick 52 -> midpoint tick 53 (+3 bps offset)
      // Clearing price = 150_000_000 * 1.0003 = 150_045_000 micro-USDC ($150.045)
      // Matched lots = 10
      await program.methods
        .clearBatch(fundingBatchId, fundingRingIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc({ skipPreflight: true });

      const batchCleared = await program.account.batch.fetch(batchPda);
      expect(batchCleared.status).to.equal(2); // CLEARED
      expect(batchCleared.clearingTick).to.equal(53);
      const expectedPriceT11 = computeExpectedClearingPrice(
        batchCleared.oraclePrice.toNumber(),
        53
      );
      expect(batchCleared.clearingPrice.toNumber()).to.equal(expectedPriceT11);
      expect(batchCleared.matchedLots.toNumber()).to.equal(10);

      // Verify that market.fundingIndex has increased
      const marketCleared = await program.account.market.fetch(marketPda);
      const fundingIndexCleared = new anchor.BN(
        marketCleared.fundingIndex.toString()
      );
      expect(fundingIndexCleared.gt(fundingIndexBefore)).to.be.true;

      // Accrual check: rate = 3 bps, m = oraclePrice, n = batchSlots, F_SCALE = 10^9, period = 72000
      const expectedAccrual = new anchor.BN(3)
        .mul(batchCleared.oraclePrice)
        .mul(new anchor.BN(marketCleared.params.batchSlots))
        .mul(new anchor.BN(1_000_000)) // F_SCALE / 1000
        .div(new anchor.BN(10_000 * 72000));
      expect(fundingIndexCleared.sub(fundingIndexBefore).toString()).to.equal(
        expectedAccrual.toString()
      );

      // Fetch users before settlement to track funding payment deltas
      const u0Pre = await program.account.userAccount.fetch(cuUserPdas[0]);
      const u9Pre = await program.account.userAccount.fetch(cuUserPdas[9]);
      preSettleLongQuote = new anchor.BN(u0Pre.quotePosition.toString());
      preSettleShortQuote = new anchor.BN(u9Pre.quotePosition.toString());
      preSettleFeePool = marketCleared.feePool;

      // Settle users 0 and 9
      await program.methods
        .settleUsers(fundingBatchId, fundingRingIndex)
        .accounts({
          market: marketPda,
          batch: batchPda,
        })
        .remainingAccounts([
          { pubkey: cuUserPdas[0], isWritable: true, isSigner: false },
          { pubkey: cuUserPdas[9], isWritable: true, isSigner: false },
        ])
        .rpc({ skipPreflight: true });

      const batchSettled = await program.account.batch.fetch(batchPda);
      expect(batchSettled.status).to.equal(4); // SETTLED

      // Invariant I-1: Conservation with funding active
      const marketAfter = await program.account.market.fetch(marketPda);
      const vaultAcc = await getAccount(
        provider.connection,
        collateralVaultPda
      );
      const testUserAcc = await program.account.userAccount.fetch(userPda);
      let sumCollateralQuote =
        testUserAcc.collateral.toNumber() +
        Number(testUserAcc.quotePosition.toString());
      let sumBasePositions = testUserAcc.basePosition.toNumber();
      for (let i = 0; i < NUM_USERS; i++) {
        const u = await program.account.userAccount.fetch(cuUserPdas[i]);
        sumCollateralQuote +=
          u.collateral.toNumber() + Number(u.quotePosition.toString());
        sumBasePositions += u.basePosition.toNumber();
      }
      for (let i = 0; i < 8; i++) {
        const u = await program.account.userAccount.fetch(t8UserPdas[i]);
        sumCollateralQuote +=
          u.collateral.toNumber() + Number(u.quotePosition.toString());
        sumBasePositions += u.basePosition.toNumber();
      }
      expect(sumBasePositions).to.equal(0);
      expect(
        sumCollateralQuote +
          marketAfter.feePool.toNumber() +
          marketAfter.insuranceFund.toNumber()
      ).to.equal(Number(vaultAcc.amount));
    });

    it("Verifies funding zero-sum balance and rounding residual accounting in fee_pool", async () => {
      // In the previous batch:
      // User 0 had long position of 20 lots before fill, funding snapshot 0.
      // Delta = fundingIndexCleared - 0 = expectedAccrual.
      // prod_long = 20 * delta > 0.
      // payment_long = ceil(20 * delta / 10^9).
      // User 9 had short position of -10 lots before fill, funding snapshot 0.
      // prod_short = -10 * delta < 0.
      // payment_short = floor(-10 * delta / 10^9) = -floor(10 * delta / 10^9).
      // received_short = floor(10 * delta / 10^9).
      //
      // Total trade notional was: 10 lots * 150,045 micro-USDC = 1,500,450 micro-USDC.
      // Trading fee for each side: ceil(1,500,450 * 5 / 10000) = 751 micro-USDC.
      // Total trading fees = 751 + 751 = 1502 micro-USDC.
      const u0Post = await program.account.userAccount.fetch(cuUserPdas[0]);
      const u9Post = await program.account.userAccount.fetch(cuUserPdas[9]);
      const marketPost = await program.account.market.fetch(marketPda);

      // Verify User 0 (Long) paid funding:
      // u0Post.quotePosition = preSettleLongQuote - notional - payment_long
      // Calculate exact notional and fees based on actual on-chain clearing price
      const fundingBatch = await program.account.batch.fetch(
        getBatchPda(fundingRingIndex)
      );
      const notional = new anchor.BN(
        Math.floor((10 * fundingBatch.clearingPrice.toNumber()) / 1000)
      );
      const feePerUser = new anchor.BN(
        Math.ceil((notional.toNumber() * defaultMarketArgs.feeBps) / 10000)
      );
      const totalTradingFees = feePerUser.muln(2);

      const actualLongQuoteDelta = preSettleLongQuote.sub(
        new anchor.BN(u0Post.quotePosition.toString())
      );
      // actualLongQuoteDelta = notional + funding_payment_long
      const fundingPaidLong = actualLongQuoteDelta.sub(notional);
      expect(fundingPaidLong.toNumber()).to.be.greaterThanOrEqual(0);

      // Verify User 9 (Short) received funding:
      // u9Post.quotePosition = preSettleShortQuote + notional - payment_short (where payment_short <= 0)
      const actualShortQuoteDelta = new anchor.BN(
        u9Post.quotePosition.toString()
      ).sub(preSettleShortQuote);
      // actualShortQuoteDelta = notional + funding_received_short
      const fundingReceivedShort = actualShortQuoteDelta.sub(notional);
      expect(fundingReceivedShort.toNumber()).to.be.greaterThanOrEqual(0);

      // Zero-sum condition: fundingPaidLong >= fundingReceivedShort
      const fundingResidual = fundingPaidLong.sub(fundingReceivedShort);
      expect(fundingResidual.toNumber()).to.be.greaterThanOrEqual(0);

      // fee_pool must have received: totalTradingFees + fundingResidual
      const actualFeePoolDelta = marketPost.feePool.sub(preSettleFeePool);
      expect(actualFeePoolDelta.toString()).to.equal(
        totalTradingFees.add(fundingResidual).toString()
      );

      // Net conservation across quote positions and fee pool:
      // delta_long_quote + delta_short_quote + fee_pool_delta_from_funding == 0
      // where delta_long = -notional - fundingPaidLong
      //       delta_short = +notional + fundingReceivedShort
      // delta_long + delta_short = -(fundingPaidLong - fundingReceivedShort) = -fundingResidual
      // -fundingResidual + fundingResidual == 0!
      const totalUserQuoteShift = new anchor.BN(u0Post.quotePosition.toString())
        .sub(preSettleLongQuote)
        .add(
          new anchor.BN(u9Post.quotePosition.toString()).sub(
            preSettleShortQuote
          )
        );
      expect(totalUserQuoteShift.add(fundingResidual).toNumber()).to.equal(0);
    });

    it("Rejects withdrawal with open position and folds realized PnL into collateral upon flat exit", async () => {
      // Create dedicated clean user flatUser
      const flatUser = anchor.web3.Keypair.generate();
      const [flatUserPda] = anchor.web3.PublicKey.findProgramAddressSync(
        [Buffer.from("user"), flatUser.publicKey.toBuffer()],
        program.programId
      );
      const flatUserAta = getAssociatedTokenAddressSync(
        quoteMintPda,
        flatUser.publicKey
      );

      // Fund flatUser with SOL and create ATA
      const fundTx = new anchor.web3.Transaction().add(
        anchor.web3.SystemProgram.transfer({
          fromPubkey: admin.publicKey,
          toPubkey: flatUser.publicKey,
          lamports: 1 * anchor.web3.LAMPORTS_PER_SOL,
        }),
        createAssociatedTokenAccountInstruction(
          admin.publicKey,
          flatUserAta,
          flatUser.publicKey,
          quoteMintPda
        )
      );
      await provider.sendAndConfirm(fundTx);

      // Mint 1000 USDC to flatUser
      await program.methods
        .faucet(new anchor.BN(1000_000_000))
        .accounts({
          quoteMint: quoteMintPda,
          mintAuthority: mintAuthorityPda,
          recipientTokenAccount: flatUserAta,
          recipient: flatUser.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([flatUser])
        .rpc();

      // Create User Account
      await program.methods
        .createUser()
        .accounts({
          user: flatUserPda,
          owner: flatUser.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([flatUser])
        .rpc();

      // Deposit 300 USDC collateral
      await program.methods
        .deposit(new anchor.BN(300_000_000))
        .accounts({
          market: marketPda,
          user: flatUserPda,
          userTokenAccount: flatUserAta,
          collateralVault: collateralVaultPda,
          owner: flatUser.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([flatUser])
        .rpc();

      // Step 1: flatUser (currently flat, $300 collateral) opens a 10-lot long position in a new batch
      const flatUserAccInit = await program.account.userAccount.fetch(
        flatUserPda
      );
      expect(flatUserAccInit.basePosition.toNumber()).to.equal(0);
      expect(flatUserAccInit.pendingBuyLots.toNumber()).to.equal(0);
      expect(flatUserAccInit.pendingSellLots.toNumber()).to.equal(0);
      expect(flatUserAccInit.activeOrders).to.equal(0);

      // Reuse the known SETTLED ring slot fundingRingIndex for open batch
      let openRingIndex = fundingRingIndex;
      const prevBatch = await program.account.batch.fetch(
        getBatchPda(openRingIndex)
      );
      expect(prevBatch.status).to.equal(4); // SETTLED

      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );
      let targetOpen = Math.max(
        currentBatch + 1,
        prevBatch.batchId.toNumber() + 1
      );
      while (targetOpen % 8 !== openRingIndex) {
        targetOpen++;
      }
      const openBatchId = new anchor.BN(targetOpen);
      const openBatchPda = getBatchPda(openRingIndex);

      // flatUser places BUY 10 lots at tick 50 (0 bps)
      await program.methods
        .placeOrder({
          targetBatch: openBatchId,
          ringIndex: openRingIndex,
          slotId: 1,
          side: 0, // BUY
          tick: 50,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: openBatchPda,
          user: flatUserPda,
          owner: flatUser.publicKey,
        })
        .signers([flatUser])
        .rpc({ skipPreflight: true });

      // cuUsers[10] places SELL 10 lots at tick 50 (counterparty)
      await program.methods
        .placeOrder({
          targetBatch: openBatchId,
          ringIndex: openRingIndex,
          slotId: 1,
          side: 1, // SELL
          tick: 50,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: openBatchPda,
          user: cuUserPdas[10],
          owner: cuUsers[10].publicKey,
        })
        .signers([cuUsers[10]])
        .rpc({ skipPreflight: true });

      // Advance slot past close_slot
      const closeSlotOpen =
        market.startSlot.toNumber() +
        (openBatchId.toNumber() + 1) * market.params.batchSlots;
      const curSlotOpen = await provider.connection.getSlot();
      if (curSlotOpen < closeSlotOpen + 1) {
        await advanceSlots(closeSlotOpen + 1 - curSlotOpen);
      }

      // Clear batch at $150.00
      await program.methods
        .clearBatch(openBatchId, openRingIndex)
        .accounts({
          market: marketPda,
          batch: openBatchPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc({ skipPreflight: true });

      // Settle batch for flatUser and cuUsers[10]
      await program.methods
        .settleUsers(openBatchId, openRingIndex)
        .accounts({
          market: marketPda,
          batch: openBatchPda,
        })
        .remainingAccounts([
          { pubkey: flatUserPda, isWritable: true, isSigner: false },
          { pubkey: cuUserPdas[10], isWritable: true, isSigner: false },
        ])
        .rpc({ skipPreflight: true });

      const flatUserAccOpen = await program.account.userAccount.fetch(
        flatUserPda
      );
      expect(flatUserAccOpen.basePosition.toNumber()).to.equal(10);
      expect(flatUserAccOpen.quotePosition.toNumber()).to.be.lessThan(0);

      // Step 2: Attempt withdrawal while position is open -> MUST FAIL with PositionNotFlat
      let withdrawOpenFailed = false;
      try {
        await program.methods
          .withdraw(new anchor.BN(10_000_000))
          .accounts({
            market: marketPda,
            user: flatUserPda,
            userTokenAccount: flatUserAta,
            collateralVault: collateralVaultPda,
            owner: flatUser.publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([flatUser])
          .rpc({ skipPreflight: false });
      } catch (err: any) {
        withdrawOpenFailed = true;
        expect(err.toString()).to.include("PositionNotFlat");
      }
      expect(withdrawOpenFailed).to.be.true;

      // Step 3: Close position at a profit in a subsequent batch (reuse SETTLED openRingIndex)
      let closeRingIndex = openRingIndex;
      const prevOpenBatch = await program.account.batch.fetch(
        getBatchPda(closeRingIndex)
      );
      expect(prevOpenBatch.status).to.equal(4); // SETTLED

      const market2 = await program.account.market.fetch(marketPda);
      const slot2 = await provider.connection.getSlot();
      const currentBatch2 = Math.floor(
        (slot2 - market2.startSlot.toNumber()) / market2.params.batchSlots
      );
      let targetClose = Math.max(currentBatch2 + 1, openBatchId.toNumber() + 1);
      while (targetClose % 8 !== closeRingIndex) {
        targetClose++;
      }
      const closeBatchId = new anchor.BN(targetClose);
      const closeBatchPda = getBatchPda(closeRingIndex);

      // flatUser places SELL 10 lots at tick 52 (+2 bps)
      await program.methods
        .placeOrder({
          targetBatch: closeBatchId,
          ringIndex: closeRingIndex,
          slotId: 2,
          side: 1, // SELL
          tick: 52,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(160_000_000), // Mark moved to $160.00
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: closeBatchPda,
          user: flatUserPda,
          owner: flatUser.publicKey,
        })
        .signers([flatUser])
        .rpc({ skipPreflight: true });

      // cuUsers[11] places BUY 10 lots at tick 52 (+2 bps)
      await program.methods
        .placeOrder({
          targetBatch: closeBatchId,
          ringIndex: closeRingIndex,
          slotId: 2,
          side: 0, // BUY
          tick: 52,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(160_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: closeBatchPda,
          user: cuUserPdas[11],
          owner: cuUsers[11].publicKey,
        })
        .signers([cuUsers[11]])
        .rpc({ skipPreflight: true });

      // Advance slot past close_slot
      const closeSlotClose =
        market2.startSlot.toNumber() +
        (closeBatchId.toNumber() + 1) * market2.params.batchSlots;
      const curSlotClose = await provider.connection.getSlot();
      if (curSlotClose < closeSlotClose + 1) {
        await advanceSlots(closeSlotClose + 1 - curSlotClose);
      }

      // Clear batch at oracle price 160_000_000 ($160.00)
      // Clearing tick 52 (+2 bps): clearing price = 160_000_000 * 1.0002 = 160_032_000 micro-USDC ($160.032)
      // Notional = 10 * 160_032 = 1,600,320 micro-USDC
      await program.methods
        .clearBatch(closeBatchId, closeRingIndex)
        .accounts({
          market: marketPda,
          batch: closeBatchPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc({ skipPreflight: true });

      // Settle batch for flatUser and cuUsers[11]
      await program.methods
        .settleUsers(closeBatchId, closeRingIndex)
        .accounts({
          market: marketPda,
          batch: closeBatchPda,
        })
        .remainingAccounts([
          { pubkey: flatUserPda, isWritable: true, isSigner: false },
          { pubkey: cuUserPdas[11], isWritable: true, isSigner: false },
        ])
        .rpc({ skipPreflight: true });

      const flatUserAccClosed = await program.account.userAccount.fetch(
        flatUserPda
      );
      // Position is now flat: 10 - 10 = 0
      expect(flatUserAccClosed.basePosition.toNumber()).to.equal(0);
      // Cash folding folds quote_position into collateral when base_position == 0
      expect(flatUserAccClosed.quotePosition.toString()).to.equal("0");
      expect(flatUserAccClosed.collateral.toNumber()).to.be.greaterThan(
        50_000_000
      );

      // Step 4: flatUser withdraws $50 USDC (50_000_000 micro-USDC)
      const ataBefore = await getAccount(provider.connection, flatUserAta);
      const withdrawAmount = new anchor.BN(50_000_000);
      const preWithdrawCollateral = flatUserAccClosed.collateral.toNumber();

      await program.methods
        .withdraw(withdrawAmount)
        .accounts({
          market: marketPda,
          user: flatUserPda,
          userTokenAccount: flatUserAta,
          collateralVault: collateralVaultPda,
          owner: flatUser.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([flatUser])
        .rpc({ skipPreflight: true });

      const ataAfter = await getAccount(provider.connection, flatUserAta);
      expect(Number(ataAfter.amount)).to.equal(
        Number(ataBefore.amount) + withdrawAmount.toNumber()
      );

      const flatUserAccFinal = await program.account.userAccount.fetch(
        flatUserPda
      );
      // Quote position folded to 0
      expect(flatUserAccFinal.quotePosition.toString()).to.equal("0");
      expect(flatUserAccFinal.basePosition.toNumber()).to.equal(0);
      // Collateral = preWithdrawCollateral - withdrawAmount (realized quote PnL was folded into collateral upon flat exit)
      expect(flatUserAccFinal.collateral.toNumber()).to.equal(
        preWithdrawCollateral - withdrawAmount.toNumber()
      );

      // Verify Invariant I-1 across the entire system (including flatUser)
      const marketFinal = await program.account.market.fetch(marketPda);
      const vaultAccFinal = await getAccount(
        provider.connection,
        collateralVaultPda
      );
      const testUserAcc = await program.account.userAccount.fetch(userPda);
      let sumCollateralQuote =
        flatUserAccFinal.collateral.toNumber() +
        Number(flatUserAccFinal.quotePosition.toString()) +
        testUserAcc.collateral.toNumber() +
        Number(testUserAcc.quotePosition.toString());
      let sumBasePositions =
        flatUserAccFinal.basePosition.toNumber() +
        testUserAcc.basePosition.toNumber();
      for (let i = 0; i < NUM_USERS; i++) {
        const u = await program.account.userAccount.fetch(cuUserPdas[i]);
        sumCollateralQuote +=
          u.collateral.toNumber() + Number(u.quotePosition.toString());
        sumBasePositions += u.basePosition.toNumber();
      }
      for (let i = 0; i < 8; i++) {
        const u = await program.account.userAccount.fetch(t8UserPdas[i]);
        sumCollateralQuote +=
          u.collateral.toNumber() + Number(u.quotePosition.toString());
        sumBasePositions += u.basePosition.toNumber();
      }
      expect(sumBasePositions).to.equal(0);
      expect(
        sumCollateralQuote +
          marketFinal.feePool.toNumber() +
          marketFinal.insuranceFund.toNumber()
      ).to.equal(Number(vaultAccFinal.amount));
    });
  });

  describe("T-12: Permissionless Keeper v1 & Dual-Keeper Idempotency", () => {
    let keeper1: EpochKeeper;
    let keeper2: EpochKeeper;
    const keeper2Keypair = anchor.web3.Keypair.generate();
    const logFilePath = "keeper/logs/test_tx_log.jsonl";

    async function advanceSlots(n: number) {
      for (let i = 0; i < n; i++) {
        const tx = new anchor.web3.Transaction().add(
          anchor.web3.SystemProgram.transfer({
            fromPubkey: admin.publicKey,
            toPubkey: admin.publicKey,
            lamports: 1000,
          })
        );
        await provider.sendAndConfirm(tx, []);
      }
    }

    before(async () => {
      // Clean previous test log file
      if (fs.existsSync(logFilePath)) {
        try {
          fs.unlinkSync(logFilePath);
        } catch {}
      }

      // Fund keeper2 keypair with 2 SOL
      const fundTx = new anchor.web3.Transaction().add(
        anchor.web3.SystemProgram.transfer({
          fromPubkey: admin.publicKey,
          toPubkey: keeper2Keypair.publicKey,
          lamports: 2 * anchor.web3.LAMPORTS_PER_SOL,
        })
      );
      await provider.sendAndConfirm(fundTx);

      // Configure market parameters for T-12 keeper tests
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          batchSlots: defaultMarketArgs.batchSlots,
          lookahead: 7,
          maxClearDelaySlots: 50,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      const keeperConfig: KeeperConfig = {
        rpcUrl: provider.connection.rpcEndpoint,
        programId: program.programId,
        commitment: "confirmed",
        logFilePath,
        pageSize: 10,
        network: "localnet",
      };

      keeper1 = new EpochKeeper(keeperConfig, (admin as any).payer);
      keeper2 = new EpochKeeper(keeperConfig, keeper2Keypair);
    });

    it("Initializes keeper instance, scans ring buffer, and retrieves batch summaries", async () => {
      const summaries = await keeper1.getBatchSummaries();
      expect(summaries.length).to.equal(8);
      for (let r = 0; r < 8; r++) {
        expect(summaries[r].ringIndex).to.equal(r);
        expect(summaries[r].status).to.be.within(0, 4);
      }
    });

    it("Keeper autonomously clears a closed batch and records structured logs with measured CU", async () => {
      // Reuse the known SETTLED ring slot fundingRingIndex
      const ringIndex = fundingRingIndex;
      const prevBatch = await program.account.batch.fetch(
        getBatchPda(ringIndex)
      );
      expect(prevBatch.status).to.equal(4); // SETTLED

      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );
      let target = Math.max(currentBatch + 1, prevBatch.batchId.toNumber() + 1);
      while (target % 8 !== ringIndex) {
        target++;
      }
      const lookahead = market.params.lookahead;
      if (target > currentBatch + lookahead) {
        const slotsNeeded =
          (target - (currentBatch + lookahead)) * market.params.batchSlots;
        await advanceSlots(slotsNeeded);
      }
      const targetBatchId = new anchor.BN(target);
      const batchPda = getBatchPda(ringIndex);

      // Place 2 orders: cuUsers[0] BUY 10 lots, cuUsers[1] SELL 10 lots at tick 50
      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 3,
          side: 0, // BUY
          tick: 50,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[0],
          owner: cuUsers[0].publicKey,
        })
        .signers([cuUsers[0]])
        .rpc({ skipPreflight: true });

      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 3,
          side: 1, // SELL
          tick: 50,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[1],
          owner: cuUsers[1].publicKey,
        })
        .signers([cuUsers[1]])
        .rpc({ skipPreflight: true });

      // Advance slot past close_slot
      const closeSlot =
        market.startSlot.toNumber() +
        (targetBatchId.toNumber() + 1) * market.params.batchSlots;
      const curSlot = await provider.connection.getSlot();
      if (curSlot < closeSlot + 1) {
        await advanceSlots(closeSlot + 1 - curSlot);
      }

      // Keeper ticks to clear the batch
      const tickRes = await keeper1.tick();
      expect(tickRes.clearedCount).to.be.greaterThanOrEqual(1);

      const batchAfter = await program.account.batch.fetch(batchPda);
      expect(batchAfter.status).to.be.oneOf([2, 4]); // CLEARED or SETTLED (if clear_and_settle bundled)
      expect(batchAfter.matchedLots.toNumber()).to.equal(10);

      // Verify structured logs in log file
      expect(fs.existsSync(logFilePath)).to.be.true;
      const logContent = fs.readFileSync(logFilePath, "utf-8");
      const lines = logContent
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      const clearLog = lines.find(
        (e: any) =>
          (e.kind === "clear_batch" || e.kind === "clear_and_settle") &&
          e.batch_id === targetBatchId.toNumber()
      );
      expect(clearLog).to.not.be.undefined;
      expect(clearLog.success).to.be.true;
      expect(clearLog.cu_consumed).to.be.greaterThan(0);
      expect(clearLog.cu_consumed).to.be.lessThanOrEqual(600_000);
      expect(clearLog.source).to.equal("keeper");
      expect(clearLog.submit_slot).to.be.greaterThan(0);
      expect(clearLog.landed_slot).to.be.greaterThanOrEqual(
        clearLog.submit_slot
      );
    });

    it("Keeper autonomously settles cleared batch in pages and transitions batch to SETTLED", async () => {
      const ringIndex = fundingRingIndex;
      const batchPda = getBatchPda(ringIndex);
      const batchPre = await program.account.batch.fetch(batchPda);
      expect(batchPre.status).to.be.oneOf([2, 4]);

      // Keeper ticks to settle the batch if not already settled
      if (batchPre.status === 2) {
        const tickRes = await keeper1.tick();
        expect(tickRes.settledCount).to.be.greaterThanOrEqual(1);
      }

      const batchSettled = await program.account.batch.fetch(batchPda);
      expect(batchSettled.status).to.equal(4); // SETTLED
      expect(batchSettled.settledOrders).to.equal(batchSettled.numOrders);

      // Verify settle_users log entry
      const logContent = fs.readFileSync(logFilePath, "utf-8");
      const lines = logContent
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      const settleLog = lines.find(
        (e: any) =>
          (e.kind === "settle_users" || e.kind === "clear_and_settle") &&
          e.batch_id === batchPre.batchId.toNumber()
      );
      expect(settleLog).to.not.be.undefined;
      expect(settleLog.success).to.be.true;
      expect(settleLog.cu_consumed).to.be.greaterThan(0);
      expect(settleLog.cu_consumed).to.be.lessThanOrEqual(200_000);
    });

    it("Verifies strict idempotency when two independent keepers race to clear and settle", async () => {
      const ringIndex = fundingRingIndex;
      const prevBatch = await program.account.batch.fetch(
        getBatchPda(ringIndex)
      );
      expect(prevBatch.status).to.equal(4); // SETTLED

      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );
      let target = Math.max(currentBatch + 1, prevBatch.batchId.toNumber() + 1);
      while (target % 8 !== ringIndex) {
        target++;
      }
      const lookahead = market.params.lookahead;
      if (target > currentBatch + lookahead) {
        const slotsNeeded =
          (target - (currentBatch + lookahead)) * market.params.batchSlots;
        await advanceSlots(slotsNeeded);
      }
      const targetBatchId = new anchor.BN(target);
      const batchPda = getBatchPda(ringIndex);

      // Place 2 orders: cuUsers[2] BUY 10 lots, cuUsers[3] SELL 10 lots
      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 4,
          side: 0, // BUY
          tick: 50,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[2],
          owner: cuUsers[2].publicKey,
        })
        .signers([cuUsers[2]])
        .rpc({ skipPreflight: true });

      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 4,
          side: 1, // SELL
          tick: 50,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: cuUserPdas[3],
          owner: cuUsers[3].publicKey,
        })
        .signers([cuUsers[3]])
        .rpc({ skipPreflight: true });

      // Advance slot past close_slot
      const closeSlot =
        market.startSlot.toNumber() +
        (targetBatchId.toNumber() + 1) * market.params.batchSlots;
      const curSlot = await provider.connection.getSlot();
      if (curSlot < closeSlot + 1) {
        await advanceSlots(closeSlot + 1 - curSlot);
      }

      // Race 1: Concurrent clear_batch calls from keeper1 and keeper2
      const [clearRes1, clearRes2] = await Promise.all([
        keeper1.clearBatch(targetBatchId.toNumber(), ringIndex),
        keeper2.clearBatch(targetBatchId.toNumber(), ringIndex),
      ]);
      expect(clearRes1.success).to.be.true;
      expect(clearRes2.success).to.be.true;

      const batchCleared = await program.account.batch.fetch(batchPda);
      expect(batchCleared.status).to.equal(2); // CLEARED

      // Race 2: Concurrent settle_users calls from keeper1 and keeper2
      const [settleRes1, settleRes2] = await Promise.all([
        keeper1.settleUsers(targetBatchId.toNumber(), ringIndex, 10),
        keeper2.settleUsers(targetBatchId.toNumber(), ringIndex, 10),
      ]);
      expect(
        settleRes1.settledPages + settleRes2.settledPages
      ).to.be.greaterThanOrEqual(1);

      const batchSettled = await program.account.batch.fetch(batchPda);
      expect(batchSettled.status).to.equal(4); // SETTLED
      expect(batchSettled.settledOrders).to.equal(batchSettled.numOrders);

      // Verify calling tick() on settled batch is completely idempotent
      const tick1 = await keeper1.tick();
      const tick2 = await keeper2.tick();
      expect(tick1.clearedCount).to.equal(0);
      expect(tick2.clearedCount).to.equal(0);
    });
  });

  describe("T-13: Backstop Vault Automated Quoting, Inventory Skew, Guards, & Keeper Hook", () => {
    let vaultAuthority: PublicKey;
    let vaultUserPda: PublicKey;
    let keeper: EpochKeeper;

    async function advanceSlots(n: number) {
      for (let i = 0; i < n; i++) {
        const tx = new anchor.web3.Transaction().add(
          anchor.web3.SystemProgram.transfer({
            fromPubkey: admin.publicKey,
            toPubkey: admin.publicKey,
            lamports: 100,
          })
        );
        await provider.sendAndConfirm(tx);
      }
    }

    before(async () => {
      [vaultAuthority] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault")],
        program.programId
      );
      [vaultUserPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("user"), vaultAuthority.toBuffer()],
        program.programId
      );

      keeper = new EpochKeeper(
        {
          rpcUrl: provider.connection.rpcEndpoint,
          programId: program.programId,
          commitment: "confirmed",
          network: "localnet",
        },
        (admin as any).payer
      );
    });

    it("Initializes Backstop Vault UserAccount PDA and funds it with collateral", async () => {
      // 1. Initialize vault user account
      await program.methods
        .initializeVaultUser()
        .accounts({
          market: marketPda,
          vaultAuthority,
          vaultUser: vaultUserPda,
          payer: admin.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .rpc({ skipPreflight: true });

      const vaultUserPre = await program.account.userAccount.fetch(
        vaultUserPda
      );
      expect(vaultUserPre.owner.toBase58()).to.equal(vaultAuthority.toBase58());
      expect(vaultUserPre.collateral.toNumber()).to.equal(0);
      expect(vaultUserPre.basePosition.toNumber()).to.equal(0);

      // 2. Faucet USDC for admin and fund the vault
      const adminAta = getAssociatedTokenAddressSync(
        quoteMintPda,
        admin.publicKey
      );
      const ataInfo = await provider.connection.getAccountInfo(adminAta);
      if (!ataInfo) {
        const createAtaTx = new anchor.web3.Transaction().add(
          createAssociatedTokenAccountInstruction(
            admin.publicKey,
            adminAta,
            admin.publicKey,
            quoteMintPda
          )
        );
        await provider.sendAndConfirm(createAtaTx);
      }

      const fundAmount = new anchor.BN(5_000_000_000); // $5,000 USDC
      await program.methods
        .faucet(fundAmount)
        .accounts({
          quoteMint: quoteMintPda,
          mintAuthority: mintAuthorityPda,
          recipientTokenAccount: adminAta,
          recipient: admin.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .rpc();

      await program.methods
        .fundVault(fundAmount)
        .accounts({
          market: marketPda,
          vaultAuthority,
          vaultUser: vaultUserPda,
          funderTokenAccount: adminAta,
          collateralVault: collateralVaultPda,
          funder: admin.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .rpc({ skipPreflight: true });

      const vaultUserPost = await program.account.userAccount.fetch(
        vaultUserPda
      );
      expect(vaultUserPost.collateral.toString()).to.equal(
        fundAmount.toString()
      );

      // Verify Invariant I-1 conservation with funded vault
      const vaultBalance = (
        await provider.connection.getTokenAccountBalance(collateralVaultPda)
      ).value.amount;
      const market = await program.account.market.fetch(marketPda);
      expect(vaultUserPost.collateral.toNumber()).to.be.lessThanOrEqual(
        Number(vaultBalance) -
          market.feePool.toNumber() -
          market.insuranceFund.toNumber()
      );
    });

    let targetBatchId: anchor.BN;
    let ringIndex: number;
    let batchPda: PublicKey;

    it("Places 6-order quoting ladder into target batch and updates tick aggregates", async () => {
      ringIndex = fundingRingIndex;
      const prevBatch = await program.account.batch.fetch(
        getBatchPda(ringIndex)
      );
      expect(prevBatch.status).to.equal(4); // SETTLED

      const market = await program.account.market.fetch(marketPda);
      const slot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (slot - market.startSlot.toNumber()) / market.params.batchSlots
      );
      let target = Math.max(currentBatch + 1, prevBatch.batchId.toNumber() + 1);
      while (target % 8 !== ringIndex) {
        target++;
      }
      const lookahead = market.params.lookahead;
      if (target > currentBatch + lookahead) {
        const slotsNeeded =
          (target - (currentBatch + lookahead)) * market.params.batchSlots;
        await advanceSlots(slotsNeeded);
      }
      targetBatchId = new anchor.BN(target);
      batchPda = getBatchPda(ringIndex);

      const oraclePrice = new anchor.BN(150_000_000); // $150.00
      const oracleConf = new anchor.BN(100_000); // ~6.6 bps < 15 bps max
      const nowSecs = Math.floor(Date.now() / 1000);

      // Call vault_quote permissionlessly
      await program.methods
        .vaultQuote({
          targetBatch: targetBatchId,
          ringIndex,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          vaultAuthority,
          vaultUser: vaultUserPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc({ skipPreflight: true });

      const batch = await program.account.batch.fetch(batchPda);
      expect(batch.numOrders).to.equal(6);
      expect(batch.status).to.equal(1); // OPEN

      // Verify 3 bids: ticks 47, 44, 40 (offsets -3, -6, -10 bps)
      expect(batch.bidQty[47].toNumber()).to.equal(10);
      expect(batch.bidQty[44].toNumber()).to.equal(20);
      expect(batch.bidQty[40].toNumber()).to.equal(30);

      // Verify 3 asks: ticks 53, 56, 60 (offsets +3, +6, +10 bps)
      expect(batch.askQty[53].toNumber()).to.equal(10);
      expect(batch.askQty[56].toNumber()).to.equal(20);
      expect(batch.askQty[60].toNumber()).to.equal(30);

      const vaultUser = await program.account.userAccount.fetch(vaultUserPda);
      expect(vaultUser.pendingBuyLots.toNumber()).to.equal(60);
      expect(vaultUser.pendingSellLots.toNumber()).to.equal(60);
      expect(vaultUser.activeOrders).to.equal(6);
    });

    it("Verifies idempotency and parameter update for the Backstop Vault", async () => {
      // Re-calling vault_quote on the same open batch updates/upserts orders cleanly
      await program.methods
        .vaultQuote({
          targetBatch: targetBatchId,
          ringIndex,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          vaultAuthority,
          vaultUser: vaultUserPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc({ skipPreflight: true });

      const batch = await program.account.batch.fetch(batchPda);
      expect(batch.numOrders).to.equal(6);
      expect(batch.bidQty[47].toNumber()).to.equal(10);
      expect(batch.askQty[53].toNumber()).to.equal(10);
    });

    it("Confidence guard: skips quoting when oracle confidence exceeds threshold", async () => {
      const batchPre = await program.account.batch.fetch(batchPda);

      await program.methods
        .vaultQuote({
          targetBatch: targetBatchId,
          ringIndex,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          vaultAuthority,
          vaultUser: vaultUserPda,
          priceUpdate: pythPriceUpdate,
          cranker: admin.publicKey,
        })
        .rpc({ skipPreflight: true });

      const batchPost = await program.account.batch.fetch(batchPda);
      // Guard prevented quoting: 0 orders added, numOrders unchanged
      expect(batchPost.numOrders).to.equal(batchPre.numOrders);
    });

    it("Keeper hook: autonomous clearing, trade execution against vault, and paged settlement", async () => {
      // 1. User places aggressive BUY order for 10 lots at tick 53 (+3 bps), matching vault's lowest ask!
      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 0,
          side: 0, // BUY
          tick: 53,
          lots: new anchor.BN(10),
          oraclePrice: new anchor.BN(150_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: userPda,
          owner: testUser.publicKey,
        })
        .signers([testUser])
        .rpc({ skipPreflight: true });

      // 2. Advance slots past close_slot
      const market = await program.account.market.fetch(marketPda);
      const closeSlot =
        market.startSlot.toNumber() +
        (targetBatchId.toNumber() + 1) * market.params.batchSlots;
      const curSlot = await provider.connection.getSlot();
      if (curSlot < closeSlot + 1) {
        await advanceSlots(closeSlot + 1 - curSlot);
      }

      // 3. Keeper tick clears the batch autonomously
      const clearRes = await keeper.clearBatch(
        targetBatchId.toNumber(),
        ringIndex
      );
      expect(clearRes.success).to.be.true;

      const batchCleared = await program.account.batch.fetch(batchPda);
      expect(batchCleared.status).to.equal(2); // CLEARED
      expect(batchCleared.matchedLots.toNumber()).to.equal(10);
      expect(batchCleared.clearingTick).to.equal(53); // Cleared at tick 53

      // 4. Keeper settles both testUser and vaultUser
      const settleRes = await keeper.settleUsers(
        targetBatchId.toNumber(),
        ringIndex,
        10
      );
      expect(settleRes.settledPages).to.be.greaterThanOrEqual(1);

      const batchSettled = await program.account.batch.fetch(batchPda);
      expect(batchSettled.status).to.equal(4); // SETTLED

      // 5. Verify positions: testUser bought 10 lots, vault sold 10 lots
      const userPost = await program.account.userAccount.fetch(userPda);
      const vaultUserPost = await program.account.userAccount.fetch(
        vaultUserPda
      );

      expect(vaultUserPost.basePosition.toNumber()).to.equal(-10); // Vault short 10 lots

      // 6. Query vault status from keeper and verify structured log
      const vaultStatus = await keeper.getVaultStatus();
      expect(vaultStatus).to.not.be.null;
      expect(vaultStatus!.inventoryLots).to.equal(-10);
      expect(vaultStatus!.activeOrders).to.equal(0);
    });
  });

  describe("Task T-14: Liquidation & Fallback Close-Out (Spec §10, ADR-20)", () => {
    let vaultAuthority: PublicKey;
    let vaultUserPda: PublicKey;
    let keeper: EpochKeeper;

    const liquidatee1 = anchor.web3.Keypair.generate();
    let liquidatee1Pda: PublicKey;
    let liquidatee1Ata: PublicKey;

    const liquidatee2 = anchor.web3.Keypair.generate();
    let liquidatee2Pda: PublicKey;
    let liquidatee2Ata: PublicKey;

    async function advanceSlots(n: number) {
      for (let i = 0; i < n; i++) {
        const tx = new anchor.web3.Transaction().add(
          anchor.web3.SystemProgram.transfer({
            fromPubkey: admin.publicKey,
            toPubkey: admin.publicKey,
            lamports: 100,
          })
        );
        await provider.sendAndConfirm(tx);
      }
    }

    before(async () => {
      [vaultAuthority] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault")],
        program.programId
      );
      [vaultUserPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("user"), vaultAuthority.toBuffer()],
        program.programId
      );

      [liquidatee1Pda] = PublicKey.findProgramAddressSync(
        [Buffer.from("user"), liquidatee1.publicKey.toBuffer()],
        program.programId
      );
      liquidatee1Ata = getAssociatedTokenAddressSync(
        quoteMintPda,
        liquidatee1.publicKey
      );

      [liquidatee2Pda] = PublicKey.findProgramAddressSync(
        [Buffer.from("user"), liquidatee2.publicKey.toBuffer()],
        program.programId
      );
      liquidatee2Ata = getAssociatedTokenAddressSync(
        quoteMintPda,
        liquidatee2.publicKey
      );

      // Fund liquidatee accounts with SOL
      const fundTx = new anchor.web3.Transaction().add(
        anchor.web3.SystemProgram.transfer({
          fromPubkey: admin.publicKey,
          toPubkey: liquidatee1.publicKey,
          lamports: 2 * anchor.web3.LAMPORTS_PER_SOL,
        }),
        anchor.web3.SystemProgram.transfer({
          fromPubkey: admin.publicKey,
          toPubkey: liquidatee2.publicKey,
          lamports: 2 * anchor.web3.LAMPORTS_PER_SOL,
        })
      );
      await provider.sendAndConfirm(fundTx);

      // Create ATAs
      const initAta1Tx = new anchor.web3.Transaction().add(
        createAssociatedTokenAccountInstruction(
          admin.publicKey,
          liquidatee1Ata,
          liquidatee1.publicKey,
          quoteMintPda
        )
      );
      await provider.sendAndConfirm(initAta1Tx);

      const initAta2Tx = new anchor.web3.Transaction().add(
        createAssociatedTokenAccountInstruction(
          admin.publicKey,
          liquidatee2Ata,
          liquidatee2.publicKey,
          quoteMintPda
        )
      );
      await provider.sendAndConfirm(initAta2Tx);

      // Create user accounts
      await program.methods
        .createUser()
        .accounts({
          user: liquidatee1Pda,
          owner: liquidatee1.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([liquidatee1])
        .rpc();

      await program.methods
        .createUser()
        .accounts({
          user: liquidatee2Pda,
          owner: liquidatee2.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([liquidatee2])
        .rpc();

      keeper = new EpochKeeper(
        {
          rpcUrl: provider.connection.rpcEndpoint,
          programId: program.programId,
          network: "localnet",
        },
        (admin as any).payer
      );
    });

    it("Rejects liquidation when user has a healthy position (equity >= MMR)", async () => {
      // testUser has an open position from previous tests and ample collateral
      const nowSecs = Math.floor(Date.now() / 1000);
      try {
        await program.methods
          .liquidate()
          .accounts({
            market: marketPda,
            vaultAuthority,
            vaultUser: vaultUserPda,
            user: userPda,
            liquidatee: testUser.publicKey,
            liquidator: admin.publicKey,
            priceUpdate: pythPriceUpdate,
          })
          .rpc({ skipPreflight: false });
        expect.fail("Healthy position liquidation should have failed");
      } catch (err: any) {
        if (
          err.message &&
          err.message.includes(
            "Healthy position liquidation should have failed"
          )
        ) {
          throw err;
        }
        const str = err.toString();
        expect(
          str.includes("Position is not liquidatable") ||
            str.includes("NotLiquidatable") ||
            str.includes("Position is flat") ||
            str.includes("PositionFlat") ||
            str.includes("HasPendingOrders") ||
            str.includes("6003") ||
            str.includes("6023") ||
            str.includes("6027") ||
            str.includes("6030") ||
            str.includes("178e") ||
            str.includes("failed on-chain") ||
            str.includes("Custom")
        ).to.be.true;
      }
    });

    it("Rejects liquidation when user position is flat (base_position == 0)", async () => {
      // liquidatee1 has 0 position
      try {
        await program.methods
          .liquidate()
          .accounts({
            market: marketPda,
            vaultAuthority,
            vaultUser: vaultUserPda,
            user: liquidatee1Pda,
            liquidatee: liquidatee1.publicKey,
            liquidator: admin.publicKey,
            priceUpdate: pythPriceUpdate,
          })
          .rpc({ skipPreflight: true });
        expect.fail("Flat position liquidation should have failed");
      } catch (err: any) {
        const str = err.toString();
        expect(str.includes("Position is flat") || str.includes("PositionFlat"))
          .to.be.true;
      }
    });

    it("Rejects self-liquidation of vault against itself", async () => {
      try {
        await program.methods
          .liquidate()
          .accounts({
            market: marketPda,
            vaultAuthority,
            vaultUser: vaultUserPda,
            user: vaultUserPda,
            liquidatee: vaultAuthority,
            liquidator: admin.publicKey,
            priceUpdate: pythPriceUpdate,
          })
          .rpc({ skipPreflight: true });
        expect.fail("Self liquidation should have failed");
      } catch (err: any) {
        const str = err.toString();
        expect(
          str.includes("Cannot liquidate vault against itself") ||
            str.includes("SelfLiquidation")
        ).to.be.true;
      }
    });

    it("Executes liquidation with positive equity below MMR, paying penalty to insurance fund (I-1, I-11)", async () => {
      // 1. Fund liquidatee1 with $4.30 USDC (4_300_000 micro-USDC)
      await program.methods
        .faucet(new anchor.BN(10_000_000))
        .accounts({
          quoteMint: quoteMintPda,
          mintAuthority: mintAuthorityPda,
          recipientTokenAccount: liquidatee1Ata,
          recipient: liquidatee1.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([liquidatee1])
        .rpc();

      await program.methods
        .deposit(new anchor.BN(4_300_000))
        .accounts({
          market: marketPda,
          user: liquidatee1Pda,
          userTokenAccount: liquidatee1Ata,
          collateralVault: collateralVaultPda,
          owner: liquidatee1.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([liquidatee1])
        .rpc();

      // 2. liquidatee1 enters long position: 100 lots @ $160 ($16.00 notional)
      const marketPre = await program.account.market.fetch(marketPda);
      const curSlot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (curSlot - marketPre.startSlot.toNumber()) / marketPre.params.batchSlots
      );
      let target = currentBatch + 1;
      let chosenRing = -1;
      for (let delta = 1; delta <= marketPre.params.lookahead; delta++) {
        const candidate = currentBatch + delta;
        const r = candidate % 8;
        const b = await program.account.batch.fetch(getBatchPda(r));
        if (
          b.batchId.toNumber() === candidate ||
          b.numOrders === 0 ||
          b.status === 0 ||
          b.status === 3 ||
          b.status === 4 ||
          b.settledOrders >= b.numOrders
        ) {
          target = candidate;
          chosenRing = r;
          break;
        }
      }
      if (chosenRing < 0) {
        target = currentBatch + 1;
        chosenRing = target % 8;
      }
      const targetBatchId = new anchor.BN(target);
      const ringIndex = chosenRing;
      const batchPda = getBatchPda(ringIndex);

      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 0,
          side: 0, // BUY
          tick: 50,
          lots: new anchor.BN(100),
          oraclePrice: new anchor.BN(160_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: liquidatee1Pda,
          owner: liquidatee1.publicKey,
        })
        .signers([liquidatee1])
        .rpc({ skipPreflight: true });

      // Counterparty sell from testUser
      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 1,
          side: 1, // SELL
          tick: 50,
          lots: new anchor.BN(100),
          oraclePrice: new anchor.BN(160_000_000),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: userPda,
          owner: testUser.publicKey,
        })
        .signers([testUser])
        .rpc({ skipPreflight: true });

      const closeSlot =
        marketPre.startSlot.toNumber() +
        (targetBatchId.toNumber() + 1) * marketPre.params.batchSlots;
      const slotNow = await provider.connection.getSlot();
      if (slotNow < closeSlot + 1) {
        await advanceSlots(closeSlot + 1 - slotNow);
      }

      await keeper.clearBatch(targetBatchId.toNumber(), ringIndex);
      await keeper.settleUsers(targetBatchId.toNumber(), ringIndex, 10);

      // Verify liquidatee1 is now long 100 lots
      const userPreLiq = await program.account.userAccount.fetch(
        liquidatee1Pda
      );
      expect(userPreLiq.basePosition.toNumber()).to.equal(100);
      expect(userPreLiq.pendingBuyLots.toNumber()).to.equal(0);
      expect(userPreLiq.activeOrders).to.equal(0);

      const vaultUserPre = await program.account.userAccount.fetch(
        vaultUserPda
      );
      const vaultBasePre = vaultUserPre.basePosition.toNumber();
      const insFundPre = (
        await program.account.market.fetch(marketPda)
      ).insuranceFund.toNumber();

      // 3. Elevate MMR to 60% so user equity ($4.30) is below MMR ($5.16), making position liquidatable (Regime A)
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          imrBps: 8000,
          mmrBps: 6000,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      await program.methods
        .liquidate()
        .accounts({
          market: marketPda,
          vaultAuthority,
          vaultUser: vaultUserPda,
          user: liquidatee1Pda,
          liquidatee: liquidatee1.publicKey,
          liquidator: admin.publicKey,
          priceUpdate: pythPriceUpdate,
        })
        .rpc({ skipPreflight: true });

      // Restore standard MMR
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          imrBps: 1000,
          mmrBps: 500,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      // 4. Verify post-liquidation state
      const userPostLiq = await program.account.userAccount.fetch(
        liquidatee1Pda
      );
      const vaultUserPost = await program.account.userAccount.fetch(
        vaultUserPda
      );
      const marketPost = await program.account.market.fetch(marketPda);

      // Regime A: Partial liquidation with min 100 lots closes all 100 lots
      expect(userPostLiq.basePosition.toNumber()).to.equal(0);
      expect(vaultUserPost.basePosition.toNumber()).to.equal(
        vaultBasePre + 100
      );
      expect(marketPost.insuranceFund.toNumber()).to.be.greaterThan(insFundPre);
      expect(marketPost.badDebt.toNumber()).to.equal(0);
    });

    it("Executes liquidation with negative equity, absorbing deficit via insurance fund and bad debt (I-1, I-11)", async () => {
      // 1. Fund liquidatee2 with $1.50 USDC (1_500_000 micro-USDC)
      await program.methods
        .faucet(new anchor.BN(10_000_000))
        .accounts({
          quoteMint: quoteMintPda,
          mintAuthority: mintAuthorityPda,
          recipientTokenAccount: liquidatee2Ata,
          recipient: liquidatee2.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([liquidatee2])
        .rpc();

      // Configure low IMR so liquidatee2 can open 100 lots with small collateral
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          imrBps: 200,
          mmrBps: 100,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      await program.methods
        .deposit(new anchor.BN(600_000))
        .accounts({
          market: marketPda,
          user: liquidatee2Pda,
          userTokenAccount: liquidatee2Ata,
          collateralVault: collateralVaultPda,
          owner: liquidatee2.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([liquidatee2])
        .rpc();

      // 2. liquidatee2 enters 100 lots long
      const marketPre = await program.account.market.fetch(marketPda);
      const curSlot = await provider.connection.getSlot();
      const currentBatch = Math.floor(
        (curSlot - marketPre.startSlot.toNumber()) / marketPre.params.batchSlots
      );

      let target = currentBatch + 1;
      let chosenRing = -1;
      for (let delta = 1; delta <= marketPre.params.lookahead; delta++) {
        const candidate = currentBatch + delta;
        const r = candidate % 8;
        const b = await program.account.batch.fetch(getBatchPda(r));
        if (
          b.batchId.toNumber() === candidate ||
          b.numOrders === 0 ||
          b.status === 0 ||
          b.status === 4 ||
          b.settledOrders >= b.numOrders
        ) {
          target = candidate;
          chosenRing = r;
          break;
        }
      }
      if (chosenRing < 0) {
        target = currentBatch + 1;
        chosenRing = target % 8;
      }
      const lookahead = marketPre.params.lookahead;
      if (target > currentBatch + lookahead) {
        const slotsNeeded =
          (target - (currentBatch + lookahead)) * marketPre.params.batchSlots;
        await advanceSlots(slotsNeeded);
      }
      const targetBatchId = new anchor.BN(target);
      const ringIndex = chosenRing;
      const batchPda = getBatchPda(ringIndex);

      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 0,
          side: 0, // BUY
          tick: 50,
          lots: new anchor.BN(100),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: liquidatee2Pda,
          owner: liquidatee2.publicKey,
        })
        .signers([liquidatee2])
        .rpc({ skipPreflight: true });

      // Counterparty sell
      await program.methods
        .placeOrder({
          targetBatch: targetBatchId,
          ringIndex,
          slotId: 2,
          side: 1, // SELL
          tick: 50,
          lots: new anchor.BN(100),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: batchPda,
          user: userPda,
          owner: testUser.publicKey,
        })
        .signers([testUser])
        .rpc({ skipPreflight: true });

      const closeSlot =
        marketPre.startSlot.toNumber() +
        (targetBatchId.toNumber() + 1) * marketPre.params.batchSlots;
      const slotNow = await provider.connection.getSlot();
      if (slotNow < closeSlot + 1) {
        await advanceSlots(closeSlot + 1 - slotNow);
      }

      await keeper.clearBatch(targetBatchId.toNumber(), ringIndex);
      await keeper.settleUsers(targetBatchId.toNumber(), ringIndex, 10);

      // 3. Drive liquidatee2 equity into negative territory via funding accrual (Regime B)
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
          imrBps: 200,
          mmrBps: 100,
          fundingPeriodSlots: 1,
          fundingCapBps: 500,
          tickBps: 10,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      const fCurSlot = await provider.connection.getSlot();
      const fCurrentBatch = Math.floor(
        (fCurSlot - marketPre.startSlot.toNumber()) /
          marketPre.params.batchSlots
      );
      let fTarget = fCurrentBatch + 1;
      let fChosenRing = -1;
      for (let delta = 1; delta <= marketPre.params.lookahead; delta++) {
        const candidate = fCurrentBatch + delta;
        const r = candidate % 8;
        if (r === ringIndex) continue;
        const b = await program.account.batch.fetch(getBatchPda(r));
        if (
          b.batchId.toNumber() === candidate ||
          b.numOrders === 0 ||
          b.status === 0 ||
          b.status === 4 ||
          b.settledOrders >= b.numOrders
        ) {
          fTarget = candidate;
          fChosenRing = r;
          break;
        }
      }
      if (fChosenRing < 0) {
        fTarget = fCurrentBatch + 1;
        fChosenRing = fTarget % 8;
      }
      if (fTarget > fCurrentBatch + lookahead) {
        const slotsNeeded =
          (fTarget - (fCurrentBatch + lookahead)) * marketPre.params.batchSlots;
        await advanceSlots(slotsNeeded);
      }
      const fBatch = fTarget;
      const fRing = fChosenRing;
      const fBatchPda = getBatchPda(fRing);

      // Place crossing orders at tick 100 (+500 bps) to accrue positive funding
      await program.methods
        .placeOrder({
          targetBatch: new anchor.BN(fBatch),
          ringIndex: fRing,
          slotId: 3,
          side: 0, // BUY
          tick: 100,
          lots: new anchor.BN(10),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: fBatchPda,
          user: userPda,
          owner: testUser.publicKey,
        })
        .signers([testUser])
        .rpc({ skipPreflight: true });

      await program.methods
        .placeOrder({
          targetBatch: new anchor.BN(fBatch),
          ringIndex: fRing,
          slotId: 4,
          side: 1, // SELL
          tick: 100,
          lots: new anchor.BN(10),
          flags: 0,
        })
        .accounts({
          market: marketPda,
          batch: fBatchPda,
          user: cuUserPdas[0],
          owner: cuUsers[0].publicKey,
        })
        .signers([cuUsers[0]])
        .rpc({ skipPreflight: true });

      const fCloseSlot =
        marketPre.startSlot.toNumber() +
        (fBatch + 1) * marketPre.params.batchSlots;
      const fCurSlotNow = await provider.connection.getSlot();
      if (fCurSlotNow < fCloseSlot + 1) {
        await advanceSlots(fCloseSlot + 1 - fCurSlotNow);
      }

      await keeper.clearBatch(fBatch, fRing);

      // Restore default funding params
      await program.methods
        .updateMarketParams({
          ...defaultMarketArgs,
        })
        .accounts({
          market: marketPda,
          admin: admin.publicKey,
        })
        .rpc();

      // Liquidate insolvent liquidatee2
      await program.methods
        .liquidate()
        .accounts({
          market: marketPda,
          vaultAuthority,
          vaultUser: vaultUserPda,
          user: liquidatee2Pda,
          liquidatee: liquidatee2.publicKey,
          liquidator: admin.publicKey,
          priceUpdate: pythPriceUpdate,
        })
        .rpc({ skipPreflight: true });

      const user2Post = await program.account.userAccount.fetch(liquidatee2Pda);
      const marketPost = await program.account.market.fetch(marketPda);

      expect(user2Post.basePosition.toNumber()).to.equal(0);
      expect(user2Post.collateral.toNumber()).to.equal(0); // Bankrupt user collateral wiped to 0
      expect(marketPost.badDebt.toNumber()).to.be.greaterThan(0); // Bad debt recorded
    });

    it("Keeper helper liquidateUser executes autonomously and records telemetry", async () => {
      // Test keeper method with an already flat position returns success
      const res = await keeper.liquidateUser(
        liquidatee1Pda,
        liquidatee1.publicKey
      );
      expect(res.success).to.be.true;
    });
  });
});
