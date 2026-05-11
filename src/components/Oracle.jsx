import { useOracle } from '../hooks/queries'
import { ago } from '../lib/format'

export default function Oracle() {
  const o = useOracle()

  if (!o.data) {
    return <div className="card"><h2>Oracle freshness</h2><div className="dim">Loading…</div></div>
  }

  const ageS = (Date.now() - o.data.updatedAtMs) / 1000

  let riskLabel, riskCls
  if (ageS < 5) { riskLabel = 'high (just pushed — wait 10s)'; riskCls = 'bad' }
  else if (ageS < 30) { riskLabel = 'medium (recent push, watch closely)'; riskCls = 'warn' }
  else if (ageS < 300) { riskLabel = 'low (frozen feed, OVERDRIVE viable)'; riskCls = 'good' }
  else { riskLabel = 'very low (long flat window)'; riskCls = 'good' }

  return (
    <div className="card">
      <h2>Oracle freshness</h2>
      <div className="dim small">ETH/USD on RedStone</div>
      <div className="big">${o.data.priceUsd.toFixed(2)}</div>

      <div className="dim small mt8">Last push</div>
      <div className="med">{ago(o.data.updatedAtMs)} ago</div>

      <div className="dim small mt8">OVERDRIVE risk</div>
      <div className={`med ${riskCls}`}>{riskLabel}</div>

      <div className="footnote mt8">
        MAX_PRICE_AGE <span className={o.data.maxPriceAge === 0 ? 'bad' : 'good'}>{o.data.maxPriceAge} sec</span> ·{' '}
        {o.data.maxPriceAge === 0 ? 'staleness check DISABLED' : 'staleness enforced'}
      </div>
      <div className="footnote">
        Polling every 2s · React Query auto-refetch
      </div>
    </div>
  )
}
