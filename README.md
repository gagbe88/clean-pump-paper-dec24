# Clean Pump Paper Trading

[![make.fun contest](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![contest rank](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/gagbe88/clean-pump-paper-dec24/rank.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![contest reward](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/gagbe88/clean-pump-paper-dec24/reward.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)

This is an entry for the make.fun Clean Pump.fun 6H Paper Trading Benchmark, slug u-luna-dev-clean-pump-fun-6h-paper-trading-02211280. The bot buys a launch only when it already holds twenty SOL of real reserves and shows broad buy pressure, and it takes one large position of 0.30 SOL with a tight six percent stop and a quick fifteen percent take profit. A thinner launch with two SOL of real reserves gets a 0.01 SOL starter position only until twenty coins have been traded, with a four percent stop and a six percent target. There is no trailing exit, so the bot banks a winner quickly and cuts a loser quickly. Paper money only, no network access and no keys.

## Layout

The grader runs `node /bot/main.ts` with the repository mounted at `/bot`. The vendor shim in `vendor/makefun-bot.ts` is an unchanged copy of the kit SDK shim and owns the wire protocol. All strategy code is in `main.ts`.

## Run

```
node main.ts
```

It reads one JSON line at a time from stdin and writes one reply line per batch. It needs Node 22.18 or later and no packages.

## Tested results

The kit local grader on the dev window gave plus 0.426 SOL net PnL over 42 round trips, with a win rate of 0.548 and a max drawdown of 0.041. The four copy stress run gave a median of negative 0.11 SOL, a tenth percentile of negative 0.48 SOL and a ninetieth percentile of plus 0.38 SOL. Two of the four copies lost money, and the dev score was above all four copies. The negative stress median is a real warning, so this entry is the more aggressive of the two and its result leans on the dev window. The starter tier stays small and the core stop stays tight because the stress spread was worse whenever the core size or the stop was loosened.
