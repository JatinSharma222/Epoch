use crate::errors::EpochError;
use crate::state::constants::{K_TICKS, MAX_ORDERS, RING_SIZE};
use anchor_lang::prelude::*;

/// Market parameters stored inline in the Market account.
/// All defaults are from `02-MECHANISM_SPEC.md` §1, §9 and `01-ARCHITECTURE.md` §5.1.
#[zero_copy]
#[derive(Debug, PartialEq, Eq)]
#[repr(C)]
pub struct MarketParams {
    /// Base lot size in lamports (default 1000 = 0.001 SOL).
    pub base_lot: u64,
    /// Price granularity in micro-USDC (default 1000 = $0.001).
    pub price_tick: u64,
    /// Minimum order size in lots (default 10).
    pub min_order_lots: u64,
    /// Minimum order notional in micro-USDC (default 10_000_000 = $10).
    pub min_order_notional: u64,
    /// Funding period length in slots (default 72000 ≈ 8 hours).
    pub funding_period_slots: u32,
    /// Slots per batch (default 2).
    pub batch_slots: u16,
    /// Lookahead: how many future batches an order may target (default 3).
    pub lookahead: u16,
    /// Number of price ticks in the grid (default 101, must be odd).
    pub k_ticks: u16,
    /// Basis points per tick (default 1).
    pub tick_bps: u16,
    /// Initial margin requirement in bps (default 1000 = 10%).
    pub imr_bps: u16,
    /// Maintenance margin requirement in bps (default 500 = 5%).
    pub mmr_bps: u16,
    /// Trading fee in bps on filled notional (default 5).
    pub fee_bps: u16,
    /// Liquidation penalty in bps (default 100).
    pub liq_penalty_bps: u16,
    /// Max oracle age in seconds before rejection (default 10).
    pub max_oracle_age_secs: u16,
    /// Max oracle confidence / price ratio in bps (default 20).
    pub max_conf_bps: u16,
    /// Max slots after batch close before VOID (default 4).
    pub max_clear_delay_slots: u16,
    /// Max orders allowed per batch (default 128).
    pub max_orders_per_batch: u16,
    /// Funding rate cap in bps (default 50).
    pub funding_cap_bps: u16,
    /// Padding for 8-byte alignment (offset 62 -> 64).
    pub _pad0: [u8; 2],
}

impl MarketParams {
    pub fn validate(&self) -> Result<()> {
        require!(self.price_tick > 0, EpochError::InvalidMarketParameter);
        require!(self.base_lot > 0, EpochError::InvalidMarketParameter);
        require!(self.batch_slots > 0, EpochError::InvalidMarketParameter);
        require!(
            self.funding_period_slots > 0,
            EpochError::InvalidMarketParameter
        );
        require!(self.mmr_bps > 0, EpochError::InvalidMarketParameter);
        require!(
            self.imr_bps > self.mmr_bps,
            EpochError::InvalidMarketParameter
        );
        require!(self.imr_bps <= 10_000, EpochError::InvalidMarketParameter);
        require!(self.fee_bps <= 50, EpochError::InvalidMarketParameter);
        require!(
            self.liq_penalty_bps <= 500,
            EpochError::InvalidMarketParameter
        );
        require!(
            self.funding_cap_bps <= 500,
            EpochError::InvalidMarketParameter
        );
        require!(
            self.k_ticks > 0 && self.k_ticks % 2 == 1 && (self.k_ticks as usize) <= K_TICKS,
            EpochError::InvalidTick
        );
        require!(self.tick_bps > 0, EpochError::InvalidMarketParameter);
        require!(
            self.lookahead > 0 && (self.lookahead as usize) < (RING_SIZE as usize),
            EpochError::InvalidMarketParameter
        );
        require!(
            self.max_orders_per_batch > 0 && (self.max_orders_per_batch as usize) <= MAX_ORDERS,
            EpochError::InvalidMarketParameter
        );
        require!(
            self.max_oracle_age_secs > 0,
            EpochError::InvalidMarketParameter
        );
        require!(self.max_conf_bps > 0, EpochError::InvalidMarketParameter);
        require!(
            self.max_clear_delay_slots > 0,
            EpochError::InvalidMarketParameter
        );
        Ok(())
    }
}

impl Default for MarketParams {
    fn default() -> Self {
        Self {
            base_lot: 1000,
            price_tick: 1000,
            min_order_lots: 10,
            min_order_notional: 10_000_000,
            funding_period_slots: 72000,
            batch_slots: 2,
            lookahead: 3,
            k_ticks: 101,
            tick_bps: 1,
            imr_bps: 1000,
            mmr_bps: 500,
            fee_bps: 5,
            liq_penalty_bps: 100,
            max_oracle_age_secs: 10,
            max_conf_bps: 20,
            max_clear_delay_slots: 20,
            max_orders_per_batch: 128,
            funding_cap_bps: 50,
            _pad0: [0; 2],
        }
    }
}

/// On-chain parameters for the Backstop Vault demo liquidity engine (architecture §9).
#[zero_copy]
#[derive(Debug, PartialEq, Eq)]
#[repr(C)]
pub struct VaultParams {
    /// Rung offsets in basis points relative to oracle (default [3, 6, 10]).
    pub quote_offset_bps: [u16; 3],
    /// Padding for 8-byte alignment.
    pub _pad0: [u8; 2],
    /// Lot sizes for each rung (default [10, 20, 30]).
    pub quote_lots: [u64; 3],
    /// Maximum allowed position in lots before quoting stops (default 1000).
    pub max_inventory_lots: u64,
    /// Max inventory skew in basis points (default 5).
    pub skew_bps: u16,
    /// Max oracle confidence in bps before quoting halts (default 15).
    pub max_conf_bps: u16,
    /// Active flag (1 = active, 0 = paused).
    pub is_active: u8,
    /// Padding to 8-byte boundary.
    pub _pad1: [u8; 3],
}

impl VaultParams {
    pub fn validate(&self) -> Result<()> {
        require!(
            self.max_inventory_lots > 0,
            EpochError::InvalidVaultParameter
        );
        require!(self.is_active <= 1, EpochError::InvalidVaultParameter);
        require!(self.max_conf_bps > 0, EpochError::InvalidVaultParameter);
        for &lot in &self.quote_lots {
            require!(lot > 0, EpochError::InvalidVaultParameter);
        }
        for &off in &self.quote_offset_bps {
            require!(off > 0, EpochError::InvalidVaultParameter);
        }
        require!(
            self.quote_offset_bps[0] < self.quote_offset_bps[1]
                && self.quote_offset_bps[1] < self.quote_offset_bps[2],
            EpochError::InvalidVaultParameter
        );
        Ok(())
    }
}

impl Default for VaultParams {
    fn default() -> Self {
        Self {
            quote_offset_bps: [3, 6, 10],
            _pad0: [0; 2],
            quote_lots: [10, 20, 30],
            max_inventory_lots: 1000,
            skew_bps: 5,
            max_conf_bps: 15,
            is_active: 1,
            _pad1: [0; 3],
        }
    }
}

/// Global market configuration account (PDA seed `[b"market"]`).
///
/// One per market. Contains admin keys, oracle config, funding state,
/// and fee/insurance pools. Zero-copy for efficient on-chain access.
///
/// Field ordering: i128 fields first (16-byte aligned), then Pubkeys (32B)
/// and u64 fields. Avoids implicit padding under `#[repr(C)]`.
#[account(zero_copy)]
#[derive(Debug)]
#[repr(C)]
pub struct Market {
    /// Cumulative funding index, fixed-point with F_SCALE = 10^9.
    pub funding_index: i128,
    /// Admin authority (devnet only; can update params and fund vault).
    pub admin: Pubkey,
    /// Dedicated oracle authority for posting prices in Authority Oracle mode.
    pub oracle_authority: Pubkey,
    /// Mock USDC mint address.
    pub quote_mint: Pubkey,
    /// SPL token account holding all user collateral.
    pub collateral_vault: Pubkey,
    /// Pyth SOL/USD feed id (32 bytes, verified on-chain).
    pub oracle_feed_id: [u8; 32],
    /// All tunable market parameters (inline struct).
    pub params: MarketParams,
    /// Slot at which batch counting begins; `batch_id = (slot - start_slot) / N`.
    pub start_slot: u64,
    /// Next batch_id that needs clearing (monotonic pointer).
    pub next_batch_to_clear: u64,
    /// Last observed oracle price (for display and coarse checks).
    pub last_oracle_price: u64,
    /// Slot at which last_oracle_price was cleared/observed.
    pub last_oracle_slot: u64,
    /// Sum of all long positions in lots (= sum of all short positions).
    pub open_interest_lots: u64,
    /// Accrued trading fees in micro-USDC.
    pub fee_pool: u64,
    /// Accrued insurance fund in micro-USDC.
    pub insurance_fund: u64,
    /// Cumulative bad debt in micro-USDC not covered by insurance fund.
    pub bad_debt: u64,
    /// Backstop vault parameters (inline struct, 48 bytes).
    pub vault_params: VaultParams,
    /// PDA bump for the market account.
    pub bump: u8,
    /// Padding to align to 8-byte boundary.
    pub _pad_bump: [u8; 7],
    /// Wall-clock Unix timestamp (seconds) of the last oracle update.
    pub last_oracle_timestamp: i64,
    /// Reserved space for future fields without reallocation.
    pub _reserved: [u8; 16],
}

const _: () = {
    assert!(std::mem::size_of::<MarketParams>() % 8 == 0);
    assert!(std::mem::size_of::<MarketParams>() == 64);
    assert!(std::mem::size_of::<VaultParams>() % 8 == 0);
    assert!(std::mem::size_of::<VaultParams>() == 48);
    assert!(std::mem::size_of::<Market>() == 384);
    assert!(std::mem::size_of::<Market>() % 16 == 0);
};

impl anchor_lang::AnchorSerialize for MarketParams {
    fn serialize<W: std::io::Write>(&self, writer: &mut W) -> std::io::Result<()> {
        writer.write_all(bytemuck::bytes_of(self))
    }
}

impl anchor_lang::AnchorDeserialize for MarketParams {
    fn deserialize(buf: &mut &[u8]) -> std::io::Result<Self> {
        let mut val = Self::default();
        std::io::Read::read_exact(buf, bytemuck::bytes_of_mut(&mut val))?;
        Ok(val)
    }

    fn deserialize_reader<R: std::io::Read>(reader: &mut R) -> std::io::Result<Self> {
        let mut val = Self::default();
        reader.read_exact(bytemuck::bytes_of_mut(&mut val))?;
        Ok(val)
    }
}

impl anchor_lang::AnchorSerialize for VaultParams {
    fn serialize<W: std::io::Write>(&self, writer: &mut W) -> std::io::Result<()> {
        writer.write_all(bytemuck::bytes_of(self))
    }
}

impl anchor_lang::AnchorDeserialize for VaultParams {
    fn deserialize(buf: &mut &[u8]) -> std::io::Result<Self> {
        let mut val = Self::default();
        std::io::Read::read_exact(buf, bytemuck::bytes_of_mut(&mut val))?;
        Ok(val)
    }

    fn deserialize_reader<R: std::io::Read>(reader: &mut R) -> std::io::Result<Self> {
        let mut val = Self::default();
        reader.read_exact(bytemuck::bytes_of_mut(&mut val))?;
        Ok(val)
    }
}
