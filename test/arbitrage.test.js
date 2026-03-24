const test = require("node:test");
const assert = require("node:assert/strict");
const {
  averageFundingRate,
  buildFundingSignal,
  buildPerpetualOpportunity,
  deriveFundingIntervalHours,
  parseAssetsParam,
} = require("../src/arbitrageService");

test("parseAssetsParam returns defaults when empty", () => {
  assert.deepEqual(parseAssetsParam(), ["BTC", "ETH"]);
});

test("parseAssetsParam normalizes symbols and removes duplicates", () => {
  assert.deepEqual(parseAssetsParam("btc, eth,btc"), ["BTC", "ETH"]);
});

test("deriveFundingIntervalHours falls back to 8 when not enough data", () => {
  assert.equal(deriveFundingIntervalHours([]), 8);
});

test("deriveFundingIntervalHours derives interval from history", () => {
  const fundingHistory = [
    { fundingTime: 1000 },
    { fundingTime: 28_801_000 },
  ];

  assert.equal(deriveFundingIntervalHours(fundingHistory), 8);
});

test("averageFundingRate returns the mean funding rate", () => {
  const fundingHistory = [
    { fundingRate: 0.0001 },
    { fundingRate: 0.0002 },
    { fundingRate: 0.0003 },
  ];

  assert.equal(averageFundingRate(fundingHistory), 0.0002);
});

test("buildFundingSignal recommends short perp when funding is positive", () => {
  const signal = buildFundingSignal({ lastFundingRate: 0.0001 }, 8);

  assert.equal(signal.carryDirection, "long_spot_short_perp");
  assert.equal(signal.carryStyle, "receive_funding");
});

test("buildPerpetualOpportunity computes perp carry", () => {
  const opportunity = buildPerpetualOpportunity({
    asset: "BTC",
    pair: "BTCUSDT",
    spotPrice: 70_000,
    perpetualData: {
      markPrice: 70_050,
      indexPrice: 70_010,
      lastFundingRate: 0.0001,
      nextFundingTime: Date.UTC(2026, 2, 24, 8),
    },
    fundingHistory: [
      { fundingRate: 0.0001, fundingTime: Date.UTC(2026, 2, 24, 0) },
      { fundingRate: 0.0002, fundingTime: Date.UTC(2026, 2, 24, 8) },
      { fundingRate: 0.0001, fundingTime: Date.UTC(2026, 2, 24, 16) },
    ],
  });

  assert.equal(opportunity.premiumState, "perp_premium");
  assert.equal(opportunity.suggestedTrade, "long_spot_short_perp");
  assert.equal(opportunity.perpBasisUsd, 50);
  assert.equal(opportunity.strategy, "spot_perpetual_funding_carry");
});
