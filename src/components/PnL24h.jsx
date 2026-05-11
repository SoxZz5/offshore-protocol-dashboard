import { useMemo } from 'react'
import { useUser, usePool, useTransfers, useMissionHistory, useVault } from '../hooks/queries'
import { fmt } from '../lib/format'
import {
  ME, TRADE_INFLUENCE_COST,
  POOL, TRADE_ROUTER, CYCLE_REWARDS, FACTORY, DIRTY, USDM, INFLUENCE,
  SWAP_ROUTER, TAX_RECIPIENT, ZERO_ADDR, USER_COMPANIES,
} from '../lib/constants'
import { rateAt } from '../lib/yield'
import { usePoolHistory } from '../hooks/queries'

const WINDOW_MS = 24 * 60 * 60 * 1000

// Addresses that are part of the on-chain game economy. Transfers between the
// user and any of these are treated as in-game flows (kept in P&L). Transfers
// with anyone else are treated as external deposits/withdrawals and excluded
// from P&L.
const INTERNAL_ADDRESSES = new Set([
  POOL, TRADE_ROUTER, CYCLE_REWARDS, FACTORY,
  DIRTY, USDM, INFLUENCE,
  SWAP_ROUTER, TAX_RECIPIENT, ZERO_ADDR,
  ...USER_COMPANIES,
].map(a => a.toLowerCase()))

export default function PnL24h() {
  const user = useUser()
  const pool = usePool()
  const transfers = useTransfers()
  const missions = useMissionHistory()
  const vault = useVault()
  const poolHist = usePoolHistory()

  const view = useMemo(() => {
    if (!user.data || !pool.data || !transfers.data) return null
    const meL = ME.toLowerCase()
    const cycleRewardsL = CYCLE_REWARDS.toLowerCase()
    const now = Date.now()
    const cutoff = now - WINDOW_MS
    const spot = pool.data.spotRate || 0
    const swaps = poolHist.data || []

    // Sum 24h token deltas, splitting each into internal (kept in P&L) vs
    // external (deposits/withdrawals — excluded from P&L).
    const internal = { DIRTY: 0, USDM: 0, INFLUENCE: 0 }
    const external = { DIRTY: 0, USDM: 0, INFLUENCE: 0 }
    let usdmFromVault = 0
    let inflBurnedToVault = 0
    for (const t of transfers.data) {
      const ts = new Date(t.timestamp).getTime()
      if (ts < cutoff) continue
      const sym = t.token?.symbol
      if (!(sym in internal)) continue
      const amt = Number(BigInt(t.total.value)) / 1e18
      const fromL = (t.from?.hash || '').toLowerCase()
      const toL = (t.to?.hash || '').toLowerCase()
      const sign = fromL === meL ? -1 : 1
      // Counterparty = whichever side is not the user
      const counterparty = sign > 0 ? fromL : toL
      const isInternal = INTERNAL_ADDRESSES.has(counterparty)
      if (isInternal) internal[sym] += sign * amt
      else external[sym] += sign * amt
      // Detect USDM IN to user from CycleRewards (= vault claim)
      if (sym === 'USDM' && toL === meL && fromL === cycleRewardsL) {
        usdmFromVault += amt
      }
    }
    // Combined for visibility in the table (raw deltas)
    const deltas = {
      DIRTY: internal.DIRTY + external.DIRTY,
      USDM: internal.USDM + external.USDM,
      INFLUENCE: internal.INFLUENCE + external.INFLUENCE,
    }

    // Missions in window — partition by outcome
    const recent = (missions.data || []).filter(m => new Date(m.startedAt).getTime() >= cutoff)
    const wins24h = recent.filter(r => r.outcome === 'complete')
    const losses24h = recent.filter(r => r.outcome === 'liquidate')
    const active24h = recent.filter(r => r.outcome === 'active')
    const dirtyEarned24h = recent.reduce((a, r) => a + (r.reward || 0), 0)
    const inflLockedTotal24h = recent.filter(r => r.outcome !== 'active').reduce((a, r) => a + r.influence, 0)
    const inflRefunded24h = wins24h.reduce((a, r) => a + r.influenceRefunded, 0)
    inflBurnedToVault = losses24h.reduce((a, r) => a + r.influence, 0) // each liquidation routes the INFL amount to fundRewardPool

    // Per-mission USDM realized (using historical spot)
    const usdmRealized24h = recent.reduce((a, r) => {
      const ts = new Date(r.startedAt).getTime()
      const s = rateAt(ts, swaps, spot)
      return a + (r.reward || 0) * s
    }, 0)

    // INFLUENCE implied multiplier — same model as NetWorth, computed from observed lifetime stats.
    const allMissions = missions.data || []
    const lifetimeWins = allMissions.filter(r => r.outcome === 'complete').length
    const lifetimeLosses = allMissions.filter(r => r.outcome === 'liquidate').length
    const winRate = (lifetimeWins + lifetimeLosses) > 0 ? lifetimeWins / (lifetimeWins + lifetimeLosses) : 0.7
    const avgReward = lifetimeWins > 0 ? allMissions.filter(r => r.outcome === 'complete').reduce((a, r) => a + r.reward, 0) / lifetimeWins : 100
    const inflMultiplier = winRate < 1 ? (winRate / (1 - winRate)) * avgReward / TRADE_INFLUENCE_COST : 100

    // P&L only counts INTERNAL deltas (game economy). External flows are deposits/withdrawals.
    const dirtyUsdm = internal.DIRTY * spot
    const inflUsdm = internal.INFLUENCE * spot * inflMultiplier
    const usdmDelta = internal.USDM

    // External (deposits / withdrawals), valued in USDM eq, excluded from P&L
    const externalUsdmEq =
      external.USDM +
      external.DIRTY * spot +
      external.INFLUENCE * spot * inflMultiplier

    // Vault attribution split: positive USDM in from CycleRewards, negative implied from INFL liquidations contributed.
    const vaultInflContributedUsdm = -inflBurnedToVault * spot * inflMultiplier
    const vaultNet = usdmFromVault + vaultInflContributedUsdm

    // Total 24h Net P&L USDM (consistent with the lifetime model used in MissionHistory)
    const totalPnL = dirtyUsdm + inflUsdm + usdmDelta

    // Net worth %
    const netWorthNow = user.data.balances.USDM + user.data.balances.DIRTY * spot + user.data.balances.INFLUENCE * spot * inflMultiplier
    const pctOfNetWorth = netWorthNow > 0 ? (100 * totalPnL) / netWorthNow : 0

    // Vault cycle context (current cycle pool size for ratio)
    const cycleId = vault.data?.currentCycleId
    const currentCycle = (vault.data?.cycles || []).find(c => c.id === cycleId)

    return {
      deltas, internal, external, externalUsdmEq,
      dirtyUsdm, inflUsdm, usdmDelta, totalPnL, pctOfNetWorth,
      wins24h: wins24h.length, losses24h: losses24h.length, active24h: active24h.length,
      dirtyEarned24h, inflLockedTotal24h, inflRefunded24h, inflBurnedToVault,
      usdmFromVault, vaultInflContributedUsdm, vaultNet,
      usdmRealized24h, inflMultiplier, winRate, currentCycle,
    }
  }, [user.data, pool.data, transfers.data, missions.data, vault.data, poolHist.data])

  if (!view) {
    return <div className="card"><h2>24h P&amp;L</h2><div className="dim">Loading…</div></div>
  }

  const wlTotal = view.wins24h + view.losses24h
  const winPct24h = wlTotal > 0 ? (100 * view.wins24h) / wlTotal : 0
  const totalCls = view.totalPnL >= 0 ? 'good' : 'bad'
  const totalSign = view.totalPnL >= 0 ? '+' : ''

  return (
    <div className="card">
      <h2>24h P&amp;L — by asset · vault · companies</h2>

      <div className="row split2 nested">
        <div>
          <div className="dim small">24h Net P&amp;L (USDM equivalent)</div>
          <div className="big" style={{ fontSize: 36 }}>
            <span className={totalCls}>{totalSign}{fmt(view.totalPnL, 2)} <span className="dim small">USDM</span></span>
          </div>
          <div className={`med ${totalCls}`}>
            {view.pctOfNetWorth >= 0 ? '▲' : '▼'} {Math.abs(view.pctOfNetWorth).toFixed(2)}% of net worth
          </div>

          <div className="dim small mt8">Companies activity (last 24h)</div>
          <table>
            <tbody>
              <tr>
                <td className="dim">Missions</td>
                <td className="num">{view.wins24h + view.losses24h + view.active24h}</td>
              </tr>
              <tr>
                <td className="dim">Win / Loss</td>
                <td className="num"><span className="good">{view.wins24h}</span> / <span className="bad">{view.losses24h}</span> ({fmt(winPct24h, 1)}%)</td>
              </tr>
              <tr>
                <td className="dim">Active right now</td>
                <td className="num warn">{view.active24h}</td>
              </tr>
              <tr>
                <td className="dim">DIRTY harvested in 24h</td>
                <td className="num good">+{fmt(view.dirtyEarned24h, 0)} (≈ {fmt(view.usdmRealized24h, 2)} USDM @ historical spot)</td>
              </tr>
              <tr>
                <td className="dim">INFL net (refunded − locked)</td>
                <td className={`num ${view.inflRefunded24h - view.inflLockedTotal24h >= 0 ? 'good' : 'bad'}`}>
                  {fmt(view.inflRefunded24h - view.inflLockedTotal24h, 2)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div>
          <div className="dim small">Per-asset 24h breakdown</div>
          <table>
            <thead>
              <tr>
                <th>Asset</th>
                <th className="num">Δ raw</th>
                <th className="num">Δ in USDM</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><span className="pill ovd">DIRTY</span></td>
                <td className={`num ${view.deltas.DIRTY >= 0 ? 'good' : 'bad'}`}>
                  {view.deltas.DIRTY >= 0 ? '+' : ''}{fmt(view.deltas.DIRTY, 0)}
                </td>
                <td className={`num ${view.dirtyUsdm >= 0 ? 'good' : 'bad'}`}>
                  {view.dirtyUsdm >= 0 ? '+' : ''}{fmt(view.dirtyUsdm, 2)}
                </td>
                <td className="dim small">@ current spot</td>
              </tr>
              <tr>
                <td><span className="tag acc">USDM</span></td>
                <td className={`num ${view.deltas.USDM >= 0 ? 'good' : 'bad'}`}>
                  {view.deltas.USDM >= 0 ? '+' : ''}{fmt(view.deltas.USDM, 2)}
                </td>
                <td className={`num ${view.usdmDelta >= 0 ? 'good' : 'bad'}`}>
                  {view.usdmDelta >= 0 ? '+' : ''}{fmt(view.usdmDelta, 2)}
                </td>
                <td className="dim small">{view.usdmFromVault > 0 ? `${fmt(view.usdmFromVault, 2)} from vault` : 'sells / received'}</td>
              </tr>
              <tr>
                <td><span className="pill safe">INFL</span></td>
                <td className={`num ${view.deltas.INFLUENCE >= 0 ? 'good' : 'bad'}`}>
                  {view.deltas.INFLUENCE >= 0 ? '+' : ''}{fmt(view.deltas.INFLUENCE, 2)}
                </td>
                <td className={`num ${view.inflUsdm >= 0 ? 'good' : 'bad'}`}>
                  {view.inflUsdm >= 0 ? '+' : ''}{fmt(view.inflUsdm, 2)}
                </td>
                <td className="dim small">× implied {fmt(view.inflMultiplier, 1)} DIRTY-eq/INFL</td>
              </tr>
              <tr style={{ borderTop: '1px solid var(--line)' }}>
                <td><span className="tag warn">VAULT</span></td>
                <td className="num"><span className="good">+{fmt(view.usdmFromVault, 2)} USDM in</span> /{' '}<span className="bad">−{fmt(view.inflBurnedToVault, 2)} INFL out</span></td>
                <td className={`num ${view.vaultNet >= 0 ? 'good' : 'bad'}`}>
                  {view.vaultNet >= 0 ? '+' : ''}{fmt(view.vaultNet, 2)}
                </td>
                <td className="dim small">cycle #{view.currentCycle?.id || '—'}</td>
              </tr>
              <tr style={{ borderTop: '1px solid var(--line)' }}>
                <td><span className="tag dim">DEPOSITS</span></td>
                <td className="num dim small">
                  {view.external.USDM !== 0 && <>{view.external.USDM > 0 ? '+' : ''}{fmt(view.external.USDM, 2)} USDM </>}
                  {view.external.DIRTY !== 0 && <>{view.external.DIRTY > 0 ? '+' : ''}{fmt(view.external.DIRTY, 0)} DIRTY </>}
                  {view.external.INFLUENCE !== 0 && <>{view.external.INFLUENCE > 0 ? '+' : ''}{fmt(view.external.INFLUENCE, 2)} INFL</>}
                  {view.external.USDM === 0 && view.external.DIRTY === 0 && view.external.INFLUENCE === 0 && <>none</>}
                </td>
                <td className={`num dim`}>{view.externalUsdmEq >= 0 ? '+' : ''}{fmt(view.externalUsdmEq, 2)}</td>
                <td className="dim small">excluded from P&amp;L</td>
              </tr>
              <tr style={{ borderTop: '2px solid var(--acc)' }}>
                <td><b>TOTAL P&amp;L</b></td>
                <td colSpan={2} className={`num ${totalCls}`}>
                  <b>{totalSign}{fmt(view.totalPnL, 2)} USDM</b>
                </td>
                <td className="dim small">
                  in-game flows only
                </td>
              </tr>
            </tbody>
          </table>

          <div className="footnote">
            <b>Vault row</b> isolates the cycle-rewards economy: USDM IN counts USDM from
            <code> {CYCLE_REWARDS.slice(0, 8)}…</code> (cycle claims). INFL OUT = INFL liquidated in 24h
            ({view.losses24h} losses × ~{TRADE_INFLUENCE_COST} INFL each) — that INFL was forwarded to
            <code> fundRewardPool</code>.<br/>
            <b>DEPOSITS row</b> = transfers between your wallet and addresses outside the protocol whitelist
            (anything that's not the pool / TradeRouter / CycleRewards / Factory / your companies / token
            contracts / SwapRouter / tax recipient / 0x0). These are wallet top-ups or withdrawals to/from
            external addresses — they shift your balance but aren't earned in-game, so they're <b>excluded
            from TOTAL P&amp;L</b>.<br/>
            <b>TOTAL P&amp;L</b> = in-game flows only = DIRTY×spot + USDM + INFL×spot×multiplier (multiplier
            = {fmt(view.inflMultiplier, 1)} from your live win-rate {fmt(view.winRate * 100, 1)}%).
          </div>
        </div>
      </div>
    </div>
  )
}
