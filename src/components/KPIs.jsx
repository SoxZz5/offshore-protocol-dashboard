import { useUser, usePool, useCompanies } from '../hooks/queries'
import { fmt } from '../lib/format'
import { TRADE_INFLUENCE_COST, XP_FOR_LEVEL2 } from '../lib/constants'

function Card({ label, value, sub }) {
  return (
    <div className="card kpi-card">
      <h2>{label}</h2>
      <div className="v">{value}</div>
      <div className="sub">{sub}</div>
    </div>
  )
}

export default function KPIs() {
  const user = useUser()
  const pool = usePool()
  const companies = useCompanies()
  const u = user.data
  const p = pool.data
  const c = companies.data

  const dirtyValueInUsdm = u && p ? u.balances.DIRTY * p.spotRate : 0
  const xpProgress = u && u.level === 1 ? `${fmt(u.xp, 0)} / ${fmt(XP_FOR_LEVEL2, 0)} (${fmt(100 * u.xp / XP_FOR_LEVEL2, 1)}%)` : `${fmt(u?.xp || 0, 0)} XP`
  const totalDenom = c ? c.totals.completed + c.totals.liquidated : 0
  const winPct = totalDenom > 0 ? (100 * c.totals.completed / totalDenom).toFixed(1) + '%' : '—'

  return (
    <div className="row kpi">
      <Card label="Level" value={u ? `L${u.level}` : '—'} sub={xpProgress} />
      <Card label="USDM" value={u ? fmt(u.balances.USDM, 2) : '—'} sub={u ? `≈ $${fmt(u.balances.USDM, 2)}` : ''} />
      <Card label="DIRTY" value={u ? fmt(u.balances.DIRTY, 0) : '—'} sub={`≈ ${fmt(dirtyValueInUsdm, 2)} USDM @ spot`} />
      <Card label="INFLUENCE" value={u ? fmt(u.balances.INFLUENCE, 2) : '—'} sub={u ? `${fmt(u.balances.INFLUENCE / TRADE_INFLUENCE_COST, 0)} trades in reserve` : ''} />
      <Card label="Companies" value={u?.companiesDeployed ?? '—'} sub={c ? `${c.totals.started} trades total` : ''} />
      <Card label="Win rate" value={winPct} sub={c ? `${c.totals.completed}W / ${c.totals.liquidated}L` : '—'} />
    </div>
  )
}
