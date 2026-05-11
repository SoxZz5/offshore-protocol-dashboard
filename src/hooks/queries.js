import { useQuery, keepPreviousData } from '@tanstack/react-query'
import {
  ME, FACTORY, TRADE_ROUTER, POOL, DIRTY, USDM, ORACLE, INFLUENCE,
  SELECTORS, MAX_PRICE_AGE_KEY, USER_COMPANIES, TS_TOPIC, TC_TOPIC, TL_TOPIC, SWAP_TOPIC,
  CYCLE_REWARDS, CYCLE_SELECTORS,
  COMPANY_SELECTORS, MODE_NAMES,
} from '../lib/constants'

// Default options every query reuses — keep stale data visible while refetching,
// hold data in cache for 30 min so tab switches and reloads don't re-fetch.
const SHARED = { placeholderData: keepPreviousData, gcTime: 30 * 60 * 1000 }
import {
  rpc, rpcBatch, fetchJson, fetchPaginated, padAddr, padUint,
  parseSlot0, parseLatestRoundData, parseSwapLog, parseTradeStartedLog,
} from '../lib/api'
import {
  loadIdx, saveIdx, fetchIncrementalV2, fetchIncrementalV1Logs, mergeUnique, maxBlock,
} from '../lib/indexer'

// ---- Oracle: 2 second polling (fastest data) ----
export function useOracle() {
  return useQuery({
    queryKey: ['oracle'],
    queryFn: async () => {
      const [lrd, maxAge] = await Promise.all([
        rpc(ORACLE, SELECTORS.latestRoundData),
        rpc(FACTORY, SELECTORS.getConfigUint256 + MAX_PRICE_AGE_KEY.slice(2)),
      ])
      const parsed = parseLatestRoundData(lrd)
      return {
        priceUsd: parsed ? parsed.answer / 1e8 : 0,
        updatedAtMs: parsed ? parsed.updatedAtMs : 0,
        maxPriceAge: parseInt(maxAge, 16),
      }
    },
    refetchInterval: 2000,
    staleTime: 1500,
    ...SHARED,
  })
}

// ---- Pool spot rate: 3 second polling ----
export function usePool() {
  return useQuery({
    queryKey: ['pool'],
    queryFn: async () => {
      const [slot0Hex, dirtyBalHex, usdmBalHex] = await Promise.all([
        rpc(POOL, SELECTORS.slot0),
        rpc(DIRTY, SELECTORS.balanceOf + padAddr(POOL)),
        rpc(USDM, SELECTORS.balanceOf + padAddr(POOL)),
      ])
      const sqrtX96 = parseSlot0(slot0Hex)
      const num = sqrtX96 * sqrtX96
      const scaled = (num * 10n ** 18n) / (1n << 192n)
      const spotRate = Number(scaled) / 1e18
      return {
        sqrtX96: sqrtX96.toString(),
        spotRate, // USDM per DIRTY
        dirtyReserve: Number(BigInt(dirtyBalHex || '0x0')) / 1e18,
        usdmReserve: Number(BigInt(usdmBalHex || '0x0')) / 1e18,
      }
    },
    refetchInterval: 3000,
    staleTime: 2500,
    ...SHARED,
  })
}

// ---- Taxes: 30 second polling (rarely change) ----
export function useTaxes() {
  return useQuery({
    queryKey: ['taxes'],
    queryFn: async () => {
      const [bt, st] = await Promise.all([
        rpc(TRADE_ROUTER, SELECTORS.currentBuyTax),
        rpc(TRADE_ROUTER, SELECTORS.currentSellTax),
      ])
      return {
        buyTaxBps: parseInt(bt, 16),
        sellTaxBps: parseInt(st, 16),
      }
    },
    refetchInterval: 30000,
    staleTime: 25000,
    ...SHARED,
  })
}

// ---- User wallet + level/XP: 10 second polling ----
export function useUser() {
  return useQuery({
    queryKey: ['user', ME],
    queryFn: async () => {
      const [userF, balResp] = await Promise.all([
        rpc(FACTORY, SELECTORS.getUserFactory + padAddr(ME)),
        fetchJson(`/api/v2/addresses/${ME}/tokens?type=ERC-20`),
      ])
      const level = parseInt((userF || '0x0').slice(2, 66), 16) || 0
      const xp = parseInt((userF || '0x0').slice(66, 130), 16) || 0
      const companiesDeployed = parseInt((userF || '0x0').slice(130, 194), 16) || 0
      const balances = { USDM: 0, DIRTY: 0, INFLUENCE: 0 }
      for (const t of (balResp.items || [])) {
        const v = Number(BigInt(t.value)) / 1e18
        if (t.token.symbol === 'USDM') balances.USDM = v
        else if (t.token.symbol === 'DIRTY') balances.DIRTY = v
        else if (t.token.symbol === 'INFLUENCE') balances.INFLUENCE = v
      }
      return { level, xp, companiesDeployed, balances }
    },
    refetchInterval: 10000,
    staleTime: 8000,
    ...SHARED,
  })
}

// ---- Per-company stats: 60 second polling (heavier) ----
export function useCompanies() {
  return useQuery({
    queryKey: ['companies', ME],
    queryFn: async () => {
      const results = await Promise.all(
        USER_COMPANIES.map(async (c) => {
          const [logs, locHex] = await Promise.all([
            fetchPaginated(`/api/v2/addresses/${c}/logs`, 5),
            rpc(FACTORY, SELECTORS.companyLocation + padAddr(c)),
          ])
          let started = 0, completed = 0, liquidated = 0
          const byMode = { 0: 0, 1: 0, 2: 0 }
          for (const log of logs) {
            const t0 = (log.topics && log.topics[0]) || ''
            const dec = (log.decoded && log.decoded.method_call) || ''
            if (t0.toLowerCase() === TS_TOPIC) {
              started++
              const ts = parseTradeStartedLog(log)
              if (ts && byMode[ts.mode] !== undefined) byMode[ts.mode]++
            } else if (dec.includes('TradeCompleted')) completed++
            else if (dec.includes('Liquidated')) liquidated++
          }
          return {
            address: c,
            locationId: parseInt(locHex, 16),
            started, completed, liquidated, byMode,
          }
        })
      )
      const totals = results.reduce(
        (a, c) => ({
          started: a.started + c.started,
          completed: a.completed + c.completed,
          liquidated: a.liquidated + c.liquidated,
        }),
        { started: 0, completed: 0, liquidated: 0 }
      )
      return { companies: results, totals }
    },
    refetchInterval: 60000,
    staleTime: 50000,
    ...SHARED,
  })
}

// Legacy Blockscout-driven transfers (kept as fallback)
function _useTransfersLegacy() {
  return useQuery({
    queryKey: ['transfers', ME],
    queryFn: async () => {
      const idxName = `transfers_${ME.toLowerCase()}`
      const idx = loadIdx(idxName)
      const fresh = await fetchIncrementalV2(`/api/v2/addresses/${ME}/token-transfers?type=ERC-20`, idx.lastBlock, 20)
      const merged = mergeUnique(idx.items, fresh)
      const newMax = Math.max(idx.lastBlock, maxBlock(fresh))
      if (fresh.length > 0) saveIdx(idxName, { lastBlock: newMax, items: merged })
      return merged
    },
    refetchInterval: 30000,
    staleTime: 25000,
    ...SHARED,
  })
}

// Re-export the IndexedDB-backed hooks under the legacy names so existing
// consumers (MissionHistory, NetWorth, PnL24h, Charts, etc.) keep working
// without touching any imports. The chain indexer (lib/chainIndexer.js)
// fills the DB; useLiveQuery causes auto-rerender when fresh data lands.
export { useDbMissions as useMissionHistory } from './dbHooks'
export { useDbSwaps as usePoolHistory } from './dbHooks'
export { useDbTransfers as useTransfers } from './dbHooks'

// (Below: the legacy Blockscout-driven implementations are kept commented-style —
// they remain in source as `_useMissionHistoryLegacy` etc. for reference and a
// fallback if the indexer is ever disabled.)
function _useMissionHistoryLegacy() {
  return useQuery({
    queryKey: ['missionHistory', ME],
    queryFn: async () => {
      const allMissions = []
      for (const company of USER_COMPANIES) {
        const idxName = `companyLogs_${company.toLowerCase()}`
        const idx = loadIdx(idxName)
        const fresh = await fetchIncrementalV2(`/api/v2/addresses/${company}/logs`, idx.lastBlock, 20)
        const merged = mergeUnique(idx.items, fresh)
        const newMax = Math.max(idx.lastBlock, maxBlock(fresh))
        if (fresh.length > 0) saveIdx(idxName, { lastBlock: newMax, items: merged })
        const logs = merged
        // Bucket logs by topic
        const starts = [], completes = [], liquidates = []
        for (const l of logs) {
          const t0 = ((l.topics || [])[0] || '').toLowerCase()
          if (t0 === TS_TOPIC) starts.push(l)
          else if (t0 === TC_TOPIC) completes.push(l)
          else if (t0 === TL_TOPIC) liquidates.push(l)
        }
        // Build chronological event stream — earliest first.
        // Use block_number then index (both numbers) for total ordering — block_timestamp lacks sub-second resolution.
        const allEvents = [
          ...starts.map(l => ({ kind: 'start', log: l })),
          ...completes.map(l => ({ kind: 'complete', log: l })),
          ...liquidates.map(l => ({ kind: 'liquidate', log: l })),
        ].sort((a, b) => {
          const bn = (a.log.block_number || 0) - (b.log.block_number || 0)
          if (bn !== 0) return bn
          return (a.log.index || 0) - (b.log.index || 0)
        })
        let openStart = null
        for (const ev of allEvents) {
          if (ev.kind === 'start') {
            if (openStart) {
              // Orphaned previous start — keep as active for now (rare)
              allMissions.push(formatMission(openStart, null, company, 'active'))
            }
            openStart = ev.log
          } else if ((ev.kind === 'complete' || ev.kind === 'liquidate') && openStart) {
            allMissions.push(formatMission(openStart, ev.log, company, ev.kind))
            openStart = null
          }
        }
        if (openStart) allMissions.push(formatMission(openStart, null, company, 'active'))
      }
      return allMissions.sort((a, b) =>
        new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
      )
    },
    refetchInterval: 60000,
    staleTime: 50000,
  })
}

function formatMission(startLog, exitLog, company, exitKind) {
  const d = (startLog.data || '').slice(2)
  const startW = (n) => {
    const s = d.slice(n * 64, (n + 1) * 64)
    return s ? BigInt('0x' + s) : 0n
  }
  const entryPrice = Number(startW(0)) / 1e18
  const liqPrice = Number(startW(1)) / 1e18
  const endTime = Number(startW(2))
  const mode = Number(startW(3))
  const influence = Number(startW(4)) / 1e18

  const out = {
    company,
    startedAt: startLog.block_timestamp,
    startBlock: startLog.block_number,
    startTx: startLog.transaction_hash,
    entryPrice, liqPrice, endTime, mode, influence,
    outcome: exitKind || 'active',
    reward: 0,
    influenceRefunded: 0,
    exitPrice: 0,
    survivalTime: 0,
    exitedAt: null,
    exitTx: null,
    durationS: 0,
  }

  if (exitLog) {
    const ed = (exitLog.data || '').slice(2)
    const exitW = (n) => {
      const s = ed.slice(n * 64, (n + 1) * 64)
      return s ? BigInt('0x' + s) : 0n
    }
    if (exitKind === 'complete') {
      out.reward = Number(exitW(0)) / 1e18
      out.influenceRefunded = Number(exitW(1)) / 1e18
    } else if (exitKind === 'liquidate') {
      out.exitPrice = Number(exitW(0)) / 1e18
      out.reward = Number(exitW(1)) / 1e18 // partial reward (0 for OVERDRIVE)
      out.survivalTime = Number(exitW(2))
    }
    out.exitedAt = exitLog.block_timestamp
    out.exitTx = exitLog.transaction_hash
    const startMs = new Date(startLog.block_timestamp).getTime()
    const exitMs = new Date(exitLog.block_timestamp).getTime()
    out.durationS = Math.max(0, Math.floor((exitMs - startMs) / 1000))
  }
  return out
}

// ---- Active trades per company: 3s polling (high-frequency monitoring) ----
// For each user company, snapshot the trade state — entry/liq prices, end time, mode, autoTrade status.
export function useActiveTrades() {
  return useQuery({
    queryKey: ['activeTrades', ME],
    queryFn: async () => {
      // Slim — fetch only what the UI actually displays. isLiquidatable/isCompletable
      // are computed client-side from entry/liq/end + oracle price + now.
      // BATCHED: all 11 calls × 3 companies = 33 sub-calls → single HTTP roundtrip.
      const c2 = COMPANY_SELECTORS
      const selectors = [
        c2.isTradeActive,
        c2.tradeEntryPrice, c2.tradeLiqPrice,
        c2.tradeStartTime, c2.tradeEndTime,
        c2.tradeMode,
        c2.autoTradeEnabled, c2.autoTradeMode,
        c2.consecutiveLiquidations,
        c2.hasPendingClaim, c2.getCooldownEnd,
      ]
      const N = selectors.length
      const allCalls = []
      for (const c of USER_COMPANIES) for (const sel of selectors) allCalls.push({ to: c, data: sel })
      const results = await rpcBatch(allCalls)
      const out = USER_COMPANIES.map((c, ci) => {
        const r = results.slice(ci * N, (ci + 1) * N)
        const [
          activeHex, entryHex, liqHex, startHex, endHex, modeHex,
          autoEnabledHex, autoModeHex, consecHex, pendClaimHex, cooldownHex,
        ] = r
        const u = (h) => Number(BigInt(h || '0x0')) / 1e18
        const i = (h) => parseInt(h || '0x0', 16)
        const b = (h) => BigInt(h || '0x0') === 1n
        return {
          address: c,
          isActive: b(activeHex),
          entryPrice: u(entryHex),
          liqPrice: u(liqHex),
          startTime: i(startHex),
          endTime: i(endHex),
          mode: i(modeHex),
          modeName: MODE_NAMES[i(modeHex)] || '?',
          autoTradeEnabled: b(autoEnabledHex),
          autoTradeMode: i(autoModeHex),
          autoTradeModeName: MODE_NAMES[i(autoModeHex)] || '?',
          consecutiveLiquidations: i(consecHex),
          hasPendingClaim: b(pendClaimHex),
          cooldownEnd: i(cooldownHex),
        }
      })
      return out
    },
    refetchInterval: 3000,
    staleTime: 2500,
    ...SHARED,
  })
}

// ---- Swiss Vault (CycleRewards): 30s polling ----
// Returns current cycleId, the last N cycles' state, pending next-cycle pool, and user's hasClaimed flag per finalized cycle.
function decodeCycle(hex) {
  const h = (hex || '').slice(2)
  const word = (n) => {
    const s = h.slice(n * 64, (n + 1) * 64)
    return s ? BigInt('0x' + s) : 0n
  }
  return {
    state: ['IDLE', 'ACTIVE', 'SETTLED'][Number(word(0))] ?? 'UNKNOWN',
    rewardPool: Number(word(1)) / 1e18,
    totalRewards: Number(word(2)) / 1e18,
    totalClaimed: Number(word(3)) / 1e18,
    startTime: Number(word(4)),
    merkleSet: word(6) !== 0n,
    treasuryFee: Number(word(7)) / 1e18,
  }
}

export function useVault() {
  return useQuery({
    queryKey: ['vault', ME],
    queryFn: async () => {
      const cidHex = await rpc(CYCLE_REWARDS, CYCLE_SELECTORS.currentCycleId)
      const cid = parseInt(cidHex, 16)
      const N_HISTORY = 6
      const ids = []
      for (let i = Math.max(1, cid - (N_HISTORY - 1)); i <= cid; i++) ids.push(i)
      // Parallel fetch cycle data + claim flag
      const meHex = padAddr(ME)
      const [cycles, claims, pendingNextHex] = await Promise.all([
        Promise.all(ids.map(i => rpc(CYCLE_REWARDS, CYCLE_SELECTORS.getCycle + padUint(i)))),
        Promise.all(ids.map(i => rpc(CYCLE_REWARDS, CYCLE_SELECTORS.hasClaimed + meHex + padUint(i)))),
        rpc(CYCLE_REWARDS, CYCLE_SELECTORS.pendingRewardPool + padUint(cid + 1)),
      ])
      const cycleData = ids.map((id, idx) => ({
        id,
        ...decodeCycle(cycles[idx]),
        userClaimed: claims[idx] && BigInt(claims[idx]) === 1n,
      }))
      const pendingNext = Number(BigInt(pendingNextHex || '0x0')) / 1e18
      // Average cycle duration from observed startTime deltas (median of last 3 deltas)
      const durations = []
      for (let i = 1; i < cycleData.length; i++) {
        const dt = cycleData[i].startTime - cycleData[i - 1].startTime
        if (dt > 60 && dt < 7 * 86400) durations.push(dt) // ignore anomalies (test cycles)
      }
      durations.sort((a, b) => a - b)
      const medianDuration = durations.length > 0 ? durations[Math.floor(durations.length / 2)] : 28800

      return { currentCycleId: cid, cycles: cycleData, pendingNext, medianDuration }
    },
    refetchInterval: 30000,
    staleTime: 25000,
    ...SHARED,
  })
}

// ---- Pool Swap event history: 15s polling, deep history for OHLC ----
// Blockscout v2 /addresses/{addr}/logs does NOT support topic0 filtering (returns 422).
// Use the v1 /api?module=logs endpoint, which supports topic0 and returns up to 1000 logs.
// Normalize the v1 response shape to match what parseSwapLog expects.
// (rev: 2 — switched from v2 to v1 for topic-filtered logs)
function _usePoolHistoryLegacy() {
  return useQuery({
    queryKey: ['poolHistoryLegacy'],
    queryFn: async () => {
      const idxName = `poolSwaps_${POOL.toLowerCase()}`
      const idx = loadIdx(idxName)
      const fresh = await fetchIncrementalV1Logs({
        address: POOL,
        topic0: SWAP_TOPIC,
        lastBlock: idx.lastBlock,
      })
      const merged = mergeUnique(idx.items, fresh)
      const newMax = Math.max(idx.lastBlock, maxBlock(fresh))
      if (fresh.length > 0) saveIdx(idxName, { lastBlock: newMax, items: merged })
      return merged
        .map(l => parseSwapLog({
          timestamp: l.block_timestamp,
          transaction_hash: l.transaction_hash,
          data: l.data,
        }))
        .filter(Boolean)
        .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
    },
    refetchInterval: 15000,
    staleTime: 12000,
    ...SHARED,
  })
}
