// Direct-RPC chain indexer.
//
// Polls MegaETH every N seconds via plain JSON-RPC (no Blockscout dependency)
// using eth_getLogs in chunked block ranges. Decodes:
//   - TradeStarted / TradeCompleted / TradeLiquidated for the user's companies
//   - Swap on the DIRTY/USDM pool
//   - Transfer in/out of the wallet for DIRTY/USDM/INFLUENCE
// Writes everything into IndexedDB (Dexie). Decoded missions are paired in the
// DB layer so a row appears the moment the exit log lands.

import {
  ME, USER_COMPANIES,
  POOL, DIRTY, USDM, INFLUENCE, CYCLE_REWARDS,
  TS_TOPIC, TC_TOPIC, TL_TOPIC, SWAP_TOPIC,
} from './constants'
import { db, getLastBlock, setLastBlock } from './db'
import { parseSwapLog } from './api'

// Public MegaETH RPC. Browser → mainnet.megaeth.com directly (CORS allowed).
const RPC_URL = 'https://mainnet.megaeth.com/rpc'

// Tunables
const CHUNK_SIZE = 10_000          // blocks per eth_getLogs call
const POLL_MS = 5_000              // 5s between sync cycles
const COLD_BACKFILL_BLOCKS = 200_000 // on first run, look back this far max

// Pre-computed event topics needing to live in lower-case for matching
const TOPIC = {
  TS: TS_TOPIC.toLowerCase(),
  TC: TC_TOPIC.toLowerCase(),
  TL: TL_TOPIC.toLowerCase(),
  SWAP: SWAP_TOPIC.toLowerCase(),
  TRANSFER: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
}

const meL = ME.toLowerCase()
const mePadded = '0x' + meL.slice(2).padStart(64, '0')

// ---------------------------------------------------------------------------
// JSON-RPC helpers

let nextId = 1
async function rpc(method, params) {
  const r = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  })
  if (!r.ok) throw new Error(`${method}: HTTP ${r.status}`)
  const j = await r.json()
  if (j.error) throw new Error(`${method}: ${j.error.message}`)
  return j.result
}

async function getBlockNumber() {
  const hex = await rpc('eth_blockNumber', [])
  return parseInt(hex, 16)
}

async function getBlockTimestamp(blockNumber) {
  const hex = '0x' + blockNumber.toString(16)
  const block = await rpc('eth_getBlockByNumber', [hex, false])
  return block ? parseInt(block.timestamp, 16) : 0
}

async function getLogs({ fromBlock, toBlock, addresses, topics }) {
  const params = [{
    fromBlock: '0x' + fromBlock.toString(16),
    toBlock: '0x' + toBlock.toString(16),
    address: Array.isArray(addresses) && addresses.length === 1 ? addresses[0] : addresses,
    topics,
  }]
  return rpc('eth_getLogs', params)
}

// ---------------------------------------------------------------------------
// Decoders

function decodeTradeStarted(log) {
  // event TradeStarted(address indexed owner, address indexed company,
  //                    uint256 entryPrice, uint256 liquidationPrice,
  //                    uint256 endTime, uint8 mode, uint256 influenceLocked)
  const d = log.data.slice(2)
  const w = (n) => BigInt('0x' + d.slice(n * 64, (n + 1) * 64))
  return {
    owner: '0x' + log.topics[1].slice(-40),
    company: '0x' + log.topics[2].slice(-40),
    entryPrice: Number(w(0)) / 1e18,
    liqPrice: Number(w(1)) / 1e18,
    endTime: Number(w(2)),
    mode: Number(w(3)),
    influence: Number(w(4)) / 1e18,
  }
}

function decodeTradeCompleted(log) {
  // event TradeCompleted(address indexed owner, address indexed company,
  //                     uint256 reward, uint256 influenceRefunded)
  const d = log.data.slice(2)
  const w = (n) => BigInt('0x' + d.slice(n * 64, (n + 1) * 64))
  return {
    owner: '0x' + log.topics[1].slice(-40),
    company: '0x' + log.topics[2].slice(-40),
    reward: Number(w(0)) / 1e18,
    influenceRefunded: Number(w(1)) / 1e18,
  }
}

function decodeTradeLiquidated(log) {
  // event TradeLiquidated(address indexed liquidator, address indexed owner,
  //                      address indexed company, uint256 exitPrice,
  //                      uint256 reward, uint256 survivalTime)
  const d = log.data.slice(2)
  const w = (n) => BigInt('0x' + d.slice(n * 64, (n + 1) * 64))
  return {
    liquidator: '0x' + log.topics[1].slice(-40),
    owner: '0x' + log.topics[2].slice(-40),
    company: '0x' + log.topics[3].slice(-40),
    exitPrice: Number(w(0)) / 1e18,
    reward: Number(w(1)) / 1e18,
    survivalTime: Number(w(2)),
  }
}

function decodeTransfer(log) {
  // event Transfer(address indexed from, address indexed to, uint256 value)
  const d = log.data.slice(2)
  return {
    from: '0x' + log.topics[1].slice(-40),
    to: '0x' + log.topics[2].slice(-40),
    value: Number(BigInt('0x' + d)) / 1e18,
  }
}

// ---------------------------------------------------------------------------
// Per-stream sync — each writes to its table and updates its watermark

async function syncCompanyEvents(fromBlock, toBlock) {
  const logs = await getLogs({
    fromBlock, toBlock,
    addresses: USER_COMPANIES,
    // OR over the 3 topics
    topics: [[TS_TOPIC, TC_TOPIC, TL_TOPIC]],
  })

  // Need block timestamps. Cache to avoid duplicate calls.
  const tsCache = new Map()
  async function tsFor(bn) {
    if (!tsCache.has(bn)) tsCache.set(bn, await getBlockTimestamp(bn))
    return tsCache.get(bn)
  }

  // Process logs chronologically (eth_getLogs returns ascending order)
  for (const log of logs) {
    const t0 = log.topics[0].toLowerCase()
    const block = parseInt(log.blockNumber, 16)
    const logIndex = parseInt(log.logIndex, 16)
    const ts = await tsFor(block)
    const tx = log.transactionHash

    if (t0 === TOPIC.TS) {
      const ev = decodeTradeStarted(log)
      const id = `${ev.company}_${tx}_${logIndex}`
      await db.missions.put({
        id,
        company: ev.company.toLowerCase(),
        owner: ev.owner.toLowerCase(),
        startedAt: new Date(ts * 1000).toISOString(),
        startBlock: block,
        startTx: tx,
        startLogIndex: logIndex,
        entryPrice: ev.entryPrice,
        liqPrice: ev.liqPrice,
        endTime: ev.endTime,
        mode: ev.mode,
        influence: ev.influence,
        outcome: 'active',
        reward: 0,
        influenceRefunded: 0,
        exitPrice: 0,
        survivalTime: 0,
        exitTx: null,
        exitedAt: null,
        durationS: 0,
      })
    } else if (t0 === TOPIC.TC || t0 === TOPIC.TL) {
      // Pair to the most recent unpaired mission for this company
      const ev = (t0 === TOPIC.TC) ? decodeTradeCompleted(log) : decodeTradeLiquidated(log)
      const company = ev.company.toLowerCase()
      const last = await db.missions
        .where({ company })
        .filter(m => m.outcome === 'active' && m.startBlock <= block)
        .reverse()
        .sortBy('startBlock')
      const target = last[0]
      if (target) {
        const exitTs = ts
        const startTs = Math.floor(new Date(target.startedAt).getTime() / 1000)
        const update = {
          outcome: t0 === TOPIC.TC ? 'complete' : 'liquidate',
          reward: ev.reward,
          exitTx: tx,
          exitedAt: new Date(exitTs * 1000).toISOString(),
          durationS: Math.max(0, exitTs - startTs),
        }
        if (t0 === TOPIC.TC) update.influenceRefunded = ev.influenceRefunded
        else { update.exitPrice = ev.exitPrice; update.survivalTime = ev.survivalTime }
        await db.missions.update(target.id, update)
      }
    }
  }
}

async function syncPoolSwaps(fromBlock, toBlock) {
  const logs = await getLogs({
    fromBlock, toBlock,
    addresses: [POOL],
    topics: [SWAP_TOPIC],
  })
  if (logs.length === 0) return
  const tsCache = new Map()
  for (const log of logs) {
    const block = parseInt(log.blockNumber, 16)
    const logIndex = parseInt(log.logIndex, 16)
    if (!tsCache.has(block)) tsCache.set(block, await getBlockTimestamp(block))
    const ts = tsCache.get(block)
    // Reuse existing parser — it expects {timestamp, transaction_hash, data}
    const parsed = parseSwapLog({
      timestamp: new Date(ts * 1000).toISOString(),
      transaction_hash: log.transactionHash,
      data: log.data,
    })
    if (!parsed) continue
    await db.swaps.put({
      id: `${block}_${logIndex}`,
      block,
      timestamp: parsed.timestamp,
      hash: parsed.hash,
      isSell: parsed.isSell ? 1 : 0,
      dirtyDelta: parsed.dirtyDelta,
      rate: parsed.rate,
    })
  }
}

async function syncWalletTransfers(fromBlock, toBlock) {
  // Two calls: outgoing (from = me) and incoming (to = me), filtered to the 3 tokens we care about.
  const tokens = [DIRTY.toLowerCase(), USDM.toLowerCase(), INFLUENCE.toLowerCase()]
  const symbol = (a) => a === DIRTY.toLowerCase() ? 'DIRTY' : a === USDM.toLowerCase() ? 'USDM' : 'INFLUENCE'

  const callsToMake = [
    { dir: 'out', topics: [TOPIC.TRANSFER, mePadded, null] },
    { dir: 'in',  topics: [TOPIC.TRANSFER, null, mePadded] },
  ]

  const tsCache = new Map()
  for (const call of callsToMake) {
    const logs = await getLogs({
      fromBlock, toBlock,
      addresses: tokens,
      topics: call.topics,
    })
    for (const log of logs) {
      const block = parseInt(log.blockNumber, 16)
      const logIndex = parseInt(log.logIndex, 16)
      if (!tsCache.has(block)) tsCache.set(block, await getBlockTimestamp(block))
      const ts = tsCache.get(block)
      const ev = decodeTransfer(log)
      await db.transfers.put({
        id: `${block}_${logIndex}`,
        block,
        timestamp: new Date(ts * 1000).toISOString(),
        hash: log.transactionHash,
        token: log.address.toLowerCase(),
        symbol: symbol(log.address.toLowerCase()),
        fromAddr: ev.from.toLowerCase(),
        toAddr: ev.to.toLowerCase(),
        value: ev.value,
      })
    }
  }
}

// ---------------------------------------------------------------------------
// Top-level loop

let running = false
let stopped = false
const SYNC_STREAM_KEY = 'unified_v1'

export function isIndexerRunning() { return running }

export async function startIndexer({ onProgress } = {}) {
  if (running) return
  running = true
  stopped = false
  ;(async function loop() {
    while (!stopped) {
      try {
        const head = await getBlockNumber()
        let last = await getLastBlock(SYNC_STREAM_KEY)
        // First run: limit how far back we look on cold sync
        if (last === 0) last = Math.max(0, head - COLD_BACKFILL_BLOCKS)

        if (head > last) {
          let from = last + 1
          while (from <= head && !stopped) {
            const to = Math.min(from + CHUNK_SIZE - 1, head)
            await Promise.all([
              syncCompanyEvents(from, to),
              syncPoolSwaps(from, to),
              syncWalletTransfers(from, to),
            ])
            await setLastBlock(SYNC_STREAM_KEY, to)
            if (onProgress) onProgress({ from, to, head })
            from = to + 1
          }
        }
      } catch (e) {
        console.warn('[indexer] sync error', e)
      }
      // Wait POLL_MS unless stopped early
      await new Promise(r => setTimeout(r, POLL_MS))
    }
    running = false
  })()
}

export function stopIndexer() { stopped = true }

// Convenience: kick off on import once. Safe — startIndexer is idempotent.
// Components can also call startIndexer() explicitly from main.jsx if they
// prefer explicit boot.
