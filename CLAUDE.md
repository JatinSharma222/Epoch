# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Epoch is a Frequent Batch Auction (FBA) perpetual-futures exchange on Solana (devnet research prototype). Orders accumulate in discrete batches (a few slots each) and every crossing order in a batch fills at one uniform clearing price. Canonical specs: `docs/MECHANISM_SPEC.md` (clearing algorithm), `docs/ARCHITECTURE.md`, `docs/ORACLE_MODES.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/THREAT_MODEL.md`.

Toolchain: Rust 1.89.0 (`rust-toolchain.toml`), Solana CLI 3.0.15, Anchor 0.32.0, Bun (package manager and test runner everywhere).

**Deployment lags source.** The live devnet program (`ER8SS…`) was last deployed 2026-10-19 and matches the source around commit `43e6fcd`. Later program changes (security fixes ADD-1/2, H-1..H-5, C-2, authority oracle, new events, error code 6024) are not deployed; the README documents this. Don't describe source-only behavior as live, and expect error codes ≥ 6024 to be off by one against devnet.

## Commands

```bash
# On-chain program + reference crate (Cargo workspace: programs/*, crates/*)
make build                        # devnet flavor (devnet-faucet) — what is deployed
make build-local                  # local flavor (devnet-faucet + authority-oracle) — what local:up deploys
make idl                          # regenerate IDL and copy to app/ and keeper/
make check                        # fmt, clippy + tests for every flavor, idl-check (what CI runs)
make test                         # cargo test for default, devnet and local feature sets
cargo test -p epoch --test test_oracle_trust          # one integration test file
cargo test -p epoch --test differential <test_name>   # one test by name
cargo test -p epoch --features devnet-faucet --test test_faucet_cooldown   # feature-gated test files need the feature
make anchor-test                  # ts-mocha on tests/epoch.ts + tests/exploits.ts against a local validator (devnet flavor)

# Frontend (app/, Next.js 14)
cd app && bun run dev | bun run build
cd app && bunx tsc --noEmit                          # typecheck
cd app && bun test                                   # bun:test unit tests
cd app && bun test src/lib/clearingEngine.test.ts    # single file

# Keeper (keeper/)
cd keeper && bun run start [--local]    # run daemon (devnet by default)
cd keeper && bun test
cd keeper && bun run typecheck           # strict tsc; Program<Epoch> is typed from the generated IDL

# Shared SDK (packages/sdk)
cd packages/sdk && bun test             # PDAs vs. real devnet addresses, constants vs. Rust
cd packages/sdk && bun run typecheck

# Root (formatting is Prettier, JS/TS only)
bun install               # one Bun workspace: app, keeper, packages/* share the root bun.lock
bun run lint | bun run lint:fix
bun run local:up          # local validator + authority-oracle build/deploy + market init + keeper + app
bun run test:local:e2e    # 8-step local E2E suite against 127.0.0.1:8899
bun run local:down
bun run scripts/ops/preflight.ts               # devnet health check
bun run scripts/verify/test_golden_vectors.ts  # TS clearing engine vs. Rust golden vectors
```

CI (`.github/workflows/ci.yml`) runs `make fmt/clippy/test`, fails if `cargo test` changes `evidence/golden_vectors.json`, runs `make idl-check`, Prettier, SDK and keeper typecheck/tests, the golden-vector parity script, and the app typecheck/tests/build.

The repo is a Bun workspace with isolated installs: each package only sees dependencies it declares, so add a dependency to the `package.json` of the package (or root, for `scripts/`) that imports it. Run `bun run lint:fix` and `cargo fmt --all` before committing.

Scripts are grouped by purpose under `scripts/` (`local/`, `ops/`, `verify/`, `e2e/`, `soak/`, `bench/`, `oracle/`, `screenshots/`, `simulations/`) and run from the repo root with `bun run scripts/<group>/<name>.ts`. They resolve repo files via `path.resolve(__dirname, "../../...")`, so keep that depth if you move one. Many send real devnet transactions using local keypairs — read a script before running it.

## Architecture

**On-chain program (`programs/epoch`, Anchor).** `lib.rs` is a thin dispatcher; each instruction's accounts struct and `handle_*` function live in `src/instructions/<name>.rs`. State in `src/state/`:
- `Market` PDA (seed `"market"`): global params (batch_slots, lookahead, IMR/MMR/fee bps, k_ticks=101, oracle limits).
- `Batch` ring buffer: R=8 zero-copy (`bytemuck`) PDAs, each with per-tick aggregate `bid_qty`/`ask_qty` arrays and up to 128 orders. Orders may target at most `lookahead` batches ahead. Layout changes affect account size and CU limits.
- `UserAccount` PDA (seed `"user", owner`): collateral, base/quote positions, pending margin reservations, funding snapshot.
- Backstop vault is a `UserAccount` owned by the `"vault"` PDA; `vault_quote` posts a skewed 3-rung ladder into batches.

Batch lifecycle: `place_order` (locks margin, bumps tick arrays) → batch closes at its close slot → `clear_batch` (reads oracle, computes uniform clearing tick: max volume → min imbalance → midpoint toward center tick) → `settle_users` (paged, ≤16 users/tx, bitmap prevents double settlement) → slot reused. Batches not cleared within `max_clear_delay_slots` can be voided permissionlessly via `expire_and_release`. Units: prices are micro-USDC, 1 lot = 0.001 SOL, orders are tick offsets (bps) relative to the oracle.

Feature flags (in `programs/epoch/Cargo.toml`) change the program surface, so never use a bare `anchor build`/`anchor test` — use the Makefile, which defines the flavors:
- `authority-oracle`: replaces Pyth verification with a `post_price` instruction and an oracle PDA written by an off-chain median aggregator. Used by `local:up`; default build uses Pyth (`oracle.rs` routes on this flag).
- `devnet-faucet`: enables the mock-USDC `faucet` instruction. Part of both the devnet and local flavors.
- Some test files are gated with `#![cfg(feature = ...)]`; `make test` runs every flavor so none are skipped.

**Clearing-engine parity (important).** The clearing algorithm exists in three places that must agree exactly:
1. On-chain: `programs/epoch/src/instructions/clear_batch.rs` / `settle_users.rs`.
2. Reference crate `crates/epoch-ref` (pure Rust, also compiled to WASM, exposing `wasm_clearing_price` etc.). Program tests in `programs/epoch/tests/differential.rs` and `property_invariants.rs` diff the program against it; `export_golden_vectors.rs` writes `evidence/golden_vectors.json`.
3. TS port `app/src/lib/clearingEngine.ts` (used for UI indicative previews) plus the checked-in `app/src/lib/epoch_ref.wasm`.

When changing clearing, rounding, or allocation logic, update all three, regenerate golden vectors and the WASM, and run `cargo test`, `scripts/verify/test_golden_vectors.ts`, and `app` bun tests.

**Shared SDK (`packages/sdk`, `@epoch/sdk`).** Single home for the generated IDL (`src/idl/epoch.json`) and its TypeScript type (`src/idl/epoch.ts`, excluded from Prettier), PDA helpers (`findMarketPda(programId)`, …), protocol constants, and `createEpochProgram(provider, programId)`, which returns a typed `Program<Epoch>` and keeps instructions and PDAs on the same program ID. App, keeper and scripts all import it; don't add new IDL copies or hand-written PDA derivations. The IDL is generated with all features (a superset of every flavor). After any change to instructions, accounts, events or errors, run `make idl`; CI's `make idl-check` fails otherwise. With the typed client, use `.accountsPartial()` when passing PDAs Anchor could resolve itself — unknown account names are a type error, which is how wrong account wiring gets caught.

**Config.** Deployment addresses live in root `epoch.config.json`, mirrored in `app/src/lib/epoch.config.json` (keep them identical; the SDK test checks PDAs against the root copy). The app resolves addresses as `NEXT_PUBLIC_*` env → `EPOCH_*` env → `epoch.config.json` (`app/src/lib/constants.ts`). The v1 program ID `ER8SSfvp7roW6asG429Uv3mHY1aEd1jxGBdigLu27284` is hard-coded in `declare_id!`, `Anchor.toml`, the config files, and the keeper fallback. A fresh `anchor build` can generate a different `target/deploy/epoch-keypair.json`; deploying that causes discriminator/ID mismatches (see `docs/archive/QA_BASELINE_REPORT.md`).

**Keeper (`keeper/src`).** `keeper.ts` (`EpochKeeper`) scans the 8 ring PDAs each slot (WebSocket slot subscription with an HTTP polling fallback watchdog). It cranks `clear_batch` with a Pyth Hermes update, pages `settle_users`, posts vault quotes, and skips empty batches. `aggregator/` is the multi-venue CEX L1 median used in authority-oracle mode (≥3 sources, freshness and outlier filters). Operations: `docs/KEEPER_RUNBOOK.md`.

**Frontend (`app/`).** This is a client-only Next.js 14 app with no backend. `src/app/page.tsx` holds nearly all state and polls Solana RPC with `setInterval` loops (slot, batch, user account, vault inventory, balances). It passes props down to the components in `src/components/`. `src/lib/marketData.ts` pulls Binance public REST data for the chart, ticker, and reference depth. That data is display context only, not the protocol oracle. On an RPC outage the UI shows explicit warnings instead of synthetic prices; keep it that way. `src/lib/constants.ts` resolves env-pinned addresses and delegates derivation to the SDK (read env vars with literal `process.env.NAME` so Next.js inlines them). `src/lib/errors.ts` maps program error codes to user-facing messages. UI primitives live in `src/components/ui/` (exported via `index.ts`), and `src/app/design-system/page.tsx` is a live showcase. Design tokens are in `app/tailwind.config.js`; the historical redesign spec is `docs/archive/FRONTEND_REDESIGN_PROPOSAL.md`.

**Evidence.** `evidence/` holds JSON reports produced by scripts and tests (screenshots are local-only and git-ignored). The README and docs quote numbers from these files. `scripts/ops/export_snapshot.ts` writes `evidence/snapshot.json` and copies into `app/public/data/`, which the Evidence view loads.

**Docs layout.** Top-level `docs/` holds current specs and runbooks; `docs/security/` holds audit reports, `docs/design/` holds remediation design notes (H4, H5, M1, C2), and `docs/archive/` holds superseded phase plans and trackers — don't treat archive content as current.
