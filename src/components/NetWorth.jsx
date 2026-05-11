import { useMemo } from 'react'
import { Line, Doughnut } from 'react-chartjs-2'
import { useUser, usePool, useCompanies, useTransfers, usePoolHistory, useOracle, useTaxes } from '../hooks/queries'
import {
  netWorthSeries, rollingYields, influenceImpliedValue,
  avgRewardFromCompanies, theoreticalMaxYield, classifyRegime,
} from '../lib/yield'
import { fmt, fmtBig } from '../lib/format'

const REGIME_LABELS = {
  accumulate: { label: 'ACCUMULATE', cls: 'good', emoji: '↑' },
  distribute: { label: 'DISTRIBUTE', cls: 'bad', emoji: '↓' },
  defense: { label: 'DEFENSE', cls: 'warn', emoji: '⏸' },
  neutral: { label: 'NEUTRAL', cls: 'dim', emoji: '~' },
  unknown: { label: 'UNKNOWN', cls: 'dim', emoji: '?' },
}

export default function NetWorth() {
  const user = useUser()
  const pool = usePool()
  const companies = useCompanies()
  const transfers = useTransfers()
  const poolHist = usePoolHistory()
  const oracle = useOracle()
  const taxes = useTaxes()

  const view = useMemo(() => {
    if (!user.data || !pool.data) return null
    const spot = pool.data.spotRate
    const totalDenom = (companies.data?.totals.completed || 0) + (companies.data?.totals.liquidated || 0)
    const winRate = totalDenom > 0 ? companies.data.totals.completed / totalDenom : 0.7
    const avgReward = avgRewardFromCompanies(companies.data?.companies)
    const inflVal = influenceImpliedValue(spot, avgReward, winRate)

    const series = netWorthSeries({
      transfers: transfers.data,
      swaps: poolHist.data,
      currentSpot: spot,
      influenceValue: isFinite(inflVal) ? inflVal : 0,
    })

    const yields = rollingYields(series)

    const usdm = user.data.balances.USDM
    const dirty = user.data.balances.DIRTY
    const influence = user.data.balances.INFLUENCE

    const usdmEq = {
      USDM: usdm,
      DIRTY: dirty * spot,
      INFLUENCE: influence * (isFinite(inflVal) ? inflVal : 0),
    }
    const total = usdmEq.USDM + usdmEq.DIRTY + usdmEq.INFLUENCE

    const oracleAgeS = oracle.data ? (Date.now() - oracle.data.updatedAtMs) / 1000 : null
    const regime = classifyRegime({
      poolHistory: poolHist.data,
      oracleAgeS,
      buyTaxBps: taxes.data?.buyTaxBps,
      sellTaxBps: taxes.data?.sellTaxBps,
    })

    const maxYield = theoreticalMaxYield({ companies: companies.data?.companies, spot })

    return { series, yields, usdmEq, total, winRate, avgReward, inflVal, regime, maxYield, spot }
  }, [user.data, pool.data, companies.data, transfers.data, poolHist.data, oracle.data, taxes.data])

  if (!view) {
    return <div className="card"><h2>Net Worth & Yield</h2><div className="dim">Loading…</div></div>
  }

  const reg = REGIME_LABELS[view.regime.regime] || REGIME_LABELS.unknown
  const lastY1h = view.yields[0]
  const lastY24h = view.yields[1]
  const lastY7d = view.yields[2]

  return (
    <div className="card">
      <h2>Net Worth & Yield (USDM equivalent)</h2>

      <div className="row split2 nested">
        <div>
          <div className="dim small">Total net worth</div>
          <div className="big" style={{ fontSize: 30 }}>{fmt(view.total, 2)} <span className="dim small">USDM</span></div>
          <div className="dim small mt8">Decomposition</div>
          <div style={{ height: 180, position: 'relative' }}>
            <Doughnut
              data={{
                labels: ['USDM cash', 'DIRTY @ spot', 'INFLUENCE @ implied value'],
                datasets: [{
                  data: [view.usdmEq.USDM, view.usdmEq.DIRTY, view.usdmEq.INFLUENCE],
                  backgroundColor: ['#58a6ff', '#daa450', '#3fb950'],
                  borderColor: '#0b0f15', borderWidth: 2,
                }]
              }}
              options={{
                responsive: true, maintainAspectRatio: false, cutout: '62%',
                plugins: {
                  legend: { position: 'bottom', labels: { color: '#7e8b99', font: { size: 11 }, boxWidth: 10 } },
                  tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${ctx.raw.toFixed(2)} USDM (${(100 * ctx.raw / view.total).toFixed(1)}%)` } }
                }
              }}
            />
          </div>
          <div className="footnote">
            INFLUENCE valued at <b>{isFinite(view.inflVal) ? view.inflVal.toFixed(4) : '∞'}</b> USDM each — derived from your win-rate <b>{(view.winRate * 100).toFixed(1)}%</b>, avg reward <b>{view.avgReward.toFixed(0)} DIRTY</b>, spot <b>{view.spot.toFixed(5)}</b> USDM/DIRTY.
          </div>
        </div>

        <div>
          <div className="dim small">Strategy regime</div>
          <div className={`signal ${reg.cls}`} style={{ fontSize: 22 }}>{reg.emoji} {reg.label}</div>
          <div className="dim small">{view.regime.why}</div>

          <div className="dim small mt8">Rolling yields</div>
          <table style={{ marginTop: 4 }}>
            <thead>
              <tr><th>Window</th><th className="num">Δ USDM</th><th className="num">USDM/h</th><th className="num">% net worth</th></tr>
            </thead>
            <tbody>
              {[['1h', lastY1h], ['24h', lastY24h], ['7d', lastY7d]].map(([label, y]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td className={`num ${y.deltaUsdm >= 0 ? 'good' : 'bad'}`}>{y.deltaUsdm >= 0 ? '+' : ''}{fmt(y.deltaUsdm, 2)}</td>
                  <td className={`num ${y.perHour >= 0 ? 'good' : 'bad'}`}>{y.perHour >= 0 ? '+' : ''}{fmt(y.perHour, 2)}</td>
                  <td className={`num ${y.pct >= 0 ? 'good' : 'bad'}`}>{y.pct >= 0 ? '+' : ''}{fmt(y.pct, 2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="dim small mt8">Theoretical ceiling</div>
          <div className="med">Max yield @ 100% OVD, current locations: <b>{fmt(view.maxYield, 2)}</b> USDM/h</div>
          <div className="footnote">
            Your actual 1h yield ({fmt(lastY1h.perHour, 2)} USDM/h) is{' '}
            <b className={view.maxYield > 0 && lastY1h.perHour / view.maxYield > 0.5 ? 'good' : 'warn'}>
              {view.maxYield > 0 ? ((100 * lastY1h.perHour) / view.maxYield).toFixed(0) : '—'}%
            </b>{' '}of theoretical max — gap = liquidations + OVD downtime + lower modes.
          </div>
        </div>
      </div>

      <div className="dim small mt8">Net worth over time (reconstructed from on-chain transfers + historical pool spot)</div>
      <div className="chart" style={{ height: 220 }}>
        <Line
          data={{
            datasets: [{
              label: 'Net worth (USDM eq.)',
              data: view.series.map(s => ({ x: s.ts, y: s.netWorth })),
              borderColor: '#58a6ff', backgroundColor: 'rgba(88,166,255,0.1)', fill: true, tension: 0.2, pointRadius: 0,
            }]
          }}
          options={{
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { labels: { color: '#7e8b99', font: { size: 11 } } } },
            scales: {
              x: { type: 'time', time: { unit: 'hour' }, ticks: { color: '#7e8b99', maxTicksLimit: 8, font: { size: 10 } }, grid: { color: '#1f2832' } },
              y: { ticks: { color: '#7e8b99', font: { size: 10 } }, grid: { color: '#1f2832' } },
            }
          }}
        />
      </div>
      <div className="footnote">
        Historical net worth uses the on-chain pool spot rate at the time of each transfer (binary-searched in
        <code> usePoolHistory</code>'s Swap events). Pre-pool data is back-filled with the current spot.
      </div>
    </div>
  )
}
