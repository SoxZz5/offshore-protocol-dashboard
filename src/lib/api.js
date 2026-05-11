import { BLOCKSCOUT } from './constants'

// Direct MegaETH RPC — much higher capacity than Blockscout's eth-rpc proxy
// (which rate-limits at ~5 req/s and triggers 429s under our polling load).
const MEGAETH_RPC = 'https://mainnet.megaeth.com/rpc'

let _rpcId = 1
export async function rpc(to, data) {
  const r = await fetch(MEGAETH_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: _rpcId++, method: 'eth_call', params: [{ to, data }, 'latest'] }),
  })
  if (!r.ok) throw new Error(`rpc HTTP ${r.status}`)
  const j = await r.json()
  if (j.error) throw new Error(j.error.message)
  return j.result
}

// Batch many eth_calls into a single JSON-RPC array request — drops a 16-call
// burst (e.g. useActiveTrades for one company) into 1 HTTP roundtrip.
export async function rpcBatch(calls) {
  if (!calls.length) return []
  const r = await fetch(MEGAETH_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(calls.map(({ to, data }) => ({
      jsonrpc: '2.0', id: _rpcId++, method: 'eth_call', params: [{ to, data }, 'latest'],
    }))),
  })
  if (!r.ok) throw new Error(`rpcBatch HTTP ${r.status}`)
  const j = await r.json()
  // Sort by id to align with input order
  if (Array.isArray(j)) {
    return j
      .sort((a, b) => a.id - b.id)
      .map(item => item.error ? null : item.result)
  }
  // Some RPCs return single response if 1 call
  return [j.result]
}

export async function fetchJson(path) {
  const r = await fetch(`${BLOCKSCOUT}${path}`)
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} on ${path}`)
  return r.json()
}

export async function fetchPaginated(path, maxPages = 6) {
  let items = []
  let next = ''
  for (let i = 0; i < maxPages; i++) {
    const url = path + (next ? (path.includes('?') ? '&' : '?') + next : '')
    const r = await fetch(`${BLOCKSCOUT}${url}`)
    if (!r.ok) throw new Error(`${r.status} on ${url}`)
    const j = await r.json()
    items.push(...(j.items || []))
    if (j.next_page_params) next = new URLSearchParams(j.next_page_params).toString()
    else break
  }
  return items
}

// pad address to 32 bytes for calldata
export function padAddr(addr) {
  return addr.slice(2).toLowerCase().padStart(64, '0')
}

// uint256 abi-encoded
export function padUint(n) {
  return BigInt(n).toString(16).padStart(64, '0')
}

// Uniswap V3 sqrtPriceX96 → price of token0 in token1 (assumes both 18-decimal)
export function sqrtX96ToPrice(sqrtX96Bn) {
  if (!sqrtX96Bn) return 0
  const num = sqrtX96Bn * sqrtX96Bn
  const den = 1n << 192n
  const scaled = (num * 10n ** 18n) / den
  return Number(scaled) / 1e18
}

// Decode the first 32 bytes of slot0() output as the uint160 sqrtPriceX96
export function parseSlot0(hex) {
  if (!hex || hex.length < 2 + 64) return 0n
  const word1 = BigInt('0x' + hex.slice(2, 2 + 64))
  return word1 & ((1n << 160n) - 1n)
}

// Parse Chainlink-style latestRoundData() return tuple
// (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)
export function parseLatestRoundData(hex) {
  if (!hex || hex.length < 2 + 64 * 5) return null
  const h = hex.slice(2)
  const roundId = parseInt(h.slice(0, 64), 16)
  const answer = parseInt(h.slice(64, 128), 16)
  const startedAtRaw = Number(BigInt('0x' + h.slice(128, 192)))
  const updatedAtRaw = Number(BigInt('0x' + h.slice(192, 256)))
  // RedStone Bolt uses microseconds; older Chainlink uses seconds. Detect by magnitude.
  const toMs = (x) => (x > 1e14 ? x / 1000 : x > 1e11 ? x : x * 1000)
  return {
    roundId,
    answer,
    startedAtMs: toMs(startedAtRaw),
    updatedAtMs: toMs(updatedAtRaw),
  }
}

// Parse Pool Swap event log:
// event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)
export function parseSwapLog(log) {
  if (!log.data) return null
  const d = log.data.slice(2)
  if (d.length < 64 * 5) return null
  let a0 = BigInt('0x' + d.slice(0, 64))
  if (a0 >= 1n << 255n) a0 -= 1n << 256n
  const sqrtX96 = BigInt('0x' + d.slice(128, 192))
  return {
    timestamp: log.timestamp,
    hash: log.transaction_hash,
    isSell: a0 > 0n, // pool received DIRTY = someone sold
    dirtyDelta: Math.abs(Number(a0)) / 1e18,
    // sqrtX96 omitted from output (BigInt doesn't survive JSON serialization
    // for cache persistence). The numeric `rate` is what the dashboard uses.
    rate: sqrtX96ToPrice(sqrtX96),
  }
}

// Aggregate parsed Swap events into OHLC candles for a given interval (in seconds).
// Returns array of {x, o, h, l, c, v} suitable for chartjs-chart-financial.
export function aggregateOHLC(swaps, intervalSec) {
  if (!swaps || swaps.length === 0) return []
  const intervalMs = intervalSec * 1000
  const sorted = swaps.slice().sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
  const buckets = new Map()
  for (const s of sorted) {
    const t = new Date(s.timestamp).getTime()
    const bucketKey = Math.floor(t / intervalMs) * intervalMs
    let b = buckets.get(bucketKey)
    if (!b) {
      b = { x: bucketKey, o: s.rate, h: s.rate, l: s.rate, c: s.rate, v: 0 }
      buckets.set(bucketKey, b)
    }
    if (s.rate > b.h) b.h = s.rate
    if (s.rate < b.l) b.l = s.rate
    b.c = s.rate
    b.v += s.dirtyDelta
  }
  return Array.from(buckets.values()).sort((a, b) => a.x - b.x)
}

// Parse TradeStarted event data (after indexed topics)
export function parseTradeStartedLog(log) {
  if (!log.data) return null
  const d = log.data.slice(2)
  if (d.length < 64 * 5) return null
  return {
    timestamp: log.timestamp,
    hash: log.transaction_hash,
    entryPrice: Number(BigInt('0x' + d.slice(0, 64))) / 1e18,
    liquidationPrice: Number(BigInt('0x' + d.slice(64, 128))) / 1e18,
    endTime: parseInt(d.slice(128, 192), 16),
    mode: parseInt(d.slice(192, 256), 16),
    influenceLocked: Number(BigInt('0x' + d.slice(256, 320))) / 1e18,
  }
}
