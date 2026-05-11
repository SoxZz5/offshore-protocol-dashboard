import { useCompanies } from '../hooks/queries'
import { REWARD_BY_LOC, TIER_BY_LOC } from '../lib/constants'
import { fmt, shortAddr } from '../lib/format'

export default function Companies() {
  const c = useCompanies()
  if (!c.data) {
    return <div className="card"><h2>Companies</h2><div className="dim">Loading…</div></div>
  }
  return (
    <div className="row">
      <div className="card">
        <h2>Companies — yield, win rate, mode mix</h2>
        <table>
          <thead>
            <tr>
              <th>#</th><th>Address</th><th>Loc</th><th>Tier</th><th className="num">Reward/cycle</th>
              <th className="num">Started</th><th className="num">Done</th><th className="num">Liq</th>
              <th className="num">Win %</th><th>Mode mix (OVD/STD/SAFE)</th><th className="num">Est. earned</th>
            </tr>
          </thead>
          <tbody>
            {c.data.companies.map((s, i) => {
              const tier = TIER_BY_LOC[s.locationId] ?? '?'
              const reward = REWARD_BY_LOC[s.locationId] ?? 0
              const denom = s.completed + s.liquidated
              const winPct = denom > 0 ? (100 * s.completed) / denom : 0
              const earned = s.completed * reward
              return (
                <tr key={s.address}>
                  <td>{i + 1}</td>
                  <td><code>{shortAddr(s.address)}</code></td>
                  <td>{s.locationId}</td>
                  <td>T{tier}</td>
                  <td className="num">{reward}</td>
                  <td className="num">{s.started}</td>
                  <td className="num good">{s.completed}</td>
                  <td className="num bad">{s.liquidated}</td>
                  <td className="num">
                    {fmt(winPct, 1)}%
                    <span
                      className="win-bar"
                      style={{ width: `${winPct / 2}px`, background: winPct > 70 ? 'var(--good)' : winPct > 50 ? 'var(--warn)' : 'var(--bad)' }}
                    />
                  </td>
                  <td>
                    <span className="pill ovd">{s.byMode[0] || 0}</span>{' '}
                    <span className="pill std">{s.byMode[1] || 0}</span>{' '}
                    <span className="pill safe">{s.byMode[2] || 0}</span>
                  </td>
                  <td className="num">{fmt(earned, 0)} DIRTY</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="footnote">
          Win % = completed / (completed + liquidated). "Est. earned" = completed × tier reward (excludes partial liq payouts).
          OVD = OVERDRIVE (5min, 0.039% buffer, all-or-nothing). STD = STANDARD (30min, 0.176%). SAFE = SAFE (90min, 0.518%, partial on liq).
        </div>
      </div>
    </div>
  )
}
