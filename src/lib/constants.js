export const ME = import.meta.env.VITE_WALLET_ADDRESS

export const FACTORY = '0x619814a203ca441611cee02abf31986ca265dd35'
export const TRADE_ROUTER = '0xF9f676066eB7BaEEED93E859BC26a41663F277A8'
export const POOL = '0x6bD9eeF21c2419FeffafbF4850153A3b3A74A5E1'
export const DIRTY = '0xc2f34f8849a8607fd73e06d6849bda07c2b7de38'
export const USDM = '0xfafddbb3fc7688494971a79cc65dca3ef82079e7'
export const INFLUENCE = '0x403de0893f0bc66139592ba2fd254672f2db933a'
export const ORACLE = '0xc555c100db24df36d406243642c169cc5a937f09'

export const BLOCKSCOUT = 'https://megaeth.blockscout.com'

export const MAX_PRICE_AGE_KEY = '0xbeff682a1795a18b0cf97d6b6f9608a476eb49bc7c98547f6c900d88a54d0178'

export const SELECTORS = {
  // ERC20
  balanceOf: '0x70a08231',
  totalSupply: '0x18160ddd',
  // Factory
  getUserFactory: '0x02c340a4',
  getConfigUint256: '0xb163196f',
  companyLocation: '0x6521eb87',
  // TradeRouter
  currentBuyTax: '0x83e03b34',
  currentSellTax: '0x774378e4',
  // Pool (UniV3)
  slot0: '0x3850c7bd',
  // Oracle (Chainlink-compat)
  latestRoundData: '0xfeaf968c',
  decimals: '0x313ce567',
}

export const TS_TOPIC = '0xc9d569cd353baa00aba278d825e5ea5d5a8070868c5cbbf713cc7daed65f137f'
export const TC_TOPIC = '0x35c06e2c02cc93628588ec67d74925fa30de5c693ea264ec67458bb0b65c3bf1' // TradeCompleted(owner indexed, company indexed, reward, influenceRefunded)
export const TL_TOPIC = '0xbc95a830b1019b9734680ca35152c5632ef54d080bfa3a55531b755867397678' // TradeLiquidated(liquidator indexed, owner indexed, company indexed, exitPrice, reward, survivalTime)
export const SWAP_TOPIC = '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67'

export const USER_COMPANIES = [
  '0x7db1fa767c4d5e4f05e7aedfbafecf17720804de',
  '0x99233d7890298f906c3548acc35db4050c30fb86',
  '0x970182bb4e23373210d698d14f8297584168aea3',
]

export const REWARD_BY_LOC = { 0:100, 1:100, 2:100, 3:115, 4:115, 5:115, 6:130, 7:130, 8:130, 9:145, 10:145, 11:145, 12:160, 13:160, 14:160 }
export const TIER_BY_LOC = { 0:1, 1:1, 2:1, 3:2, 4:2, 5:2, 6:3, 7:3, 8:3, 9:4, 10:4, 11:4, 12:5, 13:5, 14:5 }
export const MODE_NAMES = ['OVERDRIVE', 'STANDARD', 'SAFE']

export const TRADE_INFLUENCE_COST = 6.01
export const XP_FOR_LEVEL2 = 70000
export const USDM_FOR_LEVEL2 = 65

// Per-company trade state selectors (Company implementation getters).
export const COMPANY_SELECTORS = {
  isTradeActive:           '0xa82f0131',
  tradeEntryPrice:         '0xea31348f',
  tradeLiqPrice:           '0x3d53ee38',
  tradeEndTime:            '0xc4c1c8bb',
  tradeStartTime:          '0x2c735ef8',
  tradeMode:               '0x6fd47b44',
  tradeInfluence:          '0x3874b4e6',
  getCooldownEnd:          '0xd5cb5080',
  consecutiveLiquidations: '0xb4fba2ec',
  isLiquidatable:          '0x578c65e4',
  isCompletable:           '0x9f3de032',
  autoTradeEnabled:        '0x90cc5c90',
  autoTradeMode:           '0x9f6bc804',
  pendingReward:           '0x137ee36e',
  pendingInfluence:        '0xfe91416e',
  hasPendingClaim:         '0xd3580c9f',
}

// Other game-internal addresses we observed in user transfer logs.
export const SWAP_ROUTER = '0xe5bbef8de2db447a7432a47eba58924d94ee470e' // Uniswap V3 SwapRouter02
export const TAX_RECIPIENT = '0xa065e7b02a781a68528d61a46cd6804d6ec69724' // TradeRouter tax destination
export const ZERO_ADDR = '0x0000000000000000000000000000000000000000'

// CycleRewards (Swiss Vault) — funded by liquidations + admin USDM injections, distributed via merkle proofs.
export const CYCLE_REWARDS = '0x8c73cd3bb0bfb577d4578bb075640c1ecc5027c8'
export const CYCLE_SELECTORS = {
  currentCycleId:    '0xaaacdda0',
  getCycle:          '0x2026f638', // (uint256) → (state, pool, totalRewards, totalClaimed, startTime, seed, merkleRoot, treasuryFee)
  pendingRewardPool: '0x9f3a3519', // (uint256) → uint256
  hasClaimed:        '0xb2931096', // (address, uint256) → bool
  vaultAddress:      '0xfbfa77cf', // → OffshoreVault
  paused:            '0x5c975abb',
}
