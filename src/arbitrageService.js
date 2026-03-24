const { getFundingHistory, getPerpetualPremium, getSpotPrice } = require("./binanceClient");
const { remember } = require("./cache");

const DEFAULT_ASSETS = ["BTC", "ETH"];
const SNAPSHOT_TTL_MS = 15 * 1000;

class InputError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "InputError";
    this.statusCode = statusCode;
  }
}

function round(value, decimals = 4) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }

  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function parseAssetsParam(rawAssets) {
  if (!rawAssets) {
    return [...DEFAULT_ASSETS];
  }

  const assets = [...new Set(
    rawAssets
      .split(",")
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean),
  )];

  if (assets.length === 0) {
    throw new InputError("assets query parameter is empty");
  }

  for (const asset of assets) {
    if (!/^[A-Z]{2,10}$/.test(asset)) {
      throw new InputError(`Invalid asset symbol: ${asset}`);
    }
  }

  return assets;
}

function deriveFundingIntervalHours(fundingHistory) {
  if (!Array.isArray(fundingHistory) || fundingHistory.length < 2) {
    return 8;
  }

  const sorted = [...fundingHistory].sort((left, right) => left.fundingTime - right.fundingTime);
  const diffMs = sorted[sorted.length - 1].fundingTime - sorted[sorted.length - 2].fundingTime;
  const diffHours = diffMs / (60 * 60 * 1000);

  return Number.isFinite(diffHours) && diffHours > 0 ? diffHours : 8;
}

function averageFundingRate(fundingHistory) {
  if (!Array.isArray(fundingHistory) || fundingHistory.length === 0) {
    return 0;
  }

  const total = fundingHistory.reduce((sum, item) => sum + item.fundingRate, 0);
  return total / fundingHistory.length;
}

function buildFundingSignal(perpetualData, fundingIntervalHours) {
  const fundingEventsPerDay = 24 / fundingIntervalHours;
  const annualizedFundingRatePct = perpetualData.lastFundingRate * fundingEventsPerDay * 365 * 100;

  if (perpetualData.lastFundingRate > 0) {
    return {
      carryDirection: "long_spot_short_perp",
      carryStyle: "receive_funding",
      carryNote: "Positive funding usually means perpetual longs pay shorts.",
      annualizedFundingCarryPct: round(annualizedFundingRatePct, 4),
    };
  }

  if (perpetualData.lastFundingRate < 0) {
    return {
      carryDirection: "short_spot_long_perp",
      carryStyle: "receive_funding",
      carryNote: "Negative funding usually means perpetual shorts pay longs.",
      annualizedFundingCarryPct: round(Math.abs(annualizedFundingRatePct), 4),
    };
  }

  return {
    carryDirection: "neutral",
    carryStyle: "flat",
    carryNote: "Funding is near zero.",
    annualizedFundingCarryPct: 0,
  };
}

function buildPerpetualOpportunity({ asset, pair, spotPrice, perpetualData, fundingHistory }) {
  const fundingIntervalHours = deriveFundingIntervalHours(fundingHistory);
  const recentAverageFundingRate = averageFundingRate(fundingHistory);
  const currentFundingSignal = buildFundingSignal(perpetualData, fundingIntervalHours);
  const fundingEventsPerDay = 24 / fundingIntervalHours;
  const perpBasisUsd = perpetualData.markPrice - spotPrice;
  const perpBasisPct = (perpBasisUsd / spotPrice) * 100;
  const currentAnnualizedFundingRatePct =
    perpetualData.lastFundingRate * fundingEventsPerDay * 365 * 100;
  const recentAnnualizedFundingRatePct =
    recentAverageFundingRate * fundingEventsPerDay * 365 * 100;

  let premiumState = "flat";
  let basisNote = "Perpetual and spot are trading near parity.";

  if (perpBasisUsd > 0) {
    premiumState = "perp_premium";
    basisNote = "Perpetual is trading above spot.";
  } else if (perpBasisUsd < 0) {
    premiumState = "perp_discount";
    basisNote = "Perpetual is trading below spot.";
  }

  return {
    asset,
    pair,
    strategy: "spot_perpetual_funding_carry",
    spotPrice: round(spotPrice, 4),
    perpMarkPrice: round(perpetualData.markPrice, 4),
    perpIndexPrice: round(perpetualData.indexPrice, 4),
    perpBasisUsd: round(perpBasisUsd, 4),
    perpBasisPct: round(perpBasisPct, 4),
    premiumState,
    lastFundingRate: round(perpetualData.lastFundingRate, 8),
    lastFundingRatePct: round(perpetualData.lastFundingRate * 100, 4),
    recentAverageFundingRate: round(recentAverageFundingRate, 8),
    recentAverageFundingRatePct: round(recentAverageFundingRate * 100, 4),
    fundingIntervalHours: round(fundingIntervalHours, 2),
    annualizedFundingRatePctCurrent: round(currentAnnualizedFundingRatePct, 4),
    annualizedFundingRatePctRecent: round(recentAnnualizedFundingRatePct, 4),
    annualizedFundingCarryPct: round(Math.abs(currentAnnualizedFundingRatePct), 4),
    expectedFundingUsdNextWindowPer1000Notional: round(
      Math.abs(perpetualData.lastFundingRate) * 1000,
      4,
    ),
    expectedFundingUsdPerDayPer1000Notional: round(
      Math.abs(perpetualData.lastFundingRate) * fundingEventsPerDay * 1000,
      4,
    ),
    nextFundingTime: new Date(perpetualData.nextFundingTime).toISOString(),
    suggestedTrade: currentFundingSignal.carryDirection,
    carryStyle: currentFundingSignal.carryStyle,
    carryNote: currentFundingSignal.carryNote,
    basisNote,
    recentFundingSamples: fundingHistory.length,
  };
}

async function getAssetSnapshot(asset) {
  return remember(`snapshot:${asset}`, SNAPSHOT_TTL_MS, async () => {
    const pair = `${asset}USDT`;
    const [spot, perpetualData, fundingHistory] = await Promise.all([
      getSpotPrice(pair),
      getPerpetualPremium(pair),
      getFundingHistory(pair, 6),
    ]);

    const nowMs = Date.now();
    const fundingIntervalHours = deriveFundingIntervalHours(fundingHistory);
    const recentAverageRate = averageFundingRate(fundingHistory);
    const opportunity = buildPerpetualOpportunity({
      asset,
      pair,
      spotPrice: spot.price,
      perpetualData,
      fundingHistory,
    });

    return {
      asset,
      pair,
      generatedAt: new Date(nowMs).toISOString(),
      spot: {
        symbol: spot.symbol,
        price: round(spot.price, 4),
      },
      perpetual: {
        symbol: perpetualData.symbol,
        markPrice: round(perpetualData.markPrice, 4),
        indexPrice: round(perpetualData.indexPrice, 4),
        estimatedSettlePrice: round(perpetualData.estimatedSettlePrice, 4),
        lastFundingRate: round(perpetualData.lastFundingRate, 8),
        lastFundingRatePct: round(perpetualData.lastFundingRate * 100, 4),
        recentAverageFundingRate: round(recentAverageRate, 8),
        recentAverageFundingRatePct: round(recentAverageRate * 100, 4),
        fundingIntervalHours: round(fundingIntervalHours, 2),
        nextFundingTime: new Date(perpetualData.nextFundingTime).toISOString(),
        annualizedFundingRatePct: round(
          perpetualData.lastFundingRate * (24 / fundingIntervalHours) * 365 * 100,
          4,
        ),
        annualizedFundingRatePctRecent: round(
          recentAverageRate * (24 / fundingIntervalHours) * 365 * 100,
          4,
        ),
        carryDirection: opportunity.suggestedTrade,
        carryStyle: opportunity.carryStyle,
        annualizedFundingCarryPct: opportunity.annualizedFundingCarryPct,
        carryNote: opportunity.carryNote,
        perpBasisUsd: opportunity.perpBasisUsd,
        perpBasisPct: opportunity.perpBasisPct,
        premiumState: opportunity.premiumState,
        basisNote: opportunity.basisNote,
        recentFundingSamples: opportunity.recentFundingSamples,
      },
      opportunity,
    };
  });
}

async function getMarketSnapshots(assets) {
  return Promise.all(assets.map((asset) => getAssetSnapshot(asset)));
}

async function getArbitrageOpportunities(assets, options = {}) {
  const snapshots = await getMarketSnapshots(assets);
  const minAnnualizedPct = options.minAnnualizedPct;

  let opportunities = snapshots.map((snapshot) => ({
    asset: snapshot.asset,
    pair: snapshot.pair,
    generatedAt: snapshot.generatedAt,
    ...snapshot.opportunity,
  }));

  if (Number.isFinite(minAnnualizedPct)) {
    opportunities = opportunities.filter(
      (item) => item.annualizedFundingCarryPct >= minAnnualizedPct,
    );
  }

  opportunities.sort(
    (left, right) => right.annualizedFundingCarryPct - left.annualizedFundingCarryPct,
  );

  return {
    generatedAt: new Date().toISOString(),
    strategy: "spot_perpetual_funding_carry",
    count: opportunities.length,
    opportunities,
  };
}

module.exports = {
  InputError,
  averageFundingRate,
  buildFundingSignal,
  buildPerpetualOpportunity,
  deriveFundingIntervalHours,
  getArbitrageOpportunities,
  getMarketSnapshots,
  parseAssetsParam,
  round,
};
