import { useMemo } from 'react'
import {
  useUser, usePool, useOracle, useVault,
  useActiveTrades, useMissionHistory,
} from '../hooks/queries'
import { fmt, fmtBig, shortAddr } from '../lib/format'
import { TRADE_INFLUENCE_COST, USDM_FOR_LEVEL2, XP_FOR_LEVEL2 } from '../lib/constants'

const PRIORITY = {
  urgent:      { rank: 0, label: 'URGENT',      cls: 'urgent' },
  important:   { rank: 1, label: 'IMPORTANT',   cls: 'important' },
  opportunity: { rank: 2, label: 'OPPORTUNITY', cls: 'opportunity' },
  maintenance: { rank: 3, label: 'MAINTENANCE', cls: 'maintenance' },
}

export default function Playbook() {
  const user = useUser()
  const pool = usePool()
  const oracle = useOracle()
  const vault = useVault()
  const trades = useActiveTrades()
  const missions = useMissionHistory()

  const actions = useMemo(() => {
    const list = []
    if (!user.data || !pool.data || !oracle.data) return list

    const u = user.data
    const p = pool.data
    const o = oracle.data
    const oracleAgeS = (Date.now() - o.updatedAtMs) / 1000
    const t = trades.data || []
    const v = vault.data
    const allMissions = missions.data || []

    // ---------------- URGENT ----------------

    // Active mission liquidatable right now
    for (const c of t) {
      if (c.isActive && o.priceUsd > 0 && o.priceUsd < c.liqPrice) {
        list.push({
          priority: 'urgent',
          icon: '⚠',
          title: `Mission ${shortAddr(c.address)} is LIQUIDATABLE`,
          why: `Spot ${o.priceUsd.toFixed(2)} < liq ${c.liqPrice.toFixed(2)} — any keeper can liquidate now`,
          action: c.autoTradeEnabled
            ? 'Call disableAutoTrade() on this company before the keeper bot fires'
            : 'Wait — partial reward will pay out for STD/SAFE, zero for OVD',
        })
      }
    }

    // Pool USDM critically low
    if (p.usdmReserve < 5000) {
      list.push({
        priority: 'urgent',
        icon: '🚨',
        title: 'Pool USDM critically low',
        why: `Only ${fmtBig(p.usdmReserve)} USDM available — large sells will slip badly`,
        action: `Sell DIRTY now in 100-200 chunks before MM dries up. Walk away from sells > 300.`,
      })
    }

    // Unclaimed settled cycles with merkle root
    for (const c of v?.cycles || []) {
      if (c.state === 'SETTLED' && c.merkleSet && !c.userClaimed) {
        list.push({
          priority: 'urgent',
          icon: '🎁',
          title: `Cycle #${c.id} reward UNCLAIMED`,
          why: `Pool ${fmt(c.totalRewards, 2)} USDM was distributed, your merkle leaf is waiting`,
          action: 'Open offshoreprotocol.fun → Vault → Claim cycle #' + c.id,
        })
      }
    }

    // ---------------- IMPORTANT ----------------

    // INFL low
    const infl = u.balances.INFLUENCE
    const tradesInReserve = Math.floor(infl / TRADE_INFLUENCE_COST)
    if (infl < 30) {
      list.push({
        priority: 'important',
        icon: '⚡',
        title: 'INFLUENCE running low',
        why: `${fmt(infl, 2)} INFL = only ~${tradesInReserve} trades in reserve`,
        action: 'Claim Generator rewards (claimRewards on your Generator) or sell DIRTY to top up via gameplay',
      })
    }

    // Need USDM for level-up
    if (u.level === 1 && u.xp > 60000 && u.balances.USDM < USDM_FOR_LEVEL2) {
      const dirtyNeeded = p.spotRate > 0 ? (USDM_FOR_LEVEL2 - u.balances.USDM) / p.spotRate : 0
      list.push({
        priority: 'important',
        icon: '⬆',
        title: 'Sell DIRTY to fund level-up',
        why: `${fmt(u.balances.USDM, 2)} USDM, need ${USDM_FOR_LEVEL2} for L2; you're at ${fmt(u.xp, 0)}/${fmt(XP_FOR_LEVEL2, 0)} XP (${fmt(100 * u.xp / XP_FOR_LEVEL2, 1)}%)`,
        action: `Sell ~${fmt(dirtyNeeded, 0)} DIRTY at spot ${p.spotRate.toFixed(5)} USDM/DIRTY`,
      })
    }

    // OVD recent WR below break-even with active OVD
    const recent = allMissions.slice(0, 20).filter(m => m.mode === 0)
    const recentW = recent.filter(m => m.outcome === 'complete').length
    const recentL = recent.filter(m => m.outcome === 'liquidate').length
    const recentOvdWR = (recentW + recentL) > 0 ? recentW / (recentW + recentL) : 0
    const anyOvdActive = t.some(c => c.isActive && c.mode === 0)
    const anyOvdAuto = t.some(c => c.autoTradeEnabled && c.autoTradeMode === 0)
    if ((anyOvdActive || anyOvdAuto) && recentOvdWR < 0.643 && (recentW + recentL) >= 5) {
      list.push({
        priority: 'important',
        icon: '📉',
        title: 'OVERDRIVE win-rate below break-even',
        why: `Last 20 OVD: ${recentW}W/${recentL}L = ${(recentOvdWR * 100).toFixed(0)}% (need 64.3% to be net positive)`,
        action: 'Switch active autoTrade modes to SAFE (mode 2) until conditions improve or oracle freezes',
      })
    }

    // ---------------- OPPORTUNITY ----------------

    // Oracle frozen → OVERDRIVE window
    if (oracleAgeS > 60) {
      list.push({
        priority: 'opportunity',
        icon: '🟢',
        title: 'OVERDRIVE window OPEN',
        why: `Oracle frozen ${(oracleAgeS / 60).toFixed(1)}min — on-chain ETH price hasn't moved, so liquidation is impossible`,
        action: 'enableAutoTrade(0) on all 3 companies for OVD bursts. Watch oracle freshness — kill OVD as soon as the next push lands.',
      })
    }

    // Level-up ready
    if (u.level === 1 && u.xp >= XP_FOR_LEVEL2 && u.balances.USDM >= USDM_FOR_LEVEL2) {
      list.push({
        priority: 'opportunity',
        icon: '⬆',
        title: 'L2 LEVEL-UP READY',
        why: `XP ${fmt(u.xp, 0)}/${fmt(XP_FOR_LEVEL2, 0)} ✓ · USDM ${fmt(u.balances.USDM, 2)}/${USDM_FOR_LEVEL2} ✓`,
        action: 'Call levelUp() on Factory NOW — unlocks 3 Tier-2 locations (+15% reward per trade)',
      })
    }

    // DIRTY batch sell window
    if (u.balances.DIRTY > 200 && p.usdmReserve > 20000) {
      const sellSize = Math.min(300, Math.floor(u.balances.DIRTY * 0.5))
      list.push({
        priority: 'opportunity',
        icon: '💰',
        title: 'Favorable DIRTY → USDM window',
        why: `${fmt(u.balances.DIRTY, 0)} DIRTY ready, pool USDM healthy at ${fmtBig(p.usdmReserve)}`,
        action: `Sell ~${sellSize} DIRTY (yields ≈ ${fmt(sellSize * p.spotRate * 0.99, 2)} USDM after 1% sell tax)`,
      })
    }

    // Cycle finalize imminent
    const cur = (v?.cycles || []).find(c => c.id === v?.currentCycleId)
    if (cur && cur.state === 'ACTIVE' && v?.medianDuration > 0) {
      const elapsed = Math.floor(Date.now() / 1000) - cur.startTime
      const remaining = v.medianDuration - elapsed
      if (remaining > 0 && remaining < 1800) {
        list.push({
          priority: 'opportunity',
          icon: '⏱',
          title: `Cycle #${cur.id} finalize in ~${Math.floor(remaining / 60)}min`,
          why: 'Last 30min of cycle — your remaining wins compound your leaderboard share',
          action: 'Maintain SAFE auto on all 3 — let them complete one more cycle each before settle',
        })
      }
    }

    // ---------------- MAINTENANCE ----------------

    // Idle companies without autoTrade
    const idle = t.filter(c => !c.isActive && !c.autoTradeEnabled && c.cooldownEnd <= Math.floor(Date.now() / 1000))
    if (idle.length > 0 && infl > 30) {
      list.push({
        priority: 'maintenance',
        icon: '⚙',
        title: `${idle.length} compan${idle.length > 1 ? 'ies are' : 'y is'} idle`,
        why: idle.map(c => shortAddr(c.address)).join(', ') + ' — no active trade, autoTrade off',
        action: 'enableAutoTrade(2) on each — SAFE is your highest-EV default mode',
      })
    }

    // OVD auto enabled but conditions unfavorable (oracle recently pushed)
    if (oracleAgeS < 30 && oracleAgeS > 0 && anyOvdAuto) {
      list.push({
        priority: 'maintenance',
        icon: '🛑',
        title: 'OVERDRIVE auto running, but oracle is fresh',
        why: `Oracle pushed ${oracleAgeS.toFixed(0)}s ago — next push could land mid-trade and liquidate`,
        action: 'Disable OVD auto, switch to SAFE until oracle stabilizes again (>60s frozen)',
      })
    }

    // Sort by priority then maintain insertion order within each tier
    return list.sort((a, b) => PRIORITY[a.priority].rank - PRIORITY[b.priority].rank)
  }, [user.data, pool.data, oracle.data, vault.data, trades.data, missions.data])

  if (!user.data) {
    return <div className="card"><h2>Decision tree</h2><div className="dim">Loading…</div></div>
  }

  const counts = actions.reduce((a, x) => (a[x.priority] = (a[x.priority] || 0) + 1, a), {})

  return (
    <div className="card">
      <h2>
        Decision tree — what to do right now
        {actions.length > 0 && (
          <span className="action-summary">
            {counts.urgent > 0 && <span className="tag urgent">{counts.urgent} URGENT</span>}
            {counts.important > 0 && <span className="tag important">{counts.important} important</span>}
            {counts.opportunity > 0 && <span className="tag opportunity">{counts.opportunity} opportunity</span>}
            {counts.maintenance > 0 && <span className="tag maintenance">{counts.maintenance} maintenance</span>}
          </span>
        )}
      </h2>
      {actions.length === 0 ? (
        <div className="dim">
          ✓ All clear — your 3 companies are running, no urgent or opportunity signals. Default state: SAFE auto on all 3, watch for OVD windows when oracle freezes &gt;60s.
        </div>
      ) : (
        <div className="actions">
          {actions.map((a, i) => (
            <div key={i} className={`action action-${a.priority}`}>
              <div className="action-icon">{a.icon}</div>
              <div className="action-body">
                <div className="action-row1">
                  <span className="action-title">{a.title}</span>
                  <span className={`tag ${PRIORITY[a.priority].cls}`}>{PRIORITY[a.priority].label}</span>
                </div>
                <div className="action-why">{a.why}</div>
                <div className="action-do">→ {a.action}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="footnote">
        Re-evaluated every poll cycle. Rules are derived from your live stats: lifetime
        win-rate, oracle freshness, pool depth, vault cycle state, INFLUENCE balance, and
        active mission states. Edit thresholds in <code>Playbook.jsx</code>.
      </div>
    </div>
  )
}
