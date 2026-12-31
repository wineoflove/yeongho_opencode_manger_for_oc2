import type { UsageCacheSavings, UsageTokens } from '@opencode-manager/shared/schemas'
import { t } from '@/i18n/translate'
import { formatCompactTokens } from '@/lib/contextUsage'
import { UsageStatCell, type UsageStatItem } from './UsageStatCell'
import { cacheSavingsItem } from './usageCacheSavings'

export interface UsageTotalsSummary {
  tokensPerActiveBucket: number | null
  bucketUnit: 'hour' | 'day'
  cacheSavings: UsageCacheSavings
}

export interface UsageTotalsGridProps {
  tokens: UsageTokens
  summary?: UsageTotalsSummary
}

export function UsageTotalsGrid({ tokens, summary }: UsageTotalsGridProps) {
  const items: UsageStatItem[] = [
    {
      label: t('Processed tokens'),
      value: formatCompactTokens(tokens.total),
      subtitle: summary !== undefined && summary.tokensPerActiveBucket !== null
        ? t('{count} per active {interval}', {
            count: formatCompactTokens(summary.tokensPerActiveBucket),
            interval: t(summary.bucketUnit),
          })
        : undefined,
    },
    ...(summary !== undefined ? [cacheSavingsItem(summary.cacheSavings)] : []),
    {
      label: t('Cached input'),
      value: formatCompactTokens(tokens.cacheRead),
      subtitle: tokens.cacheWrite > 0
        ? t('{count} written', { count: formatCompactTokens(tokens.cacheWrite) })
        : undefined,
    },
    { label: t('Uncached input'), value: formatCompactTokens(tokens.input) },
    { label: t('Output'), value: formatCompactTokens(tokens.output) },
    { label: t('Reasoning'), value: formatCompactTokens(tokens.reasoning) },
  ]

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">{t('Totals')}</h3>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {items.map((item) => (
          <UsageStatCell key={item.label} {...item} />
        ))}
      </div>
    </div>
  )
}
