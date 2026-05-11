// React hooks that read from the Dexie IndexedDB. They use Dexie's
// `useLiveQuery` so any write from the chainIndexer triggers an automatic
// re-render in subscribed components — no polling, no setIntervals.

import { useLiveQuery } from 'dexie-react-hooks'
import { db, dbStats } from '../lib/db'

// Returns array shaped like the previous Blockscout-driven useMissionHistory data
// (most recent first), so existing MissionHistory.jsx works unchanged.
export function useDbMissions() {
  return useLiveQuery(async () => {
    const all = await db.missions.toArray()
    return all.sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
  }, []) || []
}

// Returns parsed swaps (timestamp, hash, isSell as boolean, dirtyDelta, rate),
// chronological ascending — matches old usePoolHistory consumers.
export function useDbSwaps() {
  return useLiveQuery(async () => {
    const all = await db.swaps.orderBy('timestamp').toArray()
    return all.map(s => ({
      timestamp: s.timestamp,
      hash: s.hash,
      isSell: !!s.isSell,
      dirtyDelta: s.dirtyDelta,
      rate: s.rate,
    }))
  }, []) || []
}

// Returns token-transfer rows in the SAME shape Blockscout v2 returned, so
// existing consumers (PnL24h, NetWorth, Charts) keep working.
export function useDbTransfers() {
  return useLiveQuery(async () => {
    const rows = await db.transfers.orderBy('timestamp').reverse().toArray()
    return rows.map(t => ({
      timestamp: t.timestamp,
      transaction_hash: t.hash,
      block_number: t.block,
      token: { symbol: t.symbol, address: t.token, decimals: '18' },
      from: { hash: t.fromAddr },
      to: { hash: t.toAddr },
      total: { value: bigIntStr18(t.value), decimals: '18' },
    }))
  }, []) || []
}

// Live indexer status: counts + last-known sync watermark.
export function useIndexerStatus() {
  return useLiveQuery(async () => {
    const stats = await dbStats()
    const head = stats.syncState.find(s => s.key === 'unified_v1')
    return {
      ...stats,
      lastBlock: head ? Number(head.value) : 0,
    }
  }, [], { missions: 0, swaps: 0, transfers: 0, cycles: 0, lastBlock: 0 })
}

// Helper: re-pack a float (18-dec scaled) back into a stringified BigInt at 1e18
// so consumers using `BigInt(t.total.value)` keep working without precision drift.
function bigIntStr18(floatVal) {
  if (!floatVal) return '0'
  // Use a fixed mantissa to avoid BigInt(Number) issues with large values.
  // Multiply by 1e9 then by 1e9 again as BigInts to preserve up to ~16 sig digits.
  const scaled = BigInt(Math.round(floatVal * 1e9)) * 10n ** 9n
  return scaled.toString()
}
