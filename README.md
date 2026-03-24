# Crypto Basis API

This API is now focused on spot versus perpetual arbitrage, not dated futures.

It provides:

- BTC and ETH spot prices
- perpetual mark price and index price
- current funding rate and recent average funding rate
- spot versus perpetual basis
- annualized funding carry estimates
- a ranked list of spot-perpetual carry opportunities

The runtime is intentionally dependency-light so it can run safely inside a synced folder.

## Start

```bash
npm start
```

## Dev

```bash
npm run dev
```

## Test

```bash
npm test
```

## Endpoints

### `GET /health`

Basic health check.

### `GET /api/v1/markets/snapshot?assets=BTC,ETH`

Returns a full snapshot for each asset:

- spot price
- perpetual mark and index price
- current funding rate
- recent average funding rate
- funding interval estimate
- perp basis versus spot
- recommended carry direction

### `GET /api/v1/arbitrage/opportunities?assets=BTC,ETH&minAnnualizedPct=5`

Returns one spot-perpetual carry opportunity per asset, sorted by annualized funding carry.

### `GET /api/v1/perpetual/opportunities?assets=BTC,ETH&minAnnualizedPct=5`

Alias for the same perpetual carry view.

## Main formulas

- `perpBasisUsd = perpMarkPrice - spotPrice`
- `perpBasisPct = (perpMarkPrice - spotPrice) / spotPrice * 100`
- `annualizedFundingRatePctCurrent = lastFundingRate * fundingEventsPerDay * 365 * 100`
- `annualizedFundingRatePctRecent = averageFundingRate * fundingEventsPerDay * 365 * 100`

Notes:

- annualized funding is an estimate based on current or recent funding, not guaranteed return
- positive funding usually favors `long_spot_short_perp`
- negative funding usually favors `short_spot_long_perp`
- current data source is Binance USDT pairs
