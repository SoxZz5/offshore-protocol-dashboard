// Tiny incremental indexer.
//
// Each "index" tracks {lastBlock, items[]} for a logical dataset (e.g. company logs,
// pool swaps, user transfers). On each poll we only fetch logs/transfers NEWER than
// `lastBlock` and merge them into the cumulative `items` array, then persist to
// localStorage. After the first cold sync, subsequent polls cost ~1 request that
// returns 0–N new entries instead of paginating all history again.

import { BLOCKSCOUT } from './constants'

const KEY_PREFIX = 'offshore_idx_v1_'
// Per-index cap so a runaway dataset doesn't blow up localStorage. 5_000 entries
// of typical events ≈ 2.5 MB, well under the 4 MB ceiling enforced in main.jsx.
const MAX_ITEMS = 5000
// How long an index can sit untouched before we discard it (force a full re-sync).
const TTL_MS = 7 * 24 * 60 * 60 * 1000

export function loadIdx(name) {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + name)
    if (!raw) return blankIdx()
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return blankIdx()
    if (parsed.savedAt && Date.now() - parsed.savedAt > TTL_MS) return blankIdx()
    return {
      lastBlock: parsed.lastBlock || 0,
      items: Array.isArray(parsed.items) ? parsed.items : [],
    }
  } catch { return blankIdx() }
}

export function saveIdx(name, data) {
  try {
    const trimmed = {
      ...data,
      items: data.items.length > MAX_ITEMS ? data.items.slice(-MAX_ITEMS) : data.items,
      savedAt: Date.now(),
    }
    const json = JSON.stringify(trimmed)
    if (json.length < 4_000_000) localStorage.setItem(KEY_PREFIX + name, json)
  } catch {}
}

export function clearIdx(name) {
  try { localStorage.removeItem(KEY_PREFIX + name) } catch {}
}

export function clearAllIdx() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k && k.startsWith(KEY_PREFIX)) localStorage.removeItem(k)
    }
  } catch {}
}

function blankIdx() { return { lastBlock: 0, items: [] } }

/**
 * Incrementally fetch via Blockscout v2 cursor pagination, stopping when items
 * fall to or below `lastBlock`. Returns the new items only.
 */
export async function fetchIncrementalV2(path, lastBlock, maxPages = 20) {
  const items = []
  let next = ''
  for (let page = 0; page < maxPages; page++) {
    const url = path + (next ? (path.includes('?') ? '&' : '?') + next : '')
    const r = await fetch(BLOCKSCOUT + url)
    if (!r.ok) break
    const j = await r.json()
    const pageItems = j.items || []
    let stop = false
    for (const it of pageItems) {
      const bn = it.block_number || 0
      if (bn <= lastBlock) { stop = true; break }
      items.push(it)
    }
    if (stop || !j.next_page_params) break
    next = new URLSearchParams(j.next_page_params).toString()
  }
  return items
}

/**
 * Incrementally fetch via Blockscout v1 logs endpoint with topic filter.
 * v1 supports `fromBlock` directly so a single request gets new entries.
 * Normalizes shape to match v2 (block_number, block_timestamp, transaction_hash, etc.)
 */
export async function fetchIncrementalV1Logs({ address, topic0, lastBlock }) {
  const url = `/api?module=logs&action=getLogs&address=${address}&fromBlock=${lastBlock + 1}&toBlock=latest&topic0=${topic0}`
  const r = await fetch(BLOCKSCOUT + url)
  if (!r.ok) return []
  const j = await r.json()
  const items = Array.isArray(j.result) ? j.result : []
  return items.map(normalizeV1Log)
}

function normalizeV1Log(it) {
  return {
    block_number: parseInt(it.blockNumber, 16),
    block_timestamp: new Date(parseInt(it.timeStamp, 16) * 1000).toISOString(),
    transaction_hash: it.transactionHash,
    index: parseInt(it.logIndex, 16),
    data: it.data,
    topics: it.topics,
  }
}

/**
 * Merge new items into existing, dedupe by (block_number, index, transaction_hash).
 * Returns updated cumulative array.
 */
export function mergeUnique(existing, fresh) {
  if (fresh.length === 0) return existing
  const key = (x) => `${x.block_number}_${x.index}_${x.transaction_hash}`
  const seen = new Set(existing.map(key))
  const merged = existing.slice()
  for (const it of fresh) {
    if (!seen.has(key(it))) {
      seen.add(key(it))
      merged.push(it)
    }
  }
  return merged
}

/**
 * Find the highest block_number across an array of items.
 */
export function maxBlock(items) {
  let max = 0
  for (const it of items) if ((it.block_number || 0) > max) max = it.block_number
  return max
}
