import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import App from './App'
import './styles.css'
import { startIndexer } from './lib/chainIndexer'

// Boot the chain indexer once at app start. It's idempotent + non-blocking.
startIndexer({
  onProgress: ({ from, to, head }) => {
    if (head - to < 100) return // suppress noise once we're at head
    console.log(`[indexer] synced ${from} → ${to} of ${head} (${head - to} behind)`)
  },
})

// Chart.js setup (registered globally so child components don't have to)
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  TimeScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js'
import 'chartjs-adapter-luxon'
import { CandlestickController, CandlestickElement, OhlcController, OhlcElement } from 'chartjs-chart-financial'
import zoomPlugin from 'chartjs-plugin-zoom'

ChartJS.register(
  CategoryScale,
  LinearScale,
  TimeScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
  CandlestickController,
  CandlestickElement,
  OhlcController,
  OhlcElement,
  zoomPlugin
)

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

// --- Lightweight localStorage persistence ----------------------------------
// Restores last data on boot so reloads / tab-switches feel instant. Stale
// data is replaced as soon as a fresh query lands (placeholderData:
// keepPreviousData on every query handles that gracefully).
const CACHE_KEY = 'offshore_query_cache_v1'
const CACHE_TTL_MS = 30 * 60 * 1000 // 30 min

try {
  const raw = localStorage.getItem(CACHE_KEY)
  if (raw) {
    const parsed = JSON.parse(raw)
    if (parsed && parsed.t && Date.now() - parsed.t < CACHE_TTL_MS && Array.isArray(parsed.q)) {
      for (const [key, data] of parsed.q) {
        try { queryClient.setQueryData(key, data) } catch {}
      }
    }
  }
} catch {}

// Debounced save on any cache change. Skips queries with no data and entries
// containing BigInts (which JSON cannot serialize).
let saveTimer
function persistCache() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      const queries = queryClient.getQueryCache().getAll()
        .filter(q => q.state.status === 'success' && q.state.data !== undefined)
        .map(q => [q.queryKey, q.state.data])
      const payload = JSON.stringify({ t: Date.now(), q: queries })
      // Cap at ~4 MB to stay well within localStorage limits.
      if (payload.length < 4_000_000) {
        localStorage.setItem(CACHE_KEY, payload)
      }
    } catch {
      // BigInt or quota error — silently skip this save.
    }
  }, 1000)
}
queryClient.getQueryCache().subscribe(persistCache)

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  </React.StrictMode>
)
