// Math helpers for the unified yield model.
// All amounts are in token units (already 18-decimal-divided floats).

import { ME, REWARD_BY_LOC, TRADE_INFLUENCE_COST } from './constants'

// Find the spot rate (USDM/DIRTY) at or before a given ISO/Date timestamp,
// from a sorted-by-timestamp array of {timestamp, rate} swaps. Falls back to fallbackRate.
export function rateAt(timestampIsoOrMs, sortedSwaps, fallbackRate = 0) {
  if (!sortedSwaps || sortedSwaps.length === 0) return fallbackRate
  const t = typeof timestampIsoOrMs === 'string'
    ? new Date(timestampIsoOrMs).getTime()
    : Number(timestampIsoOrMs)
  // Binary search: largest swap.ts <= t
  let lo = 0, hi = sortedSwaps.length - 1, best = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const sts = new Date(sortedSwaps[mid].timestamp).getTime()
    if (sts <= t) { best = mid; lo = mid + 1 } else { hi = mid - 1 }
  }
  if (best < 0) return sortedSwaps[0].rate || fallbackRate
  return sortedSwaps[best].rate || fallbackRate
}

// Implied USDM value of 1 INFLUENCE, given current pool spot, win-rate and avg reward per trade.
// = (DIRTY produced per INFLUENCE-equivalent trade) × spot
//   - INFLUENCE is burned at startTrade (cost), refunded only if completion happens.
// Approx model:
//   1 INFLUENCE → 1/COST trades worth of "trade slot"
//   Per trade: with probability w, you get maxReward DIRTY back and INFLUENCE refunded
//             with probability (1-w), you lose INFLUENCE and get nothing
//   Expected DIRTY/INFLUENCE = (w × avgReward) / COST
//   Expected INFLUENCE retained = w (refunded on success)
//   So 1 INFLUENCE ≈ w + (w × avgReward × spot / COST) USDM
//                    \____ retained ___/   \___ DIRTY produced converted to USDM ___/
//   But "retained" is still INFLUENCE, so for *liquid* USDM value we'd need to recurse.
//   Simplification: use steady-state expectation when w<1.
//   1 / (1 - w) trade attempts on average to lose 1 INFLUENCE,
//   producing (w / (1-w)) × avgReward DIRTY along the way.
//   So: influence_value = (w / (1-w)) × avgReward × spot / COST
export function influenceImpliedValue(spotUsdmPerDirty, avgRewardDirty, winRate) {
  if (winRate >= 1) return Number.POSITIVE_INFINITY  // never lose INFLUENCE → infinite expected value
  if (winRate <= 0) return 0
  const ratio = winRate / (1 - winRate)
  return (ratio * avgRewardDirty * spotUsdmPerDirty) / TRADE_INFLUENCE_COST
}

// Reconstruct net worth time series in USDM equivalent, from token transfers + swap history.
// Output: array of { ts (ms), netWorth, usdm, dirty, influence, rate }
export function netWorthSeries({ transfers, swaps, currentSpot, influenceValue }) {
  if (!transfers) return []
  const meL = ME.toLowerCase()
  const sortedTransfers = [...transfers].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
  const sortedSwaps = swaps ? [...swaps].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)) : []

  let usdm = 0, dirty = 0, influence = 0
  const series = []
  for (const t of sortedTransfers) {
    const sym = t.token && t.token.symbol
    const amt = Number(BigInt(t.total.value)) / 1e18
    const sign = (t.from.hash || '').toLowerCase() === meL ? -1 : 1
    if (sym === 'USDM') usdm += sign * amt
    else if (sym === 'DIRTY') dirty += sign * amt
    else if (sym === 'INFLUENCE') influence += sign * amt
    const ts = new Date(t.timestamp).getTime()
    const rate = rateAt(ts, sortedSwaps, currentSpot)
    const netWorth = usdm + dirty * rate + influence * influenceValue
    series.push({ ts, netWorth, usdm, dirty, influence, rate })
  }
  return series
}

// Compute rolling yield rates (USDM/h) over different windows.
// windowMs: e.g. [3600e3, 86400e3, 7*86400e3]. Returns same-length array of {window, deltaUsdm, hours, perHour, pct}
export function rollingYields(series, windowsMs = [3600e3, 86400e3, 7 * 86400e3]) {
  if (!series || series.length === 0) return windowsMs.map(w => ({ windowMs: w }))
  const last = series[series.length - 1]
  const result = []
  for (const w of windowsMs) {
    const cutoff = last.ts - w
    // Find the earliest sample where ts >= cutoff (or use first if all are after cutoff)
    let baseline = series[0]
    for (let i = 0; i < series.length; i++) {
      if (series[i].ts >= cutoff) { baseline = series[i]; break }
    }
    const dt = (last.ts - baseline.ts) / 3600e3 // hours
    const delta = last.netWorth - baseline.netWorth
    result.push({
      windowMs: w,
      deltaUsdm: delta,
      hours: dt,
      perHour: dt > 0 ? delta / dt : 0,
      pct: baseline.netWorth > 0 ? (100 * delta) / baseline.netWorth : 0,
    })
  }
  return result
}

// Estimate per-company average reward (DIRTY) from current location distribution.
export function avgRewardFromCompanies(companies) {
  if (!companies || companies.length === 0) return 100
  const sum = companies.reduce((a, c) => a + (REWARD_BY_LOC[c.locationId] || 0), 0)
  return sum / companies.length
}

// Compute theoretical max yield per hour assuming 100% win rate, OVERDRIVE on every company.
// 12 cycles/h × maxReward(locationId) × spot USDM/DIRTY for each company.
export function theoreticalMaxYield({ companies, spot }) {
  if (!companies || !spot) return 0
  return companies.reduce((acc, c) => {
    const reward = REWARD_BY_LOC[c.locationId] || 0
    return acc + 12 * reward * spot
  }, 0)
}

// Classify market regime from pool history + oracle age + tax differential.
export function classifyRegime({ poolHistory, oracleAgeS, buyTaxBps, sellTaxBps }) {
  if (!poolHistory || poolHistory.length === 0) return { regime: 'unknown', why: 'no pool history yet' }
  const cutoff = Date.now() - 3600e3
  const recent = poolHistory.filter(p => new Date(p.timestamp).getTime() > cutoff)
  const sellVol = recent.filter(p => p.isSell).reduce((a, p) => a + p.dirtyDelta, 0)
  const buyVol = recent.filter(p => !p.isSell).reduce((a, p) => a + p.dirtyDelta, 0)
  const total = sellVol + buyVol
  const sellRatio = total > 0 ? sellVol / total : 0.5

  // Defensive regime trumps the rest
  if (oracleAgeS != null && oracleAgeS < 5) {
    return { regime: 'defense', why: 'Oracle just pushed (<5s) — wait before OVERDRIVE', sellRatio }
  }
  if (sellRatio > 0.7 && oracleAgeS > 60) {
    return { regime: 'accumulate', why: `Pool 1h sells ${(sellRatio * 100) | 0}% & oracle frozen ${(oracleAgeS / 60) | 0}min — others dump while you grind`, sellRatio }
  }
  if (sellRatio < 0.3 || (buyTaxBps != null && sellTaxBps != null && sellTaxBps < buyTaxBps)) {
    return { regime: 'distribute', why: `Pool 1h buys ${((1 - sellRatio) * 100) | 0}% — exit price elevated, sell into strength`, sellRatio }
  }
  return { regime: 'neutral', why: `Balanced pool flow (sells ${(sellRatio * 100) | 0}%) — no clear edge`, sellRatio }
}
