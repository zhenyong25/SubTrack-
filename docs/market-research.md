Investments > Stocks > Research is a market review and risk/return screen. It is for education and screening, not advice. Prices are delayed, unofficial Yahoo Finance data.

**Market pulse.** You can pick the US (SPY), Singapore (^STI), Malaysia (^KLSE) or Hong Kong (^HSI). Trend is Uptrend, Correction or Downtrend, based on the price against its 200-day average and how far it is below its 1-year high. Volatility is called Stressed when 30-day volatility is over 1.3× the 1-year figure or over 30%, and Calm when it is under 0.8×. For the US, the panel also shows the VIX and ranks the 11 SPDR sector ETFs by 3-month return. It counts how many sectors are above their 200-day average, which shows how broad the market move is.

**Scanner.** It scans preset lists: asset classes, US sectors, US large caps, defensive, SGX, Bursa and HKEX. It can also scan your stock holdings plus any tickers you add. It uses 2 years of daily bars. Returns use Yahoo's dividend-adjusted close (`adjClose` on daily candles), so they are total returns. Price levels and the 200-day average use the traded price. For each ticker it shows:
- Volatility, Sharpe and Sortino ratios, worst drop and 1-day 95% VaR.
- Beta, correlation and Jensen's alpha against the stock's home index, or the S&P 500 if you choose. Against an index in another time zone, it uses weekly returns.
- Expected return from CAPM: the cash rate plus beta × the market premium. You can change both rates under Assumptions.
- The chance of a losing year, assuming lognormal returns.
- An opportunity score: the stock's percentile within the scan, averaged over Sharpe, alpha, 12-1 momentum and drawdown.

Risk levels: Low means volatility under 18%, a worst drop of less than 25% and beta under 1.1. High means volatility over 35%, a drop beyond 45% or beta over 1.6. Everything else is Medium.

**Deep dive.** Click a row or a dot on the chart. It shows three views of expected return: the CAPM figure, the past 2 years compounded, and the analysts' average target upside plus the dividend yield.

**Leverage.** It takes your own money, the margin interest rate and the maintenance margin. A margin call comes after a fall of `(1/L − m)/(1 − m)`. The chance of reaching that price within a year uses the reflection-principle barrier formula for geometric Brownian motion. Expected growth is the expected return minus half the variance. The "past" columns replay buying on margin and holding for one year, starting from every trading week in the data. The suggested ceiling is the highest leverage that meets all three tests:
- under a 5% modelled chance of a margin call;
- under a 5% historical rate of margin calls;
- no more than half the Kelly leverage, (μ − r)/σ².

If borrowing costs more than the expected return, the suggestion is 1× (no borrowing).

**Option income.** The `/api/stock-options` route (`server/stockOptions.ts`) proxies Yahoo's v7 options chain. It uses the same cookie and crumb session as `/api/stock-insights`. It picks the expiry closest to 35 days by default, and you can choose another. Each idea uses these figures:
- Premium is the bid-ask midpoint, or the last trade if there's no quote.
- Yield is the premium divided by the strike for puts, or by the share price for calls. "A year" scales it by 365/days.
- The chance of assignment and the chance of profit use Black-Scholes with the contract's implied volatility. Rows with |delta| from 0.15 to 0.30 are highlighted as the income zone.

Mostly US-listed stocks and ETFs have options. For SGX, Bursa and HKEX tickers, the route says no options are listed.

Run `npm run test:research` for the maths: beta and alpha, adjusted closes, drawdown and VaR, margin-call drop, the barrier formula against the reflection principle, the leverage backtest, Black-Scholes put-call parity, income-idea yields, and picking the benchmark and expiry.
