# Clean Pump Paper Trading

[![make.fun contest](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![contest rank](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/gagbe88/clean-pump-paper-dec24/rank.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![contest reward](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/gagbe88/clean-pump-paper-dec24/reward.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)

This is an entry for the make.fun Clean Pump.fun 6H Paper Trading Benchmark, slug u-luna-dev-clean-pump-fun-6h-paper-trading-02211280. The bot buys a launch only when many different wallets bought in its first slot. A launch with ten or more unique buyers gets a full conviction size, and a launch with eight or more buyers plus fifteen SOL of real reserves also gets that size. A thinner launch with seven buyers and five SOL of real reserves gets a minimum size only until twenty coins have been traded. Every position has a hard stop, a take profit and a wide trailing exit, and the bot exits all positions before the window ends. Paper money only, no network access and no keys.

## Layout

The grader runs `node /bot/main.ts` with the repository mounted at `/bot`. The vendor shim in `vendor/makefun-bot.ts` is an unchanged copy of the kit SDK shim and owns the wire protocol. All strategy code is in `main.ts`.

## Run

```
node main.ts
```

It reads one JSON line at a time from stdin and writes one reply line per batch. It needs Node 22.18 or later and no packages.

## Tested results

The kit local grader on the dev window gave a positive net PnL with a full round trip count. The four copy stress run showed a positive median but a wide spread, so the filler tier stays small and the stops stay tight. The exact figures are in the final report.
