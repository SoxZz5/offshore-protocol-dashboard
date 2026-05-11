import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { clearAllIdx } from '../lib/indexer'
import { clearDb } from '../lib/db'
import { useIndexerStatus } from './../hooks/dbHooks'
import { fmt } from '../lib/format'

export default function Header() {
  const fetching = useIsFetching()
  const qc = useQueryClient()
  const idx = useIndexerStatus()
  const status = fetching > 0 ? `⌛ ${fetching} fetch${fetching > 1 ? 'es' : ''}…` : '● Live'

  async function reindex() {
    if (!confirm('Wipe local IndexedDB + cache and re-sync all history from chain? Takes ~30-60s.')) return
    await clearDb()
    clearAllIdx()
    try { localStorage.removeItem('offshore_query_cache_v1') } catch {}
    qc.invalidateQueries()
    location.reload()
  }

  return (
    <header>
      <div>
        <h1>Offshore Protocol — <span className="dim">Personal Dashboard</span></h1>
        <div className="meta">
          IndexedDB chain indexer · {fmt(idx.missions, 0)} missions · {fmt(idx.swaps, 0)} swaps · {fmt(idx.transfers, 0)} transfers · last block #{fmt(idx.lastBlock, 0)}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button onClick={reindex} title="Wipe IndexedDB and resync from chain" className="reindex-btn">↻ Reindex</button>
        <div className={`status ${fetching > 0 ? 'warn' : 'good'}`}>{status}</div>
      </div>
    </header>
  )
}
