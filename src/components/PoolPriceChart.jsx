import { useMemo, useRef, useState } from 'react'
import { Chart } from 'react-chartjs-2'
import { usePoolHistory } from '../hooks/queries'
import { aggregateOHLC } from '../lib/api'

const TIMEFRAMES = [
  { id: '1m', label: '1m', sec: 60 },
  { id: '5m', label: '5m', sec: 300 },
  { id: '15m', label: '15m', sec: 900 },
  { id: '1h', label: '1h', sec: 3600 },
  { id: '4h', label: '4h', sec: 14400 },
  { id: '1d', label: '1D', sec: 86400 },
  { id: '1w', label: '1W', sec: 604800 },
]

export default function PoolPriceChart() {
  const ph = usePoolHistory()
  const [tf, setTf] = useState('5m')
  const chartRef = useRef(null)

  const { candles, volumes, summary } = useMemo(() => {
    const swaps = ph.data || []
    const tfDef = TIMEFRAMES.find(t => t.id === tf) || TIMEFRAMES[1]
    const c = aggregateOHLC(swaps, tfDef.sec)
    const v = c.map(b => ({ x: b.x, y: b.v }))

    let summary = null
    if (c.length > 0) {
      const last = c[c.length - 1]
      const first = c[0]
      const change = first.o > 0 ? ((last.c - first.o) / first.o) * 100 : 0
      const high = Math.max(...c.map(b => b.h))
      const low = Math.min(...c.map(b => b.l))
      const totalVol = c.reduce((a, b) => a + b.v, 0)
      summary = { last: last.c, first: first.o, change, high, low, totalVol, candles: c.length }
    }
    return { candles: c, volumes: v, summary }
  }, [ph.data, tf])

  function resetZoom() {
    if (chartRef.current) chartRef.current.resetZoom()
  }

  if (!ph.data) {
    return <div className="dim">Loading swap history…</div>
  }

  if (candles.length === 0) {
    return <div className="dim">No swaps in pool history yet.</div>
  }

  const tfDef = TIMEFRAMES.find(t => t.id === tf) || TIMEFRAMES[1]

  return (
    <div>
      <div className="tf-bar">
        <div className="tf-buttons">
          {TIMEFRAMES.map(t => (
            <button
              key={t.id}
              className={`tf-btn ${t.id === tf ? 'active' : ''}`}
              onClick={() => setTf(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="tf-summary">
          {summary && (
            <>
              <span className="tf-stat">Last <b>{summary.last.toFixed(5)}</b></span>
              <span className={`tf-stat ${summary.change >= 0 ? 'good' : 'bad'}`}>
                {summary.change >= 0 ? '▲' : '▼'} {Math.abs(summary.change).toFixed(2)}%
              </span>
              <span className="tf-stat">H {summary.high.toFixed(5)}</span>
              <span className="tf-stat">L {summary.low.toFixed(5)}</span>
              <span className="tf-stat dim">Vol {summary.totalVol.toFixed(0)} DIRTY</span>
              <span className="tf-stat dim">{summary.candles} candles</span>
              <button className="tf-btn" onClick={resetZoom} title="Reset zoom">⌖</button>
            </>
          )}
        </div>
      </div>

      <div className="chart" style={{ height: 360 }}>
        <Chart
          ref={chartRef}
          type="candlestick"
          data={{
            datasets: [
              {
                label: `DIRTY/USDM (${tfDef.label})`,
                data: candles,
                borderColor: { up: '#3fb950', down: '#f85149', unchanged: '#7e8b99' },
                backgroundColor: { up: 'rgba(63,185,80,0.6)', down: 'rgba(248,81,73,0.6)', unchanged: 'rgba(126,139,153,0.6)' },
                color: { up: '#3fb950', down: '#f85149', unchanged: '#7e8b99' },
              },
            ],
          }}
          options={{
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'nearest', intersect: false, axis: 'x' },
            plugins: {
              legend: { labels: { color: '#7e8b99', font: { size: 11 } } },
              tooltip: {
                callbacks: {
                  label: (ctx) => {
                    const d = ctx.raw
                    return [
                      `O: ${d.o.toFixed(5)}`,
                      `H: ${d.h.toFixed(5)}`,
                      `L: ${d.l.toFixed(5)}`,
                      `C: ${d.c.toFixed(5)}`,
                      `Vol: ${d.v.toFixed(2)} DIRTY`,
                    ]
                  },
                },
              },
              zoom: {
                pan: { enabled: true, mode: 'x', modifierKey: null },
                zoom: {
                  wheel: { enabled: true },
                  pinch: { enabled: true },
                  drag: { enabled: false },
                  mode: 'x',
                },
                limits: {
                  x: { minRange: tfDef.sec * 1000 * 3 },
                },
              },
            },
            scales: {
              x: {
                type: 'time',
                time: {
                  unit: tfDef.sec >= 86400 ? 'day' : tfDef.sec >= 3600 ? 'hour' : 'minute',
                  tooltipFormat: 'yyyy-MM-dd HH:mm',
                },
                ticks: { color: '#7e8b99', font: { size: 10 }, maxTicksLimit: 10 },
                grid: { color: '#1f2832' },
              },
              y: {
                ticks: { color: '#7e8b99', font: { size: 10 }, callback: (v) => v.toFixed(5) },
                grid: { color: '#1f2832' },
                position: 'right',
              },
            },
          }}
        />
      </div>

      <div className="footnote">
        Each candle aggregates Swap events from the pool over the selected timeframe.
        Green = price closed above open. Red = closed below.
        Scroll wheel / pinch to zoom · click and drag to pan · ⌖ to reset.
      </div>
    </div>
  )
}
