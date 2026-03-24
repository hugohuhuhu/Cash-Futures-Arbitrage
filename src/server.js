const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const {
  InputError,
  getArbitrageOpportunities,
  getMarketSnapshots,
  parseAssetsParam,
} = require("./arbitrageService");
const { BinanceApiError } = require("./binanceClient");

const PREVIEW_FILE_PATH = path.join(__dirname, "..", "public", "preview.html");

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload, null, 2));
}

function sendHtml(response, statusCode, html) {
  response.writeHead(statusCode, {
    "content-type": "text/html; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store",
  });
  response.end(html);
}

function parseOptionalNumber(value) {
  if (value === null || value === undefined || value === "") {
    return undefined;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new InputError(`Invalid number: ${value}`);
  }

  return parsed;
}

function createServer() {
  return http.createServer(async (request, response) => {
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,OPTIONS",
        "access-control-allow-headers": "content-type",
      });
      response.end();
      return;
    }

    const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

    try {
      if (request.method === "GET" && requestUrl.pathname === "/") {
        sendJson(response, 200, {
          name: "crypto-basis-api",
          version: "1.0.0",
          endpoints: [
            "GET /preview",
            "GET /health",
            "GET /api/v1/markets/snapshot?assets=BTC,ETH",
            "GET /api/v1/arbitrage/opportunities?assets=BTC,ETH&minAnnualizedPct=5",
            "GET /api/v1/perpetual/opportunities?assets=BTC,ETH&minAnnualizedPct=5",
          ],
        });
        return;
      }

      if (request.method === "GET" && (requestUrl.pathname === "/preview" || requestUrl.pathname === "/preview/")) {
        const html = await fs.readFile(PREVIEW_FILE_PATH, "utf8");
        sendHtml(response, 200, html);
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/health") {
        sendJson(response, 200, {
          ok: true,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (request.method === "GET" && requestUrl.pathname === "/api/v1/markets/snapshot") {
        const assets = parseAssetsParam(requestUrl.searchParams.get("assets"));
        const snapshots = await getMarketSnapshots(assets);

        sendJson(response, 200, {
          generatedAt: new Date().toISOString(),
          assets: snapshots,
        });
        return;
      }

      if (
        request.method === "GET" &&
        (requestUrl.pathname === "/api/v1/arbitrage/opportunities" ||
          requestUrl.pathname === "/api/v1/perpetual/opportunities")
      ) {
        const assets = parseAssetsParam(requestUrl.searchParams.get("assets"));
        const minAnnualizedPct = parseOptionalNumber(requestUrl.searchParams.get("minAnnualizedPct"));
        const result = await getArbitrageOpportunities(assets, { minAnnualizedPct });

        sendJson(response, 200, result);
        return;
      }

      sendJson(response, 404, {
        error: "Not found",
      });
    } catch (error) {
      const statusCode =
        error instanceof InputError || error instanceof BinanceApiError
          ? error.statusCode || 400
          : 500;

      sendJson(response, statusCode, {
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  });
}

module.exports = {
  createServer,
};
