import { useEffect, useState } from 'react'
import { useActiveTrades, useOracle } from '../hooks/queries'
import { fmt, shortAddr } from '../lib/format'

function fmtTimeLeft(s) {
  if (s <= 0) return 'expired'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  if (m >= 60) {
    const h = Math.floor(m / 60)
    return `${h}h${(m % 60).toString().padStart(2, '0')}m`
  }
  return `${m}:${sec.toString().padStart(2, '0')}`
}

const MODE_PILL = { 0: 'ovd', 1: 'std', 2: 'safe' }

export default function ActiveTrades() {
  const t = useActiveTrades()
  const o = useOracle()
  // Tick every second so the time-remaining + safety buffer counter updates smoothly between 3s polls.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  if (!t.data) return <div className="card"><h2>Active missions</h2><div className="dim">Loading…</div></div>

  const oraclePrice = o.data?.priceUsd || 0

  return (
    <div className="card">
      <h2>Active missions — live per company</h2>
      <table>
        <thead>
          <tr>
            <th>Company</th><th>Mode</th><th className="num">Entry</th>
            <th className="num">Liq</th><th className="num">Spot ETH</th>
            <th className="num">Buffer</th><th>Bar</th>
            <th className="num">Time left</th><th>Auto</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {t.data.map((c) => {
            const nowSec = Math.floor(now / 1000)
            const totalDur = c.endTime - c.startTime
            const elapsed = nowSec - c.startTime
            const timeLeftS = c.endTime - nowSec
            // Buffer = how much room price has between current and liq price.
            const span = c.entryPrice - c.liqPrice
            const bufferAbs = oraclePrice - c.liqPrice
            const bufferPct = span > 0 ? Math.max(0, Math.min(100, (100 * bufferAbs) / span)) : 0
            const distToLiqPct = oraclePrice > 0 && c.liqPrice > 0 ? (100 * (oraclePrice - c.liqPrice)) / oraclePrice : 0
            // Compute liquidatable / completable client-side from oracle + state.
            const computedIsLiquidatable = c.isActive && oraclePrice > 0 && oraclePrice < c.liqPrice && nowSec < c.endTime
            const computedIsCompletable = c.isActive && nowSec >= c.endTime
            // Status string
            let statusLabel = '—', statusCls = 'dim'
            if (!c.isActive) {
              if (c.hasPendingClaim) { statusLabel = 'pending claim'; statusCls = 'warn' }
              else if (c.cooldownEnd > nowSec) {
                statusLabel = `cooldown ${fmtTimeLeft(c.cooldownEnd - nowSec)}`
                statusCls = 'warn'
              } else { statusLabel = 'idle'; statusCls = 'dim' }
            } else if (computedIsLiquidatable) { statusLabel = '⚠ liquidatable'; statusCls = 'bad' }
            else if (computedIsCompletable) { statusLabel = '✓ completable'; statusCls = 'good' }
            else { statusLabel = 'in progress'; statusCls = 'good' }

            const autoLabel = c.autoTradeEnabled ? `auto ${c.autoTradeModeName}` : 'manual'

            return (
              <tr key={c.address}>
                <td><code>{shortAddr(c.address)}</code></td>
                <td>{c.isActive ? <span className={`pill ${MODE_PILL[c.mode]}`}>{c.modeName}</span> : <span className="dim">—</span>}</td>
                <td className="num">{c.isActive ? c.entryPrice.toFixed(2) : '—'}</td>
                <td className="num">{c.isActive ? c.liqPrice.toFixed(2) : '—'}</td>
                <td className="num">{oraclePrice.toFixed(2)}</td>
                <td className={`num ${distToLiqPct < 0.05 ? 'bad' : distToLiqPct < 0.2 ? 'warn' : 'good'}`}>
                  {c.isActive ? `+${distToLiqPct.toFixed(3)}%` : '—'}
                </td>
                <td>
                  {c.isActive ? (
                    <div style={{ width: 110, height: 8, background: 'var(--line)', borderRadius: 4, overflow: 'hidden', position: 'relative' }}>
                      <div style={{
                        height: '100%',
                        width: `${bufferPct}%`,
                        background: bufferPct < 30 ? 'var(--bad)' : bufferPct < 60 ? 'var(--warn)' : 'var(--good)',
                        transition: 'width 0.5s ease, background 0.5s ease',
                      }} />
                    </div>
                  ) : <span className="dim">—</span>}
                </td>
                <td className={`num ${timeLeftS < 30 ? 'warn' : ''}`}>
                  {c.isActive ? fmtTimeLeft(timeLeftS) : '—'}
                </td>
                <td>
                  {c.autoTradeEnabled
                    ? <span className={`pill ${MODE_PILL[c.autoTradeMode]}`}>auto · {c.autoTradeModeName}</span>
                    : <span className="dim">manual</span>}
                </td>
                <td><span className={statusCls}>{statusLabel}</span></td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="footnote">
        Polling every 3s · UI ticks every 1s for smooth countdown · Buffer = (spot − liqPrice) / (entry − liqPrice). Bar
        green &gt; 60%, amber 30–60%, red &lt; 30%. Liquidatable means a bot can call <code>liquidate()</code> right now —
        switch the autoMode or close the trade if you see it. Consecutive liquidations: {t.data.map(x => x.consecutiveLiquidations).join(' / ')}.
      </div>
    </div>
  )
}
