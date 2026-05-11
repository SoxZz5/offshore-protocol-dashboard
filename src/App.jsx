import { useState } from 'react'
import Header from './components/Header'
import KPIs from './components/KPIs'
import Tabs from './components/Tabs'
import Playbook from './components/Playbook'
import ActiveTrades from './components/ActiveTrades'
import PnL24h from './components/PnL24h'
import NetWorth from './components/NetWorth'
import SwissVault from './components/SwissVault'
import Pool from './components/Pool'
import Oracle from './components/Oracle'
import Companies from './components/Companies'
import MissionHistory from './components/MissionHistory'
import PoolPriceChart from './components/PoolPriceChart'
import { DirtyChart, UsdmChart, InfluenceChart, WinsChart } from './components/Charts'

const TABS = [
  { id: 'overview', label: 'Overview', icon: '◉' },
  { id: 'live', label: 'Live trading', icon: '⏵' },
  { id: 'history', label: 'History', icon: '⏱' },
  { id: 'companies', label: 'Companies', icon: '⌂' },
  { id: 'vault', label: 'Swiss Vault', icon: '🏦' },
  { id: 'market', label: 'Market', icon: '📈' },
]

export default function App() {
  const [tab, setTab] = useState(() => {
    try { return localStorage.getItem('offshore_tab') || 'overview' } catch { return 'overview' }
  })
  const switchTab = (id) => {
    setTab(id)
    try { localStorage.setItem('offshore_tab', id) } catch {}
  }

  return (
    <>
      <Header />
      <div className="layout">
        <KPIs />
        <Playbook />
        <ActiveTrades />
        <PnL24h />
        <Tabs tabs={TABS} active={tab} onChange={switchTab} />

        {tab === 'overview' && (
          <>
            <NetWorth />
          </>
        )}

        {tab === 'live' && (
          <>
            <div className="row split2">
              <Pool />
              <Oracle />
            </div>
          </>
        )}

        {tab === 'history' && (
          <>
            <MissionHistory />
            <div className="row split2">
              <div className="card">
                <h2>DIRTY balance over time</h2>
                <DirtyChart />
              </div>
              <div className="card">
                <h2>USDM net (P&amp;L proxy: in − out)</h2>
                <UsdmChart />
              </div>
            </div>
            <div className="row">
              <div className="card">
                <h2>INFLUENCE flow</h2>
                <InfluenceChart />
              </div>
            </div>
          </>
        )}

        {tab === 'companies' && (
          <>
            <Companies />
            <div className="row">
              <div className="card">
                <h2>Trade outcomes per company</h2>
                <WinsChart />
              </div>
            </div>
          </>
        )}

        {tab === 'vault' && <SwissVault />}

        {tab === 'market' && (
          <>
            <div className="row">
              <div className="card">
                <h2>DIRTY/USDM — TradingView-style candles</h2>
                <PoolPriceChart />
              </div>
            </div>
            <div className="row split2">
              <Pool />
              <Oracle />
            </div>
          </>
        )}
      </div>
      <footer>
        Live data from <code>megaeth.blockscout.com</code> · Polling: oracle 2s · pool 3s · activeTrades 3s · taxes 30s · balances 10s · companies 60s · vault 30s · history 60s
      </footer>
    </>
  )
}
