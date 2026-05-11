// Local IndexedDB schema via Dexie. Tables hold the cumulative on-chain
// snapshot for the wallet — missions (paired Started↔Completed/Liquidated),
// raw swap events for the DIRTY/USDM pool, ERC-20 transfers in/out of the
// wallet, and Vault cycle state. The chainIndexer writes here; React hooks
// read with useLiveQuery and auto-re-render on writes.

import Dexie from 'dexie'

export const db = new Dexie('offshore_dashboard')

// Schema v1
//   missions:    primary `id` is a synthetic key startTx + '_' + company so the same
//                start can't be inserted twice. Indexed on company, startedAt, mode,
//                outcome, cycleId, startBlock for fast filters.
//   swaps:       primary `id` is `${block}_${logIndex}`.
//   transfers:   same.
//   cycles:      primary `id` is the cycleId number.
//   syncState:   key/value rows — last indexed block per dataset.
db.version(1).stores({
  missions:  'id, company, startedAt, startBlock, mode, outcome, cycleId',
  swaps:     'id, timestamp, block, isSell',
  transfers: 'id, timestamp, block, token, fromAddr, toAddr',
  cycles:    'id, state, startTime',
  syncState: 'key',
})

// Mark which "topic" was the last decoded event so we have a unified watermark
// per dataset (one row per logical stream).
export async function getLastBlock(streamKey) {
  const row = await db.syncState.get(streamKey)
  return row?.value ? Number(row.value) : 0
}

export async function setLastBlock(streamKey, blockNumber) {
  await db.syncState.put({ key: streamKey, value: String(blockNumber) })
}

// Quick stats — useful for a status indicator
export async function dbStats() {
  const [m, s, t, c, syncs] = await Promise.all([
    db.missions.count(),
    db.swaps.count(),
    db.transfers.count(),
    db.cycles.count(),
    db.syncState.toArray(),
  ])
  return { missions: m, swaps: s, transfers: t, cycles: c, syncState: syncs }
}

// Wipe everything — used by the "Reindex" button.
export async function clearDb() {
  await Promise.all([
    db.missions.clear(),
    db.swaps.clear(),
    db.transfers.clear(),
    db.cycles.clear(),
    db.syncState.clear(),
  ])
}
