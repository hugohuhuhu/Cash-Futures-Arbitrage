const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildFundingSignal,
  buildQuarterlyOpportunity,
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

test("buildFundingSignal recommends short perp when funding is positive", () => {
  const signal = buildFundingSignal({ lastFundingRate: 0.0001 }, 8);

  assert.equal(signal.carryDirection, "long_spot_short_perp");
  assert.equal(signal.carryStyle, "receive_funding");
});

test("buildQuarterlyOpportunity computes contango carry", () => {
  const opportunity = buildQuarterlyOpportunity({
    asset: "BTC",
    spotPrice: 70_000,
    perpetualMarkPrice: 70_050,
    futuresPrice: 71_000,
    nowMs: Date.UTC(2026, 2, 24),
    contract: {
      pair: "BTCUSDT",
      symbol: "BTCUSDT_260327",
      contractType: "CURRENT_QUARTER",
      deliveryDate: Date.UTC(2026, 2, 27),
    },
  });

  assert.equal(opportunity.marketStructure, "contango");
  assert.equal(opportunity.suggestedTrade, "long_spot_short_future");
  assert.equal(opportunity.basisUsd, 1000);
});
