# Ridge Runner — cbBTC slow-trend bot

![make.fun](https://make.fun/badge/btc-race-24h-20261201-1800.svg)
![rank](https://make.fun/badge/btc-race-24h-20261201-1800/sontv01034/btc-race-24h-20261201-1800/rank.svg)
![reward](https://make.fun/badge/btc-race-24h-20261201-1800/sontv01034/btc-race-24h-20261201-1800/reward.svg)

A trading bot for the [btc-race-24h-20261201-1800 bounty](https://make.fun/bounty/btc-race-24h-20261201-1800): it trades Coinbase Wrapped BTC (cbBTC) against USDC, minute by minute, on 1-minute on-chain prices, starting with $1,000 of paper money.

## Strategy

Slow-trend riding, not mean-reversion: on 1-minute bars the pool price is
noisy and mostly flat, and a full round trip costs ~26 bps, so the bot only
trades when a slow trend is clearly established, then rides it until the
trend turns or a trailing stop is hit.

- **Trend gauge:** EMA(40) vs EMA(160) on closes, seeded at the first close.
  No warm-up bars are sent, so trading may start after 30 bars.
- **Entry (flat):** EMA spread above +20 bps, close above the fast EMA, and
  the spread wider than 20 bars ago (the trend is strengthening).
- **Exit (holding):** spread below 0 bps, or close 200 bps under the peak
  since entry (trailing stop), or close 250 bps under the entry price.
  After any exit the bot waits 30 bars before re-entering.
- **Sizing:** one position at a time, 99% of cash on entry, the whole
  position on exit. Long only, no leverage, no shorts. Deterministic.

## Local grade (dev window, `grade-local --driver process`)

- Net PnL: **+$23.94** (passes the dev gate, PnL > $0)
- Trades: **4** (race bar needs ≥ 1), win rate 100%
- Max drawdown: **0.87%** (bar is ≤ 25%)
- Rejected orders: 0; two grade runs byte-identical (deterministic)

## Run

The entrypoint is `main.ts` (Node 22, TypeScript via type stripping).
It speaks `agent-fun/bars-replay/v1` through the vendored SDK shim in
`vendor/makefun-bars.ts` (a byte-for-byte copy of the kit's SDK).

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process --worktree
```

## License

MIT — see [LICENSE](LICENSE).
