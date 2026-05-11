import { useMemo, useState } from 'react'
import { useMissionHistory, usePoolHistory, useVault, usePool } from '../hooks/queries'
import { fmt, fmtBig, shortAddr } from '../lib/format'
import { rateAt } from '../lib/yield'
import { MODE_NAMES, TRADE_INFLUENCE_COST } from '../lib/constants'

const MODE_PILL = { 0: 'ovd', 1: 'std', 2: 'safe' }
const OUTCOME_LABEL = {
  complete: { label: '✓ Complete', cls: 'good' },
  liquidate: { label: '✗ Liquidated', cls: 'bad' },
  active: { label: '⏵ Active', cls: 'warn' },
}

function fmtDuration(s) {
  if (!s) return '—'
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m${(s % 60).toString().padStart(2, '0')}s`
  return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60).toString().padStart(2, '0')}m`
}

export default function MissionHistory() {
  const m = useMissionHistory()
  const ph = usePoolHistory()
  const v = useVault()
  const p = usePool()
  const [filter, setFilter] = useState('all')
  const [modeFilter, setModeFilter] = useState('all')
  const [cycleFilter, setCycleFilter] = useState('all')

  const view = useMemo(() => {
    if (!m.data) return null
    const swaps = ph.data || []
    const cycles = v.data?.cycles || []
    const currentSpot = p.data?.spotRate || 0

    // Map mission timestamp → which cycle it falls in (largest startTime ≤ mission ts)
    const findCycleId = (tsIso) => {
      const tsSec = Math.floor(new Date(tsIso).getTime() / 1000)
      let bestId = null
      let bestStart = -1
      for (const c of cycles) {
        if (c.startTime <= tsSec && c.startTime > bestStart) {
          bestStart = c.startTime
          bestId = c.id
        }
      }
      return bestId
    }
    const cyclesById = Object.fromEntries(cycles.map(c => [c.id, c]))

    // INFL implied USDM value at moment t — simplified model:
    // 1 INFLUENCE buys you 1/COST trade-slot. If win-rate w, expected DIRTY produced = (w/(1-w)) × avgReward.
    // Use lifetime win-rate observed (stable enough across the window).
    const wins = m.data.filter(r => r.outcome === 'complete')
    const losses = m.data.filter(r => r.outcome === 'liquidate')
    const winRate = (wins.length + losses.length) > 0 ? wins.length / (wins.length + losses.length) : 0.7
    const avgReward = wins.length > 0 ? wins.reduce((a, r) => a + r.reward, 0) / wins.length : 100
    const inflMultiplier = winRate < 1 ? (winRate / (1 - winRate)) * avgReward / TRADE_INFLUENCE_COST : 100

    // Enrich each mission
    const enriched = m.data.map(r => {
      const tsMs = new Date(r.startedAt).getTime()
      const spotAtT = rateAt(tsMs, swaps, currentSpot)
      const dirtyUsdm = r.reward * spotAtT
      const inflDelta = r.outcome === 'complete' ? (r.influenceRefunded - r.influence)
                      : r.outcome === 'liquidate' ? -r.influence
                      : 0
      const inflUsdm = inflDelta * spotAtT * inflMultiplier
      const netUsdm = dirtyUsdm + inflUsdm
      const cycleId = findCycleId(r.startedAt)
      const cycle = cycleId != null ? cyclesById[cycleId] : null
      return { ...r, spotAtT, dirtyUsdm, inflDelta, inflUsdm, netUsdm, cycleId, cycle }
    })

    // Apply filters
    let rows = enriched
    if (filter === 'win') rows = rows.filter(r => r.outcome === 'complete')
    else if (filter === 'loss') rows = rows.filter(r => r.outcome === 'liquidate')
    else if (filter === 'active') rows = rows.filter(r => r.outcome === 'active')
    if (modeFilter !== 'all') rows = rows.filter(r => r.mode === Number(modeFilter))
    if (cycleFilter !== 'all') rows = rows.filter(r => r.cycleId === Number(cycleFilter))

    // Lifetime aggregates (over enriched, not filtered)
    const totalDirty = enriched.reduce((a, r) => a + r.reward, 0)
    const totalDirtyUsdm = enriched.reduce((a, r) => a + r.dirtyUsdm, 0)
    const totalInflLost = enriched.filter(r => r.outcome === 'liquidate').reduce((a, r) => a + r.influence, 0)
    const totalInflRefunded = enriched.filter(r => r.outcome === 'complete').reduce((a, r) => a + r.influenceRefunded, 0)
    const totalInflLocked = enriched.filter(r => r.outcome !== 'active').reduce((a, r) => a + r.influence, 0)
    const totalNetUsdm = enriched.reduce((a, r) => a + r.netUsdm, 0)

    // Per-mode breakdown with USDM realized
    const byMode = { 0: { w: 0, l: 0, dirty: 0, usdm: 0, netUsdm: 0 }, 1: { w: 0, l: 0, dirty: 0, usdm: 0, netUsdm: 0 }, 2: { w: 0, l: 0, dirty: 0, usdm: 0, netUsdm: 0 } }
    for (const r of enriched) {
      const b = byMode[r.mode]; if (!b) continue
      if (r.outcome === 'complete') b.w++
      else if (r.outcome === 'liquidate') b.l++
      b.dirty += r.reward
      b.usdm += r.dirtyUsdm
      b.netUsdm += r.netUsdm
    }

    // Per-cycle aggregation
    const byCycleMap = {}
    for (const r of enriched) {
      if (r.cycleId == null) continue
      const id = r.cycleId
      if (!byCycleMap[id]) byCycleMap[id] = {
        id, cycle: r.cycle,
        missions: 0, wins: 0, losses: 0,
        dirty: 0, usdmRealized: 0,
        inflLocked: 0, inflRefunded: 0,
        netUsdm: 0,
      }
      const b = byCycleMap[id]
      b.missions++
      if (r.outcome === 'complete') { b.wins++; b.inflRefunded += r.influenceRefunded }
      else if (r.outcome === 'liquidate') { b.losses++ }
      b.inflLocked += (r.outcome !== 'active' ? r.influence : 0)
      b.dirty += r.reward
      b.usdmRealized += r.dirtyUsdm
      b.netUsdm += r.netUsdm
    }
    const byCycle = Object.values(byCycleMap).sort((a, b) => b.id - a.id)

    return {
      rows, enriched,
      totalDirty, totalDirtyUsdm, totalInflLost, totalInflRefunded, totalInflLocked, totalNetUsdm,
      winRate, avgReward, inflMultiplier,
      byMode, byCycle, cycles,
    }
  }, [m.data, ph.data, v.data, p.data, filter, modeFilter, cycleFilter])

  if (!view) return <div className="card"><h2>Mission history</h2><div className="dim">Loading…</div></div>

  return (
    <div className="card">
      <h2>Mission history & profitability</h2>

      <div className="row split2 nested">
        <div>
          <div className="dim small">Lifetime — realized P&amp;L</div>
          <table>
            <tbody>
              <tr><td className="dim">Missions</td><td className="num">{view.enriched.length}</td></tr>
              <tr><td className="dim">DIRTY earned</td><td className="num">{fmt(view.totalDirty, 0)}</td></tr>
              <tr><td className="dim">DIRTY → USDM at trade time</td><td className="num good">{fmt(view.totalDirtyUsdm, 2)} USDM</td></tr>
              <tr><td className="dim">INFL locked total</td><td className="num">{fmt(view.totalInflLocked, 2)}</td></tr>
              <tr><td className="dim">INFL refunded (wins)</td><td className="num good">{fmt(view.totalInflRefunded, 2)}</td></tr>
              <tr><td className="dim">INFL net (refunded − locked)</td>
                <td className={`num ${view.totalInflRefunded - view.totalInflLocked >= 0 ? 'good' : 'bad'}`}>
                  {fmt(view.totalInflRefunded - view.totalInflLocked, 2)}
                </td>
              </tr>
              <tr><td className="dim"><b>Net P&amp;L (USDM)</b></td>
                <td className={`num ${view.totalNetUsdm >= 0 ? 'good' : 'bad'}`}>
                  <b>{view.totalNetUsdm >= 0 ? '+' : ''}{fmt(view.totalNetUsdm, 2)}</b>
                </td>
              </tr>
            </tbody>
          </table>
          <div className="footnote">
            Net P&amp;L = Σ(reward × spotAtMomentOfMission) + Σ(INFL Δ × spot × multiplier).<br/>
            INFL multiplier = (winRate / (1−winRate)) × avgReward / cost ≈ <b>{fmt(view.inflMultiplier, 1)}</b> DIRTY-equivalents per INFLUENCE.
          </div>
        </div>

        <div>
          <div className="dim small">Per-mode breakdown — DIRTY & USDM realized</div>
          <table>
            <thead>
              <tr><th>Mode</th><th className="num">W/L</th><th className="num">Win %</th><th className="num">DIRTY</th><th className="num">USDM realized</th><th className="num">Net P&amp;L</th></tr>
            </thead>
            <tbody>
              {[0, 1, 2].map(mode => {
                const b = view.byMode[mode]
                const total = b.w + b.l
                const wp = total > 0 ? (100 * b.w) / total : 0
                return (
                  <tr key={mode}>
                    <td><span className={`pill ${MODE_PILL[mode]}`}>{MODE_NAMES[mode]}</span></td>
                    <td className="num"><span className="good">{b.w}</span>/<span className="bad">{b.l}</span></td>
                    <td className={`num ${wp > 70 ? 'good' : wp > 50 ? 'warn' : 'bad'}`}>{fmt(wp, 1)}%</td>
                    <td className="num">{fmt(b.dirty, 0)}</td>
                    <td className="num">{fmt(b.usdm, 2)}</td>
                    <td className={`num ${b.netUsdm >= 0 ? 'good' : 'bad'}`}>{b.netUsdm >= 0 ? '+' : ''}{fmt(b.netUsdm, 2)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="dim small mt8">Per-cycle breakdown — your missions vs vault pool</div>
      <table>
        <thead>
          <tr>
            <th>Cycle</th><th>State</th>
            <th className="num">Vault pool</th><th className="num">Vault distributed</th><th className="num">Claim %</th>
            <th className="num">Your missions</th><th className="num">W/L</th>
            <th className="num">DIRTY</th><th className="num">USDM realized</th>
            <th className="num">INFL net</th><th className="num">Net P&amp;L</th>
          </tr>
        </thead>
        <tbody>
          {view.byCycle.map(b => {
            const claimPct = b.cycle?.totalRewards > 0 ? (100 * b.cycle.totalClaimed) / b.cycle.totalRewards : 0
            const inflNet = b.inflRefunded - b.inflLocked
            return (
              <tr key={b.id}>
                <td><b>#{b.id}</b></td>
                <td><span className={`tag ${b.cycle?.state === 'SETTLED' ? 'warn' : 'good'}`}>{b.cycle?.state || '?'}</span></td>
                <td className="num">{b.cycle ? fmt(b.cycle.rewardPool, 2) : '—'}</td>
                <td className="num">{b.cycle ? fmt(b.cycle.totalRewards, 2) : '—'}</td>
                <td className="num">{b.cycle?.totalRewards > 0 ? `${claimPct.toFixed(1)}%` : '—'}</td>
                <td className="num">{b.missions}</td>
                <td className="num"><span className="good">{b.wins}</span>/<span className="bad">{b.losses}</span></td>
                <td className="num">{fmt(b.dirty, 0)}</td>
                <td className="num">{fmt(b.usdmRealized, 2)}</td>
                <td className={`num ${inflNet >= 0 ? 'good' : 'bad'}`}>{inflNet >= 0 ? '+' : ''}{fmt(inflNet, 2)}</td>
                <td className={`num ${b.netUsdm >= 0 ? 'good' : 'bad'}`}><b>{b.netUsdm >= 0 ? '+' : ''}{fmt(b.netUsdm, 2)}</b></td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="footnote">
        Each row groups your missions by the vault cycle that was active when the mission started.
        "Vault pool" / "distributed" reflect the cycle's USDM reward pool. Your liquidations contributed
        INFL into that pool (via <code>handleLiquidation → fundRewardPool</code>) — so a positive Net P&amp;L
        on a cycle where you also lost INFL means your DIRTY harvest more than offset the cost.
      </div>

      <div className="tf-bar mt8">
        <div className="tf-buttons">
          {[['all', 'All'], ['win', '✓ Won'], ['loss', '✗ Lost'], ['active', '⏵ Active']].map(([id, lbl]) => (
            <button key={id} className={`tf-btn ${filter === id ? 'active' : ''}`} onClick={() => setFilter(id)}>{lbl}</button>
          ))}
        </div>
        <div className="tf-buttons">
          {[['all', 'All modes'], ['0', 'OVD'], ['1', 'STD'], ['2', 'SAFE']].map(([id, lbl]) => (
            <button key={id} className={`tf-btn ${modeFilter === id ? 'active' : ''}`} onClick={() => setModeFilter(id)}>{lbl}</button>
          ))}
        </div>
        <div className="tf-buttons">
          <button className={`tf-btn ${cycleFilter === 'all' ? 'active' : ''}`} onClick={() => setCycleFilter('all')}>All cycles</button>
          {view.byCycle.map(b => (
            <button key={b.id} className={`tf-btn ${cycleFilter === String(b.id) ? 'active' : ''}`} onClick={() => setCycleFilter(String(b.id))}>#{b.id}</button>
          ))}
        </div>
        <div className="tf-summary">
          <span className="tf-stat dim">Showing {view.rows.length} / {view.enriched.length}</span>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Started</th><th>Cycle</th><th>Company</th><th>Mode</th>
            <th className="num">Entry</th><th className="num">Liq</th><th className="num">Exit</th>
            <th className="num">DIRTY</th>
            <th className="num">Spot @ t</th>
            <th className="num">USDM realized</th>
            <th className="num">INFL Δ</th>
            <th className="num">Net P&amp;L</th>
            <th>Outcome</th><th>Tx</th>
          </tr>
        </thead>
        <tbody>
          {view.rows.slice(0, 100).map((r, i) => {
            const out = OUTCOME_LABEL[r.outcome]
            const startedDate = new Date(r.startedAt)
            return (
              <tr key={i}>
                <td>{startedDate.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                <td>{r.cycleId != null ? <b>#{r.cycleId}</b> : <span className="dim">—</span>}</td>
                <td><code>{shortAddr(r.company)}</code></td>
                <td><span className={`pill ${MODE_PILL[r.mode]}`}>{MODE_NAMES[r.mode]}</span></td>
                <td className="num">{r.entryPrice.toFixed(2)}</td>
                <td className="num dim">{r.liqPrice.toFixed(2)}</td>
                <td className="num">
                  {r.outcome === 'liquidate' ? <span className="bad">{r.exitPrice.toFixed(2)}</span>
                    : r.outcome === 'complete' ? <span className="good">held</span>
                    : <span className="dim">—</span>}
                </td>
                <td className={`num ${r.reward > 0 ? 'good' : 'dim'}`}>{r.reward > 0 ? `+${fmt(r.reward, 0)}` : '—'}</td>
                <td className="num dim">{r.spotAtT ? r.spotAtT.toFixed(5) : '—'}</td>
                <td className={`num ${r.dirtyUsdm > 0 ? 'good' : 'dim'}`}>{r.dirtyUsdm > 0 ? `+${fmt(r.dirtyUsdm, 2)}` : '—'}</td>
                <td className={`num ${r.inflDelta >= 0 ? 'good' : 'bad'}`}>
                  {r.inflDelta > 0 ? '+' : ''}{fmt(r.inflDelta, 2)}
                </td>
                <td className={`num ${r.netUsdm >= 0 ? 'good' : 'bad'}`}>
                  <b>{r.netUsdm >= 0 ? '+' : ''}{fmt(r.netUsdm, 2)}</b>
                </td>
                <td><span className={out.cls}>{out.label}</span></td>
                <td>
                  <a className="acc" target="_blank" rel="noreferrer"
                    href={`https://megaeth.blockscout.com/tx/${r.exitTx || r.startTx}`}>↗</a>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <div className="footnote">
        <b>Spot @ t</b> = pool spot rate (USDM/DIRTY) at the moment the mission started, binary-searched in
        <code> usePoolHistory</code>'s Swap event stream. <b>USDM realized</b> = DIRTY × Spot @ t — what your
        rewards were actually worth at the moment, not at current price. <b>INFL Δ</b> = refunded − locked
        (wins ≈ 0, losses = −cost). <b>Net P&amp;L</b> includes the implied USDM value of the INFL Δ using your
        observed lifetime win-rate ({fmt(view.winRate * 100, 1)}%).
      </div>
    </div>
  )
}
