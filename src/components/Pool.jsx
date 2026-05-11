import { useEffect, useRef } from 'react'
import { usePool, useTaxes, useUser, useTransfers, usePoolHistory, useOracle } from '../hooks/queries'
import { fmt, fmtBig } from '../lib/format'
import { POOL, USDM_FOR_LEVEL2, ME } from '../lib/constants'

export default function Pool() {
  const pool = usePool()
  const taxes = useTaxes()
  const user = useUser()
  const transfers = useTransfers()
  const poolHist = usePoolHistory()
  const oracle = useOracle()

  // Track all-time-high pool USDM in localStorage so the depth bar shows context
  const athRef = useRef(0)
  useEffect(() => {
    if (!pool.data) return
    try {
      const prev = parseFloat(localStorage.getItem('offshore_pool_usdm_ath') || '0') || 0
      const ath = Math.max(prev, pool.data.usdmReserve)
      athRef.current = ath
      localStorage.setItem('offshore_pool_usdm_ath', String(ath))
    } catch {}
  }, [pool.data])

  if (!pool.data) {
    return <div className="card"><h2>DIRTY/USDM Pool</h2><div className="dim">Loading…</div></div>
  }

  const { spotRate, dirtyReserve, usdmReserve } = pool.data
  const buyTaxBps = taxes.data?.buyTaxBps ?? 0
  const sellTaxBps = taxes.data?.sellTaxBps ?? 0
  const ath = Math.max(athRef.current || usdmReserve, 21486)
  const depthPct = Math.min(100, (100 * usdmReserve) / ath)

  // Compute signal
  const signal = computeSignal({
    spotRate,
    usdmReserve,
    buyTaxBps,
    sellTaxBps,
    user: user.data,
    transfers: transfers.data,
    poolHist: poolHist.data,
    oracleAge: oracle.data ? (Date.now() - oracle.data.updatedAtMs) / 1000 : 0,
  })

  return (
    <div className="card">
      <h2>DIRTY/USDM Pool — Uniswap V3 (1% fee tier)</h2>
      <div className="row split2 nested">
        <div>
          <div className="dim small">Pool spot rate</div>
          <div className="big">{spotRate.toFixed(5)} <span className="dim small">USDM/DIRTY</span></div>
          <div className="dim small mt8">Reverse</div>
          <div className="med">{spotRate > 0 ? (1 / spotRate).toFixed(2) : '—'} DIRTY = 1 USDM</div>
        </div>
        <div>
          <div className="dim small">Pool reserves</div>
          <div className="med">DIRTY: {fmtBig(dirtyReserve)}</div>
          <div className="med">USDM: {fmtBig(usdmReserve)}</div>
          <div className="dim small mt8">Buy / Sell tax</div>
          <div className="med">
            <span className="good">{(buyTaxBps / 100).toFixed(2)}%</span>
            {' / '}
            <span className="bad">{(sellTaxBps / 100).toFixed(2)}%</span>
          </div>
        </div>
      </div>

      <div className="depth">
        <div className="dim small">Pool USDM depth (vs all-time high observed)</div>
        <div className="depth-track">
          <div className="depth-fill" style={{ width: `${depthPct}%` }} />
        </div>
        <div className="dim small mt4">{depthPct.toFixed(0)}% of {fmtBig(ath)} USDM ATH</div>
      </div>

      <div className="signal-box">
        <div className="dim small">DIRTY signal</div>
        <div className={`signal ${signal.cls}`}>{signal.label}</div>
        <ul className="reasoning">
          {signal.reasons.map((r, i) => <li key={i} className={r.cls} dangerouslySetInnerHTML={{ __html: r.text }} />)}
        </ul>
      </div>

      <div className="footnote">
        Pool addr: <code>{POOL}</code> · Round-trip cost: 1% buy tax + 1% pool fee × 2 + 1% sell tax ≈ 4%
      </div>
    </div>
  )
}

function computeSignal({ spotRate, usdmReserve, buyTaxBps, sellTaxBps, user, transfers, poolHist, oracleAge }) {
  const reasons = []
  let label = 'HOLD', cls = 'hold'

  // Tax differential
  if (sellTaxBps > buyTaxBps) {
    reasons.push({ cls: 'bad', text: `Sell tax ${(sellTaxBps / 100).toFixed(2)}% > buy tax ${(buyTaxBps / 100).toFixed(2)}% — protocol is DISCOURAGING sells` })
    label = 'BUY'; cls = 'buy'
  } else if (buyTaxBps > sellTaxBps) {
    reasons.push({ cls: 'good', text: `Buy tax ${(buyTaxBps / 100).toFixed(2)}% > sell tax ${(sellTaxBps / 100).toFixed(2)}% — sellers favored` })
    label = 'SELL'; cls = 'sell'
  } else {
    reasons.push({ cls: 'dim', text: `Buy/sell tax both ${(buyTaxBps / 100).toFixed(2)}% — neutral` })
  }

  // Pool depth
  if (usdmReserve < 5000) {
    reasons.push({ cls: 'bad', text: `Pool USDM is LOW (${fmtBig(usdmReserve)}) — sell before liquidity vanishes` })
    label = 'SELL'; cls = 'sell'
  } else if (usdmReserve > 30000) {
    reasons.push({ cls: 'good', text: `Pool USDM deep (${fmtBig(usdmReserve)}) — fresh refill` })
  } else {
    reasons.push({ cls: 'dim', text: `Pool USDM at ${fmtBig(usdmReserve)} (mid-range)` })
  }

  // Pool flow last 1h from Swap events
  if (poolHist && poolHist.length > 0) {
    const cutoff = Date.now() - 3600 * 1000
    const recent = poolHist.filter(p => new Date(p.timestamp).getTime() > cutoff)
    const sellVol = recent.filter(p => p.isSell).reduce((a, p) => a + p.dirtyDelta, 0)
    const buyVol = recent.filter(p => !p.isSell).reduce((a, p) => a + p.dirtyDelta, 0)
    const total = sellVol + buyVol
    if (total > 0) {
      const sellRatio = sellVol / total
      if (sellRatio > 0.7) {
        reasons.push({ cls: 'good', text: `Last 1h pool: ${(sellRatio * 100) | 0}% sells (${fmtBig(sellVol)} DIRTY dumped) — rate depressed, BUY or wait for rebound` })
        if (label === 'HOLD') { label = 'BUY'; cls = 'buy' }
      } else if (sellRatio < 0.3) {
        reasons.push({ cls: 'bad', text: `Last 1h pool: ${((1 - sellRatio) * 100) | 0}% buys (${fmtBig(buyVol)} DIRTY bought) — rate elevated, SELL now` })
        label = 'SELL'; cls = 'sell'
      } else {
        reasons.push({ cls: 'dim', text: `Last 1h pool flow balanced (${(sellRatio * 100) | 0}% sells, ${fmtBig(total)} DIRTY total vol)` })
      }
    } else {
      reasons.push({ cls: 'dim', text: `No pool activity in the last 1h` })
    }
  }

  // Pool spot vs your historical sell rates
  if (transfers && spotRate > 0) {
    const meL = ME.toLowerCase()
    const byHash = {}
    for (const t of transfers) {
      const h = t.transaction_hash
      byHash[h] = byHash[h] || {}
      const amt = Number(BigInt(t.total.value)) / 1e18
      const sign = (t.from.hash || '').toLowerCase() === meL ? -1 : 1
      if (t.token.symbol === 'DIRTY') byHash[h].dirty = (byHash[h].dirty || 0) + sign * amt
      if (t.token.symbol === 'USDM') byHash[h].usdm = (byHash[h].usdm || 0) + sign * amt
    }
    const sells = Object.values(byHash)
      .filter(e => e.dirty && e.usdm && e.dirty < 0 && e.usdm > 0)
      .map(e => Math.abs(e.usdm / e.dirty))
    if (sells.length >= 3) {
      const avg = sells.reduce((a, x) => a + x, 0) / sells.length
      const drift = (100 * (spotRate - avg)) / avg
      if (drift > 2) reasons.push({ cls: 'good', text: `Pool spot ${spotRate.toFixed(5)} is ${drift.toFixed(1)}% above your avg sell rate ${avg.toFixed(5)} — favorable to SELL` })
      else if (drift < -2) reasons.push({ cls: 'bad', text: `Pool spot ${spotRate.toFixed(5)} is ${Math.abs(drift).toFixed(1)}% below your avg sell rate ${avg.toFixed(5)}` })
      else reasons.push({ cls: 'dim', text: `Pool spot ≈ your avg sell rate (${spotRate.toFixed(5)} vs ${avg.toFixed(5)})` })
    }
  }

  // USDM funding for level-up
  if (user && user.balances.USDM < USDM_FOR_LEVEL2 && spotRate > 0 && user.level === 1) {
    const dirtyNeeded = (USDM_FOR_LEVEL2 - user.balances.USDM) / spotRate
    reasons.push({ cls: 'warn', text: `Need ${USDM_FOR_LEVEL2} USDM to level up. Sell ~${fmt(dirtyNeeded, 0)} DIRTY at spot to fund it.` })
    if (label === 'HOLD') { label = 'SELL'; cls = 'sell' }
  }

  // Oracle freshness for OVERDRIVE timing
  if (oracleAge > 0) {
    if (oracleAge < 5) reasons.push({ cls: 'bad', text: `Oracle just pushed (${oracleAge.toFixed(0)}s) — DO NOT start OVERDRIVE for 10s+` })
    else if (oracleAge > 60) reasons.push({ cls: 'good', text: `Oracle frozen ${(oracleAge / 60).toFixed(1)}min — perfect OVERDRIVE window` })
  }

  return { label, cls, reasons }
}
