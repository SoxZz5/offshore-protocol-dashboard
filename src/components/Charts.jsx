import { Line, Bar } from 'react-chartjs-2'
import { useTransfers, useCompanies } from '../hooks/queries'
import { ME } from '../lib/constants'

const baseTimeOpts = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { labels: { color: '#7e8b99', boxWidth: 8, font: { size: 11 } } } },
  scales: {
    x: { type: 'time', time: { unit: 'hour' }, ticks: { color: '#7e8b99', maxTicksLimit: 6, font: { size: 10 } }, grid: { color: '#1f2832' } },
    y: { ticks: { color: '#7e8b99', font: { size: 10 } }, grid: { color: '#1f2832' } },
  },
}

function buildSeries(transfers) {
  if (!transfers) return null
  const meL = ME.toLowerCase()
  const sorted = transfers.slice().sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
  const series = { DIRTY: [], USDM: [], INFLUENCE_in: [], INFLUENCE_burn: [] }
  const cum = { DIRTY: 0, USDM: 0, INFLUENCE_in: 0, INFLUENCE_burn: 0 }
  for (const t of sorted) {
    const sym = t.token && t.token.symbol
    const amt = Number(BigInt(t.total.value)) / 1e18
    const sign = (t.from.hash || '').toLowerCase() === meL ? -1 : 1
    if (sym === 'DIRTY') { cum.DIRTY += sign * amt; series.DIRTY.push({ x: t.timestamp, y: cum.DIRTY }) }
    if (sym === 'USDM') { cum.USDM += sign * amt; series.USDM.push({ x: t.timestamp, y: cum.USDM }) }
    if (sym === 'INFLUENCE') {
      if (sign < 0 && (t.to.hash || '').toLowerCase() === '0x0000000000000000000000000000000000000000') {
        cum.INFLUENCE_burn += amt; series.INFLUENCE_burn.push({ x: t.timestamp, y: cum.INFLUENCE_burn })
      } else if (sign > 0) {
        cum.INFLUENCE_in += amt; series.INFLUENCE_in.push({ x: t.timestamp, y: cum.INFLUENCE_in })
      }
    }
  }
  return series
}

export function DirtyChart() {
  const transfers = useTransfers()
  const series = buildSeries(transfers.data) || { DIRTY: [] }
  return (
    <div className="chart">
      <Line
        data={{ datasets: [{ label: 'DIRTY balance', data: series.DIRTY, borderColor: '#daa450', backgroundColor: 'rgba(218,164,80,0.1)', fill: true, tension: 0.2, pointRadius: 0 }] }}
        options={baseTimeOpts}
      />
    </div>
  )
}

export function UsdmChart() {
  const transfers = useTransfers()
  const series = buildSeries(transfers.data) || { USDM: [] }
  return (
    <div className="chart">
      <Line
        data={{ datasets: [{ label: 'USDM net', data: series.USDM, borderColor: '#58a6ff', backgroundColor: 'rgba(88,166,255,0.1)', fill: true, tension: 0.2, pointRadius: 0 }] }}
        options={baseTimeOpts}
      />
    </div>
  )
}

export function InfluenceChart() {
  const transfers = useTransfers()
  const series = buildSeries(transfers.data) || { INFLUENCE_in: [], INFLUENCE_burn: [] }
  return (
    <div className="chart">
      <Line
        data={{
          datasets: [
            { label: 'INFLUENCE received', data: series.INFLUENCE_in, borderColor: '#3fb950', tension: 0.2, pointRadius: 0 },
            { label: 'INFLUENCE burned', data: series.INFLUENCE_burn, borderColor: '#f85149', tension: 0.2, pointRadius: 0 },
          ]
        }}
        options={baseTimeOpts}
      />
    </div>
  )
}

export function WinsChart() {
  const c = useCompanies()
  const labels = c.data ? c.data.companies.map(s => s.address.slice(0, 8) + '…') : []
  const completed = c.data ? c.data.companies.map(s => s.completed) : []
  const liquidated = c.data ? c.data.companies.map(s => s.liquidated) : []
  return (
    <div className="chart">
      <Bar
        data={{
          labels,
          datasets: [
            { label: 'Completed', data: completed, backgroundColor: 'rgba(63,185,80,0.7)' },
            { label: 'Liquidated', data: liquidated, backgroundColor: 'rgba(248,81,73,0.7)' },
          ]
        }}
        options={{
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#7e8b99', font: { size: 11 } } } },
          scales: {
            x: { stacked: true, ticks: { color: '#7e8b99' }, grid: { color: '#1f2832' } },
            y: { stacked: true, ticks: { color: '#7e8b99' }, grid: { color: '#1f2832' } },
          }
        }}
      />
    </div>
  )
}

// Pool price chart now lives in PoolPriceChart.jsx (TradingView-style candlesticks).
