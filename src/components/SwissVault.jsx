import { useMemo } from 'react'
import { Bar } from 'react-chartjs-2'
import { useVault } from '../hooks/queries'
import { fmt, fmtBig } from '../lib/format'

const STATE_BADGES = {
  IDLE: { cls: 'dim', label: 'IDLE' },
  ACTIVE: { cls: 'good', label: 'ACTIVE' },
  SETTLED: { cls: 'warn', label: 'SETTLED — claim window' },
  UNKNOWN: { cls: 'dim', label: '?' },
}

function fmtCountdown(s) {
  if (s <= 0) return 'overdue'
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  return h > 0 ? `${h}h${m.toString().padStart(2, '0')}m` : `${m}m${sec.toString().padStart(2, '0')}s`
}

export default function SwissVault() {
  const v = useVault()

  const view = useMemo(() => {
    if (!v.data) return null
    const { currentCycleId, cycles, pendingNext, medianDuration } = v.data
    const cur = cycles.find(c => c.id === currentCycleId)
    const settled = cycles.filter(c => c.state === 'SETTLED')
    const totalDistributed = settled.reduce((a, c) => a + c.totalClaimed, 0)
    const avgClaimRate = settled.length > 0
      ? settled.reduce((a, c) => a + (c.totalRewards > 0 ? c.totalClaimed / c.totalRewards : 0), 0) / settled.length
      : 0

    let nextCycleEtaSec = null
    if (cur && medianDuration > 0) {
      const elapsed = Math.floor(Date.now() / 1000) - cur.startTime
      nextCycleEtaSec = Math.max(0, medianDuration - elapsed)
    }
    return { currentCycleId, cur, cycles, pendingNext, medianDuration, totalDistributed, avgClaimRate, settled, nextCycleEtaSec }
  }, [v.data])

  if (!view) {
    return <div className="card"><h2>Swiss Vault (CycleRewards)</h2><div className="dim">Loading…</div></div>
  }

  const { currentCycleId, cur, cycles, pendingNext, medianDuration, totalDistributed, avgClaimRate, nextCycleEtaSec } = view
  const stateBadge = STATE_BADGES[cur?.state] || STATE_BADGES.UNKNOWN

  return (
    <div className="card">
      <h2>Swiss Vault — CycleRewards</h2>

      <div className="row split2 nested">
        <div>
          <div className="dim small">Current cycle</div>
          <div className="big">
            #{currentCycleId} <span className={`tag ${stateBadge.cls}`}>{stateBadge.label}</span>
          </div>

          <div className="dim small mt8">Cycle pool</div>
          <div className="med">
            <b>{fmt(cur?.rewardPool || 0, 2)}</b> USDM seeded
          </div>
          <div className="med">
            {cur?.state === 'SETTLED' ? <>
              Distributed: <b>{fmt(cur.totalRewards, 2)}</b> USDM (treasury fee {fmt(cur.treasuryFee, 2)})<br/>
              Already claimed: <b>{fmt(cur.totalClaimed, 2)}</b> USDM ({cur.totalRewards > 0 ? ((100 * cur.totalClaimed) / cur.totalRewards).toFixed(1) : '—'}%)
              {cur.userClaimed && <span className="good"> · ✓ you've claimed</span>}
              {!cur.userClaimed && <span className="warn"> · you have NOT claimed yet</span>}
            </> : null}
          </div>

          {nextCycleEtaSec !== null && cur?.state === 'ACTIVE' && (
            <>
              <div className="dim small mt8">Next cycle finalize in (median {Math.floor(medianDuration / 3600)}h cycle)</div>
              <div className="big" style={{ fontSize: 22 }}>{fmtCountdown(nextCycleEtaSec)}</div>
              <div className="footnote">Late-cycle is when leaderboard ranking is most informative — no more time for rivals to leapfrog.</div>
            </>
          )}

          <div className="dim small mt8">Pending pool for cycle #{currentCycleId + 1}</div>
          <div className="med">{fmt(pendingNext, 2)} USDM (already accumulated from in-progress liquidations)</div>
        </div>

        <div>
          <div className="dim small">Recent cycles — pool size & claim rate</div>
          <div style={{ height: 220 }}>
            <Bar
              data={{
                labels: cycles.map(c => `#${c.id}`),
                datasets: [
                  { label: 'Pool USDM', data: cycles.map(c => c.rewardPool), backgroundColor: 'rgba(88,166,255,0.6)', yAxisID: 'y1' },
                  { label: 'Claimed USDM', data: cycles.map(c => c.totalClaimed), backgroundColor: 'rgba(63,185,80,0.7)', yAxisID: 'y1' },
                ],
              }}
              options={{
                responsive: true, maintainAspectRatio: false,
                plugins: { legend: { labels: { color: '#7e8b99', font: { size: 11 } } } },
                scales: {
                  x: { ticks: { color: '#7e8b99' }, grid: { color: '#1f2832' } },
                  y1: { ticks: { color: '#7e8b99' }, grid: { color: '#1f2832' } },
                },
              }}
            />
          </div>

          <div className="dim small mt8">Lifetime stats (visible cycles)</div>
          <table>
            <tbody>
              <tr><td className="dim">Cycles tracked</td><td className="num">{cycles.length}</td></tr>
              <tr><td className="dim">Total USDM distributed</td><td className="num">{fmt(totalDistributed, 2)}</td></tr>
              <tr><td className="dim">Avg claim rate</td><td className="num">{(100 * avgClaimRate).toFixed(1)}%</td></tr>
              <tr><td className="dim">Median cycle duration</td><td className="num">{(medianDuration / 3600).toFixed(1)}h</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="dim small mt8">Per-cycle claim status</div>
      <table>
        <thead>
          <tr>
            <th>#</th><th>State</th><th className="num">Pool</th><th className="num">Distributed</th>
            <th className="num">Claimed</th><th className="num">Claim %</th><th>Your status</th>
          </tr>
        </thead>
        <tbody>
          {cycles.slice().reverse().map(c => {
            const claimPct = c.totalRewards > 0 ? (100 * c.totalClaimed) / c.totalRewards : 0
            return (
              <tr key={c.id}>
                <td><b>#{c.id}</b></td>
                <td><span className={`tag ${STATE_BADGES[c.state]?.cls || 'dim'}`}>{c.state}</span></td>
                <td className="num">{fmt(c.rewardPool, 2)}</td>
                <td className="num">{fmt(c.totalRewards, 2)}</td>
                <td className="num">{fmt(c.totalClaimed, 2)}</td>
                <td className={`num ${claimPct > 90 ? 'good' : claimPct > 50 ? 'warn' : 'dim'}`}>{claimPct.toFixed(1)}%</td>
                <td>
                  {c.state === 'SETTLED' && c.merkleSet
                    ? (c.userClaimed
                      ? <span className="good">✓ claimed</span>
                      : <span className="warn">⚠ unclaimed — check merkle proof</span>)
                    : <span className="dim">—</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <div className="footnote">
        Distribution is via off-chain merkle leaves: the keeper publishes a merkleRoot at <code>finalizeCycle</code>,
        and you claim with <code>claim(cycleId, amount, proof[])</code>. The Offshore frontend computes your proof
        from a leaderboard (probably XP-weighted). If a settled cycle shows "unclaimed", visit the dApp's claim page
        before treasuryFee gets re-routed on void cycles. Treasury cap = 10% (MAX_TREASURY_FEE_BPS = 1000 in source).
      </div>
    </div>
  )
}
