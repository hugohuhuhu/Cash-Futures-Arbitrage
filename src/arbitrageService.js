const {
  getFundingHistory,
  getFuturesPrice,
  getPerpetualPremium,
  getQuarterlyContracts,
  getSpotPrice,
} = require("./binanceClient");
const { remember } = require("./cache");

const DEFAULT_ASSETS = ["BTC", "ETH"];
const SNAPSHOT_TTL_MS = 15 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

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

function buildQuarterlyOpportunity({ asset, spotPrice, perpetualMarkPrice, contract, futuresPrice, nowMs }) {
  const basisUsd = futuresPrice - spotPrice;
  const basisPct = (basisUsd / spotPrice) * 100;
  const daysToExpiry = (contract.deliveryDate - nowMs) / MS_PER_DAY;
  const annualizedBasisPct = daysToExpiry > 0 ? basisPct * (365 / daysToExpiry) : null;

  let suggestedTrade = "wait";
  let marketStructure = "flat";
  let tradeSummary = "Spot and futures are roughly aligned.";

  if (basisUsd > 0) {
    suggestedTrade = "long_spot_short_future";
    marketStructure = "contango";
    tradeSummary = "Quarterly futures trade above spot; classic cash-and-carry setup.";
  } else if (basisUsd < 0) {
    suggestedTrade = "short_spot_long_future";
    marketStructure = "backwardation";
    tradeSummary = "Quarterly futures trade below spot; reverse carry setup.";
  }

  return {
    asset,
    pair: contract.pair,
    symbol: contract.symbol,
    contractType: contract.contractType,
    deliveryDate: new Date(contract.deliveryDate).toISOString(),
    deliveryDateMs: contract.deliveryDate,
    daysToExpiry: round(daysToExpiry, 2),
    price: round(futuresPrice, 4),
    basisUsd: round(basisUsd, 4),
    basisPct: round(basisPct, 4),
    annualizedBasisPct: round(annualizedBasisPct, 4),
    spreadVsPerpUsd: round(futuresPrice - perpetualMarkPrice, 4),
    spreadVsPerpPct: round(((futuresPrice - perpetualMarkPrice) / perpetualMarkPrice) * 100, 4),
    marketStructure,
    suggestedTrade,
    tradeSummary,
  };
}

async function getAssetSnapshot(asset) {
  return remember(`snapshot:${asset}`, SNAPSHOT_TTL_MS, async () => {
    const pair = `${asset}USDT`;
    const [spot, perpetualData, fundingHistory, quarterlyContracts] = await Promise.all([
      getSpotPrice(pair),
      getPerpetualPremium(pair),
      getFundingHistory(pair, 2),
      getQuarterlyContracts(pair),
    ]);

    const fundingIntervalHours = deriveFundingIntervalHours(fundingHistory);
    const fundingSignal = buildFundingSignal(perpetualData, fundingIntervalHours);
    const nowMs = Date.now();

    const quarterlyPrices = await Promise.all(
      quarterlyContracts.map((contract) => getFuturesPrice(contract.symbol)),
    );

    const quarterly = quarterlyContracts.map((contract, index) =>
      buildQuarterlyOpportunity({
        asset,
        spotPrice: spot.price,
        perpetualMarkPrice: perpetualData.markPrice,
        contract,
        futuresPrice: quarterlyPrices[index].price,
        nowMs,
      }),
    );

    const bestQuarterlyCarry =
      [...quarterly]
        .filter((item) => item.annualizedBasisPct !== null)
        .sort((left, right) => (right.annualizedBasisPct ?? -Infinity) - (left.annualizedBasisPct ?? -Infinity))[0] ??
      null;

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
        fundingIntervalHours: round(fundingIntervalHours, 2),
        nextFundingTime: new Date(perpetualData.nextFundingTime).toISOString(),
        annualizedFundingRatePct: round(
          perpetualData.lastFundingRate * (24 / fundingIntervalHours) * 365 * 100,
          4,
        ),
        carryDirection: fundingSignal.carryDirection,
        carryStyle: fundingSignal.carryStyle,
        annualizedFundingCarryPct: fundingSignal.annualizedFundingCarryPct,
        carryNote: fundingSignal.carryNote,
      },
      quarterly,
      bestQuarterlyCarry,
    };
  });
}

async function getMarketSnapshots(assets) {
  return Promise.all(assets.map((asset) => getAssetSnapshot(asset)));
}

async function getArbitrageOpportunities(assets, options = {}) {
  const snapshots = await getMarketSnapshots(assets);
  const minAnnualizedPct = options.minAnnualizedPct;

  let opportunities = snapshots.flatMap((snapshot) =>
    snapshot.quarterly.map((quarterlyItem) => ({
      asset: snapshot.asset,
      spotPrice: snapshot.spot.price,
      perpMarkPrice: snapshot.perpetual.markPrice,
      perpFundingRatePct: snapshot.perpetual.lastFundingRatePct,
      perpAnnualizedFundingRatePct: snapshot.perpetual.annualizedFundingRatePct,
      perpCarryDirection: snapshot.perpetual.carryDirection,
      ...quarterlyItem,
    })),
  );

  if (Number.isFinite(minAnnualizedPct)) {
    opportunities = opportunities.filter(
      (item) => item.annualizedBasisPct !== null && item.annualizedBasisPct >= minAnnualizedPct,
    );
  }

  opportunities.sort(
    (left, right) => (right.annualizedBasisPct ?? -Infinity) - (left.annualizedBasisPct ?? -Infinity),
  );

  return {
    generatedAt: new Date().toISOString(),
    count: opportunities.length,
    opportunities,
  };
}

module.exports = {
  InputError,
  buildFundingSignal,
  buildQuarterlyOpportunity,
  deriveFundingIntervalHours,
  getArbitrageOpportunities,
  getMarketSnapshots,
  parseAssetsParam,
  round,
};
