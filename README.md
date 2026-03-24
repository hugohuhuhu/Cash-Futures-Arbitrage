# Crypto Basis API

這是一個給手機 app 使用的後端 API，專門提供：

- `BTC`、`ETH` 現貨價格
- 永續合約價格與當前資金費率
- 季度合約價格、到期日
- 現貨 / 季度合約的 basis 與年化 basis
- 可直接拿來做 UI 排序的套利機會清單

這個版本刻意做成「零第三方 runtime 依賴」，因為目前專案路徑位於雲端同步資料夾，`npm install` 在此環境下容易出現檔案寫入錯誤。現在只要有 Node.js 就能直接跑。

## 啟動

```bash
npm start
```

開發模式：

```bash
npm run dev
```

測試：

```bash
npm test
```

預設 port 是 `3000`，也可以自行指定：

```bash
PORT=4000 npm start
```

## API

### `GET /health`

檢查服務是否正常。

### `GET /api/v1/markets/snapshot?assets=BTC,ETH`

回傳每個幣種的完整市場快照，包含：

- 現貨價
- 永續 `markPrice` / `indexPrice`
- `lastFundingRate`
- 依 funding 歷史推估的 funding interval
- funding 年化估算
- 當前季度 / 次季度合約
- 每一個季度合約的 basis、年化 basis、建議方向

範例：

```bash
curl "http://localhost:3000/api/v1/markets/snapshot?assets=BTC,ETH"
```

### `GET /api/v1/arbitrage/opportunities?assets=BTC,ETH&minAnnualizedPct=5`

把季度合約機會攤平成單一陣列，方便手機 app 直接做列表、排序、篩選。

範例：

```bash
curl "http://localhost:3000/api/v1/arbitrage/opportunities?assets=BTC,ETH&minAnnualizedPct=5"
```

## 回傳欄位重點

- `basisUsd`: `futuresPrice - spotPrice`
- `basisPct`: `(futuresPrice - spotPrice) / spotPrice * 100`
- `annualizedBasisPct`: `basisPct * (365 / daysToExpiry)`
- `annualizedFundingRatePct`: 以最新 funding rate 依照實際觀察到的 funding interval 進行年化估算

注意：

- `annualizedFundingRatePct` 只是用「最新一期 funding」外推，不代表未來保證報酬。
- `short_spot_long_future` 屬於 reverse carry，實務上通常需要現貨借幣或保證金能力。
- 目前資料源使用 `USDT` 計價市場。

## 手機 app 建議畫面

你可以先做三頁：

1. Dashboard
   顯示 `BTC`、`ETH` 現貨、永續價格、當前 funding。
2. Opportunities
   直接吃 `/api/v1/arbitrage/opportunities`，按照 `annualizedBasisPct` 排序。
3. Asset Detail
   點進去看 `CURRENT_QUARTER` 和 `NEXT_QUARTER` 的 basis 結構。

## 資料來源

目前串接的是 Binance 官方公開 REST API：

- Spot Symbol Price Ticker: <https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints>
- USD-M Futures Exchange Information: <https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Exchange-Information>
- USD-M Futures Mark Price / Funding: <https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Mark-Price>
- USD-M Futures Funding Rate History: <https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History>
- USD-M Futures Symbol Price Ticker V2: <https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Symbol-Price-Ticker-v2>

## 下一步可以加的功能

- WebSocket 推播，降低輪詢延遲
- 多交易所比價
- Funding 歷史均值 / 波動度
- 手續費、滑價、借幣成本後的淨套利
- 推播通知與價格警報
