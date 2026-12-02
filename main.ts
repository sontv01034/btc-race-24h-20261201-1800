// Ridge Runner: a slow-trend rider for cbBTC on 1-minute bars.
//
// Idea: on 1-minute bars the pool price is noisy and mostly flat, and a
// full round trip costs ~26 bps in fees, slippage and impact, so the bot
// only trades when a slow trend is clearly established and then rides it
// until the trend itself turns or a trailing stop is hit. Mean-reversion
// entries (buying dips against the trend) lose on this data; this bot
// never buys a falling market and never sells into a rising one.
//
// Trend gauge: EMA(40) vs EMA(160) on closes, both seeded at the first
// close. The harness sends no warm-up bars, so the gate is low on purpose:
// trading may start after 30 bars, long before the slow EMA has fully
// converged, and the entry threshold (25 bps of EMA spread) is small
// enough to catch the early part of a real move.
//
// Entry (flat): EMA spread above +20 bps, close above the fast EMA, and
// the spread wider than it was 20 bars ago (the trend is strengthening).
// Exit (holding): spread below 0 bps, or close 200 bps under the peak
// since entry (trailing stop), or close 250 bps under the entry price
// (hard stop). After any exit the bot waits 30 bars before re-entering,
// so a whipsaw cannot churn it bar after bar. The wide trailing stop
// matters: 1-minute closes routinely swing tens of bps, so a tight
// trail cuts winners early; 200 bps lets a real trend run (tuned on the
// dev window: 80 bps trail gave +$10.06 on 6 trades, 200 bps gives
// +$23.94 on 4 trades).
//
// Sizing: one position at a time, 99% of cash on entry, the whole position
// on exit. Long only, no leverage, no shorts. Deterministic: no clock,
// no environment, no randomness; every decision is a pure function of
// the bars seen so far.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// Prices arrive at price_scale 5: raw price / 1e5 = USDC per cbBTC.
const PRICE_DIV = 1e5;
const FAST_N = 40;
const SLOW_N = 160;
const MIN_BARS_BEFORE_TRADE = 30;
const ENTER_SPREAD_BPS = 20;
const EXIT_SPREAD_BPS = 0;
const TRAIL_BPS = 200;
const STOP_BPS = 250;
const COOLDOWN_BARS = 30;
const TREND_LOOKBACK = 20;
const MAX_SLIPPAGE_BPS = 100;

let emaFast = 0;
let emaSlow = 0;
let barsSeen = 0;
let entryPrice = 0;
let peakSinceEntry = 0;
let cooldownUntilSeq = -1;
const spreadHistory: number[] = [];

function emaStep(prev: number, price: number, n: number): number {
  const k = 2 / (n + 1);
  return price * k + prev * (1 - k);
}

function spreadBps(): number {
  if (emaSlow <= 0) return 0;
  return ((emaFast - emaSlow) / emaSlow) * 10000;
}

await runBars({
  onBatch(state: BarsState, _batch: Batch): OrderInput[] {
    const bar = state.latest.get(SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c) / PRICE_DIV;
    barsSeen += 1;

    if (barsSeen === 1) {
      emaFast = close;
      emaSlow = close;
    } else {
      emaFast = emaStep(emaFast, close, FAST_N);
      emaSlow = emaStep(emaSlow, close, SLOW_N);
    }

    const spread = spreadBps();
    spreadHistory.push(spread);
    const held = state.positions.get(SYMBOL);
    const qty = held === undefined ? 0n : held.qty;

    if (qty > 0n) {
      // Holding: maintain the trailing peak and check the exits.
      if (close > peakSinceEntry) peakSinceEntry = close;
      const trailHit = close <= peakSinceEntry * (1 - TRAIL_BPS / 10000);
      const stopHit = entryPrice > 0 && close <= entryPrice * (1 - STOP_BPS / 10000);
      const trendGone = spread < EXIT_SPREAD_BPS;
      if (trailHit || stopHit || trendGone) {
        cooldownUntilSeq = state.seq + COOLDOWN_BARS;
        entryPrice = 0;
        peakSinceEntry = 0;
        return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Flat: check the entry.
    if (barsSeen < MIN_BARS_BEFORE_TRADE) return [];
    if (state.seq <= cooldownUntilSeq) return [];
    if (state.warmingUp) return [];
    const spread20Ago = spreadHistory.length > TREND_LOOKBACK
      ? spreadHistory[spreadHistory.length - 1 - TREND_LOOKBACK]
      : -Infinity;
    const strengthening = spread > spread20Ago;
    if (spread > ENTER_SPREAD_BPS && close > emaFast && strengthening) {
      const cash = state.cash;
      if (cash <= 0n) return [];
      const room = state.weightRoom(SYMBOL);
      let notional = (cash * 9900n) / 10000n;
      if (room > 0n && notional > room) notional = room;
      if (notional <= 0n) return [];
      entryPrice = close;
      peakSinceEntry = close;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    return [];
  },
});
