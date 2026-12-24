// High conviction breakout scalper for the make.fun pump.fun paper replay.
// It buys only a launch that already holds real liquidity and broad buy pressure.
// Core launches get one large position with a tight stop and a quick take profit.
// Thin launches get a starter position only until enough coins have been traded.

import {
  LAMPORTS_PER_SOL,
  runBot,
  type BotState,
  type BuyInput,
  type Curve,
  type OrderInput,
  type SellInput,
} from './vendor/makefun-bot.ts';

const CORE_RESERVE = 20n * LAMPORTS_PER_SOL;
const STARTER_RESERVE = 2n * LAMPORTS_PER_SOL;
const CORE_SIZE = (LAMPORTS_PER_SOL * 3n) / 10n;
const STARTER_SIZE = LAMPORTS_PER_SOL / 100n;
const MIN_SIZE = LAMPORTS_PER_SOL / 100n;
const STARTER_LIMIT = 20;

const MIN_BUYS = 5;
const MIN_BUYERS = 5;
const MIN_BUY_VOLUME = LAMPORTS_PER_SOL;
const MIN_BUY_RATIO = 1.2;

const CORE_TAKE_PROFIT = 0.15;
const CORE_STOP_LOSS = 0.06;
const CORE_HOLD_SLOTS = 100;
const STARTER_TAKE_PROFIT = 0.06;
const STARTER_STOP_LOSS = 0.04;
const STARTER_HOLD_SLOTS = 60;
const MAX_SLIPPAGE_BPS = 10_000;

type Grade = 'core' | 'starter';

interface OpenTrade {
  entry_price: number;
  open_slot: number;
  grade: Grade;
}

interface LaunchTape {
  buys: number;
  sells: number;
  buy_volume: bigint;
  sell_volume: bigint;
  buyers: Set<string>;
}

const open = new Map<string, OpenTrade>();
const entered = new Set<string>();
const grade_at_buy = new Map<string, Grade>();

function priceOf(curve: Curve): number {
  if (curve.virtual_token_reserves === 0n) return 0;
  return Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
}

function hasOrder(state: BotState, mint: string, side: 'buy' | 'sell'): boolean {
  for (const pending of state.pending.values()) {
    if (pending.order.mint === mint && pending.order.side === side) return true;
  }
  return false;
}

function tapeOf(events: readonly unknown[]): Map<string, LaunchTape> {
  const tapes = new Map<string, LaunchTape>();
  for (const raw of events) {
    const event = raw as {
      event?: string;
      mint?: string;
      user?: string;
      quote_amount?: number;
      is_buy?: boolean;
    };
    if (event.event !== 'TradeEvent' || event.mint === undefined) continue;
    let tape = tapes.get(event.mint);
    if (tape === undefined) {
      tape = { buys: 0, sells: 0, buy_volume: 0n, sell_volume: 0n, buyers: new Set<string>() };
      tapes.set(event.mint, tape);
    }
    const amount = BigInt(event.quote_amount ?? 0);
    if (event.is_buy === true) {
      tape.buys += 1;
      tape.buy_volume += amount;
    } else {
      tape.sells += 1;
      tape.sell_volume += amount;
    }
    if (event.user !== undefined) tape.buyers.add(event.user);
  }
  return tapes;
}

function riskOf(grade: Grade): { takeProfit: number; stopLoss: number; holdSlots: number } {
  if (grade === 'core') {
    return { takeProfit: CORE_TAKE_PROFIT, stopLoss: CORE_STOP_LOSS, holdSlots: CORE_HOLD_SLOTS };
  }
  return { takeProfit: STARTER_TAKE_PROFIT, stopLoss: STARTER_STOP_LOSS, holdSlots: STARTER_HOLD_SLOTS };
}

await runBot({
  onBatch(state, batch) {
    for (const [mint, holding] of state.positions) {
      if (open.has(mint)) continue;
      open.set(mint, {
        entry_price: Number(holding.cost_lamports) / Number(holding.token_amount),
        open_slot: batch.slot,
        grade: grade_at_buy.get(mint) ?? 'starter',
      });
    }
    for (const mint of [...open.keys()]) {
      if (!state.positions.has(mint)) {
        open.delete(mint);
        grade_at_buy.delete(mint);
      }
    }

    const orders: OrderInput[] = [];

    for (const [mint, holding] of state.positions) {
      if (hasOrder(state, mint, 'sell')) continue;
      const curve = state.curves.get(mint);
      const trade = open.get(mint);
      if (curve === undefined || trade === undefined || curve.complete) continue;
      const price = priceOf(curve);
      if (price <= 0 || trade.entry_price <= 0) continue;
      const change = price / trade.entry_price - 1;
      const risk = riskOf(trade.grade);
      const time_up = batch.slot - trade.open_slot >= risk.holdSlots;
      if (change >= risk.takeProfit || change <= -risk.stopLoss || time_up) {
        const sell: SellInput = {
          side: 'sell',
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        };
        orders.push(sell);
      }
    }

    const tapes = tapeOf(batch.events);
    const picks: { mint: string; size: bigint; grade: Grade; reserve: bigint }[] = [];

    for (const [mint, tape] of tapes) {
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      if (curve.created_slot !== batch.slot) continue;
      if (curve.trades !== tape.buys + tape.sells) continue;
      if (curve.real_quote_reserves < STARTER_RESERVE) continue;
      if (tape.buys < MIN_BUYS || tape.buyers.size < MIN_BUYERS) continue;
      if (tape.buy_volume < MIN_BUY_VOLUME) continue;
      if (tape.buy_volume * 10n < tape.sell_volume * 12n) continue;
      if (state.positions.has(mint) || hasOrder(state, mint, 'buy') || entered.has(mint)) continue;

      const core = curve.real_quote_reserves >= CORE_RESERVE;
      if (!core && entered.size >= STARTER_LIMIT) continue;
      const cap = state.maxBuyLamports(mint);
      const want = core ? CORE_SIZE : STARTER_SIZE;
      const size = cap < want ? cap : want;
      if (size < MIN_SIZE) continue;
      picks.push({ mint, size, grade: core ? 'core' : 'starter', reserve: curve.real_quote_reserves });
    }

    picks.sort((a, b) => (a.reserve === b.reserve ? 0 : a.reserve > b.reserve ? -1 : 1));

    const caps = state.hello.caps;
    let free = state.freeCashLamports();
    let added = 0;
    for (const pick of picks) {
      if (orders.length >= caps.max_orders_per_batch) break;
      if (state.committedPositionCount() + added >= caps.max_open_positions) break;
      const fee = state.txFeeLamports();
      if (free < pick.size + fee) continue;
      const buy: BuyInput = {
        side: 'buy',
        mint: pick.mint,
        quote_lamports: pick.size,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      };
      orders.push(buy);
      entered.add(pick.mint);
      grade_at_buy.set(pick.mint, pick.grade);
      free -= pick.size + fee;
      added += 1;
    }

    return orders;
  },
});
