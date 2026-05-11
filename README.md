# Offshore Protocol Dashboard

Live dashboard for [Offshore Protocol](https://offshoreprotocol.fun) on **MegaETH**.
Pulls balances, transfers, missions, pool state and PnL straight from
Blockscout's public API — no backend, no wallet connection, no API keys.

Built with **React 18 + Vite + TanStack Query**, with a Dexie (IndexedDB) cache
for an indexed view of your historical missions and transfers.

## Prerequisites

- Node.js 18+ and npm
- A wallet address to track (you don't need the private key — this is a read-only dashboard)

## Setup

```bash
git clone https://github.com/SoxZz5/offshore-protocol-dashboard.git
cd offshore-protocol-dashboard
npm install
cp .env.example .env
# edit .env and set VITE_WALLET_ADDRESS to the wallet you want to track
npm run dev
# open http://localhost:4326
```

For a production build:
```bash
npm run build
npm run preview
```

## Environment variables

The dashboard is single-user: you tell it which wallet to track via an env var.

| Variable | Required | Description |
|---|---|---|
| `VITE_WALLET_ADDRESS` | yes | The wallet address (`0x...`, 40 hex chars) the dashboard will fetch balances, transfers, missions and PnL for. |

`.env` is gitignored — only `.env.example` is checked in. Vite inlines `VITE_*`
variables at build time, so changing the wallet requires restarting `npm run dev`
(or rebuilding).

## Polling intervals

Each data source polls at its own cadence so we don't hammer the API for things that don't change:

| Hook | Interval | Why |
|---|---|---|
| `useOracle` | 2s | RedStone Bolt updates sub-second; we want fresh ETH price + push age |
| `usePool` | 3s | Pool spot rate from `slot0().sqrtPriceX96` moves with every swap |
| `useTaxes` | 30s | TradeRouter buy/sell tax rates rarely change |
| `useUser` | 10s | Wallet balances + level/XP |
| `useCompanies` | 60s | Per-company logs aggregation is heavier; companies don't move that fast |
| `useTransfers` | 30s | Token transfer history; appends new items |
| `usePoolHistory` | 30s | Pool Swap events for the rate-over-time chart |

You can change intervals in `src/hooks/queries.js`.

## File map

```
src/
  main.jsx            # entry — wraps in QueryClientProvider
  App.jsx             # top-level layout
  lib/
    constants.js      # addresses, selectors, location/reward tables
    api.js            # rpc + paginated fetch helpers, sqrtX96 → price
    format.js         # number formatters
  hooks/
    queries.js        # all the useQuery hooks, one per data source
  components/
    Header.jsx
    KPIs.jsx
    Pool.jsx          # pool card + buy/sell signal logic
    Oracle.jsx
    Companies.jsx
    Charts.jsx        # all five charts
  styles.css
```

## Wallet

The tracked wallet is read from `VITE_WALLET_ADDRESS` in your `.env` file
(see "Environment variables" above). It's exposed throughout the app as the
`ME` constant exported from `src/lib/constants.js`.
