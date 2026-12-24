// Breadth first launch buyer for the make.fun pump.fun paper replay.
// The signal is how many different wallets bought in a coin's first slot. A launch with
// broad participation gets a full conviction size. A launch with thinner but still real
// participation gets a minimum size until enough coins have been traded for the guardrail.
// Exits are a hard stop, a modest take profit and a wide trailing stop.

import {
  LAMPORTS_PER_SOL,
  runBot,
  type BotState,
  type BuyInput,
  type Curve,
  type OrderInput,
  type SellInput,
} from './vendor/makefun-bot.ts';

const MIN_RQ = LAMPORTS_PER_SOL;
const CONVICTION_UNIQUE = 10;
const CONVICTION_UNIQUE_LOW = 8;
const CONVICTION_RQ_LOW = 15n * LAMPORTS_PER_SOL;
const FILLER_UNIQUE = 7;
const FILLER_RQ = 5n * LAMPORTS_PER_SOL;
const MAX_SIZE = LAMPORTS_PER_SOL / 5n;
const FILLER_SIZE = LAMPORTS_PER_SOL / 100n;
const MIN_SIZE = LAMPORTS_PER_SOL / 100n;
const TARGET_COINS = 20;

const MIN_BUYS = 5;
const MIN_BUY_VOLUME = LAMPORTS_PER_SOL;
const MIN_BUY_RATIO = 1.2;

const TAKE_PROFIT = 0.2;
const STOP_LOSS = 0.08;
const TRAIL_ARM = 0.2;
const TRAIL_GAP = 0.1;
const MAX_HOLD_SLOTS = 300;
const FILLER_TAKE_PROFIT = 0.06;
const FILLER_STOP_LOSS = 0.04;
const FILLER_HOLD_SLOTS = 60;
const MAX_SLIPPAGE_BPS = 10_000;

interface PositionInfo {
  entry_price: number;
  peak_price: number;
  open_slot: number;
  conviction: boolean;
}

interface SlotFlow {
  buys: number;
  sells: number;
  buy_volume: bigint;
  sell_volume: bigint;
  buyers: Set<string>;
}

const info = new Map<string, PositionInfo>();
const bought = new Set<string>();
const intent = new Map<string, boolean>();

function priceOf(curve: Curve): number {
  if (curve.virtual_token_reserves === 0n) return 0;
  return Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
}

function pendingFor(state: BotState, mint: string, side: 'buy' | 'sell'): boolean {
  for (const order of state.pending.values()) {
    if (order.order.mint === mint && order.order.side === side) return true;
  }
  return false;
}

function readFlows(batch: { events: readonly { event: string; mint?: string; user?: string; quote_amount?: number; is_buy?: boolean }[] }): Map<string, SlotFlow> {
  const flows = new Map<string, SlotFlow>();
  for (const event of batch.events) {
    if (event.event !== 'TradeEvent' || event.mint === undefined) continue;
    let flow = flows.get(event.mint);
    if (flow === undefined) {
      flow = { buys: 0, sells: 0, buy_volume: 0n, sell_volume: 0n, buyers: new Set<string>() };
      flows.set(event.mint, flow);
    }
    const amount = BigInt(event.quote_amount ?? 0);
    if (event.is_buy === true) {
      flow.buys += 1;
      flow.buy_volume += amount;
    } else {
      flow.sells += 1;
      flow.sell_volume += amount;
    }
    if (event.user !== undefined) flow.buyers.add(event.user);
  }
  return flows;
}

await runBot({
  onBatch(state, batch) {
    for (const [mint, holding] of state.positions) {
      let current = info.get(mint);
      if (current === undefined) {
        const entry_price = Number(holding.cost_lamports) / Number(holding.token_amount);
        current = {
          entry_price,
          peak_price: entry_price,
          open_slot: batch.slot,
          conviction: intent.get(mint) ?? false,
        };
        info.set(mint, current);
      }
      const curve = state.curves.get(mint);
      if (curve !== undefined) {
        const price = priceOf(curve);
        if (price > current.peak_price) current.peak_price = price;
      }
    }
    for (const mint of [...info.keys()]) {
      if (!state.positions.has(mint)) {
        info.delete(mint);
        intent.delete(mint);
      }
    }

    const orders: OrderInput[] = [];

    for (const [mint, holding] of state.positions) {
      if (pendingFor(state, mint, 'sell')) continue;
      const curve = state.curves.get(mint);
      const current = info.get(mint);
      if (curve === undefined || current === undefined || curve.complete) continue;
      const price = priceOf(curve);
      if (price <= 0 || current.entry_price <= 0) continue;
      const change = price / current.entry_price - 1;
      const peak_change = current.peak_price / current.entry_price - 1;
      const held = batch.slot - current.open_slot;
      const take_profit = current.conviction ? TAKE_PROFIT : FILLER_TAKE_PROFIT;
      const stop_loss = current.conviction ? STOP_LOSS : FILLER_STOP_LOSS;
      const hold_limit = current.conviction ? MAX_HOLD_SLOTS : FILLER_HOLD_SLOTS;
      const trail = current.conviction && peak_change >= TRAIL_ARM && price <= current.peak_price * (1 - TRAIL_GAP);
      const exit = change >= take_profit || change <= -stop_loss || trail || held >= hold_limit;
      if (exit) {
        const sell: SellInput = {
          side: 'sell',
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        };
        orders.push(sell);
      }
    }

    const flows = readFlows(batch);
    const candidates: { mint: string; size: bigint; conviction: boolean; buyers: number; rq: bigint }[] = [];

    for (const [mint, flow] of flows) {
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      if (curve.created_slot !== batch.slot) continue;
      if (curve.trades !== flow.buys + flow.sells) continue;
      if (curve.real_quote_reserves < MIN_RQ) continue;
      if (flow.buys < MIN_BUYS || flow.buyers.size < FILLER_UNIQUE) continue;
      if (flow.buy_volume < MIN_BUY_VOLUME) continue;
      if (flow.buy_volume * 10n < flow.sell_volume * 12n) continue;
      if (state.positions.has(mint) || pendingFor(state, mint, 'buy') || bought.has(mint)) continue;

      const unique = flow.buyers.size;
      const conviction =
        unique >= CONVICTION_UNIQUE ||
        (unique >= CONVICTION_UNIQUE_LOW && curve.real_quote_reserves >= CONVICTION_RQ_LOW);
      if (!conviction) {
        if (curve.real_quote_reserves < FILLER_RQ) continue;
        if (bought.size >= TARGET_COINS) continue;
      }
      const cap = state.maxBuyLamports(mint);
      const want = conviction ? MAX_SIZE : FILLER_SIZE;
      const size = cap < want ? cap : want;
      if (size < MIN_SIZE) continue;
      candidates.push({ mint, size, conviction, buyers: unique, rq: curve.real_quote_reserves });
    }

    candidates.sort((a, b) => {
      if (a.buyers !== b.buyers) return b.buyers - a.buyers;
      return a.rq === b.rq ? 0 : a.rq > b.rq ? -1 : 1;
    });

    const caps = state.hello.caps;
    let free = state.freeCashLamports();
    let placed = 0;
    for (const candidate of candidates) {
      if (orders.length >= caps.max_orders_per_batch) break;
      if (state.committedPositionCount() + placed >= caps.max_open_positions) break;
      const fee = state.txFeeLamports();
      if (free < candidate.size + fee) continue;
      const buy: BuyInput = {
        side: 'buy',
        mint: candidate.mint,
        quote_lamports: candidate.size,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      };
      orders.push(buy);
      bought.add(candidate.mint);
      intent.set(candidate.mint, candidate.conviction);
      free -= candidate.size + fee;
      placed += 1;
    }

    return orders;
  },
});
