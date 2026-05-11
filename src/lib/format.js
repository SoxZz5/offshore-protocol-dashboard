export function fmt(n, d = 2) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  return Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
}

export function fmtBig(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(2) + 'k'
  return Number(n).toFixed(2)
}

export function ago(ms) {
  if (!ms) return '—'
  const s = (Date.now() - ms) / 1000
  if (s < 0) return 'just now'
  if (s < 60) return `${s.toFixed(0)}s`
  if (s < 3600) return `${(s / 60).toFixed(1)}m`
  if (s < 86400) return `${(s / 3600).toFixed(1)}h`
  return `${(s / 86400).toFixed(1)}d`
}

export function shortAddr(a) {
  if (!a) return ''
  return a.slice(0, 8) + '…' + a.slice(-4)
}
