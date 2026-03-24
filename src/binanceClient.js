const { remember } = require("./cache");

const SPOT_BASE_URL = "https://api.binance.com";
const FUTURES_BASE_URL = "https://fapi.binance.com";
const EXCHANGE_INFO_TTL_MS = 6 * 60 * 60 * 1000;

class BinanceApiError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.name = "BinanceApiError";
    this.statusCode = statusCode ?? 502;
  }
}

async function fetchJson(baseUrl, path, params = {}) {
  const url = new URL(path, baseUrl);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url, {
    headers: {
      "user-agent": "crypto-basis-api/1.0",
    },
  });

  if (!response.ok) {
    throw new BinanceApiError(
      `Binance request failed: ${response.status} ${response.statusText}`,
      502,
    );
  }

  const data = await response.json();

  if (data && typeof data === "object" && "code" in data && Number(data.code) < 0) {
    throw new BinanceApiError(
      `Binance error ${data.code}: ${data.msg ?? "Unknown error"}`,
      502,
    );
  }

  return data;
}

function asNumber(value, fieldName) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new BinanceApiError(`Invalid numeric field from Binance: ${fieldName}`);
  }
  return parsed;
}

async function getSpotPrice(symbol) {
  const data = await fetchJson(SPOT_BASE_URL, "/api/v3/ticker/price", { symbol });
  return {
    symbol: data.symbol,
    price: asNumber(data.price, "spot price"),
  };
}

async function getFuturesPrice(symbol) {
  const data = await fetchJson(FUTURES_BASE_URL, "/fapi/v2/ticker/price", { symbol });
  return {
    symbol: data.symbol,
    price: asNumber(data.price, "futures price"),
    time: Number(data.time),
  };
}

async function getPerpetualPremium(symbol) {
  const data = await fetchJson(FUTURES_BASE_URL, "/fapi/v1/premiumIndex", { symbol });
  return {
    symbol: data.symbol,
    markPrice: asNumber(data.markPrice, "markPrice"),
    indexPrice: asNumber(data.indexPrice, "indexPrice"),
    estimatedSettlePrice: asNumber(data.estimatedSettlePrice, "estimatedSettlePrice"),
    lastFundingRate: asNumber(data.lastFundingRate, "lastFundingRate"),
    interestRate: asNumber(data.interestRate, "interestRate"),
    nextFundingTime: Number(data.nextFundingTime),
    time: Number(data.time),
  };
}

async function getFundingHistory(symbol, limit = 2) {
  const data = await fetchJson(FUTURES_BASE_URL, "/fapi/v1/fundingRate", {
    symbol,
    limit,
  });

  if (!Array.isArray(data)) {
    throw new BinanceApiError("Unexpected funding history payload");
  }

  return data.map((entry) => ({
    symbol: entry.symbol,
    fundingTime: Number(entry.fundingTime),
    fundingRate: asNumber(entry.fundingRate, "fundingRate"),
    markPrice: asNumber(entry.markPrice, "funding markPrice"),
  }));
}

async function getExchangeInfo() {
  return remember("binance:exchangeInfo", EXCHANGE_INFO_TTL_MS, async () => {
    const data = await fetchJson(FUTURES_BASE_URL, "/fapi/v1/exchangeInfo");
    if (!data || !Array.isArray(data.symbols)) {
      throw new BinanceApiError("Unexpected exchangeInfo payload");
    }
    return data;
  });
}

async function getQuarterlyContracts(pair) {
  const exchangeInfo = await getExchangeInfo();

  return exchangeInfo.symbols
    .filter(
      (symbolInfo) =>
        symbolInfo.pair === pair &&
        symbolInfo.status === "TRADING" &&
        (symbolInfo.contractType === "CURRENT_QUARTER" ||
          symbolInfo.contractType === "NEXT_QUARTER"),
    )
    .sort((left, right) => left.deliveryDate - right.deliveryDate)
    .map((symbolInfo) => ({
      symbol: symbolInfo.symbol,
      pair: symbolInfo.pair,
      contractType: symbolInfo.contractType,
      deliveryDate: Number(symbolInfo.deliveryDate),
      onboardDate: Number(symbolInfo.onboardDate),
      status: symbolInfo.status,
    }));
}

module.exports = {
  BinanceApiError,
  getFundingHistory,
  getFuturesPrice,
  getPerpetualPremium,
  getQuarterlyContracts,
  getSpotPrice,
};
