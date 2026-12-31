import type { UsageCacheSavings } from '@opencode-manager/shared/schemas'
import { t } from '@/i18n/translate'
import { formatSessionCost } from '@/components/session/details/useSessionCost'
import { formatMultiplier, formatWholePercent } from './usageFormat'
import type { UsageStatItem } from './UsageStatCell'

export function cacheSavingsItem(cacheSavings: UsageCacheSavings): UsageStatItem {
  if (cacheSavings.usd === null) {
    return { label: t('Cache savings'), value: '—', subtitle: t('No prices for cached models') }
  }
  const subtitleParts: string[] = []
  if (cacheSavings.multiplier !== null) {
    subtitleParts.push(formatMultiplier(cacheSavings.multiplier))
  }
  if (cacheSavings.unpricedShare > 0) {
    subtitleParts.push(t('Excludes {share} unpriced', { share: formatWholePercent(cacheSavings.unpricedShare) }))
  }
  return {
    label: t('Cache savings'),
    value: formatSessionCost(cacheSavings.usd),
    subtitle: subtitleParts.length > 0 ? subtitleParts.join(' · ') : undefined,
  }
}
