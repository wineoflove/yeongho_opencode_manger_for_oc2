import type { UsageRange, UsageServerResult } from '@opencode-manager/shared/schemas'
import { formatNumber, intlLocale } from '@/i18n/format'
import { msg, t, tn } from '@/i18n/translate'

const RANGE_EMPTY_TITLES: Record<UsageRange, string> = {
  '24h': msg('No usage in the last 24 hours'),
  '7d': msg('No usage in the last 7 days'),
  '30d': msg('No usage in the last 30 days'),
  '90d': msg('No usage in the last 90 days'),
}

const UNAVAILABLE_MESSAGES = [
  msg('{name} took too long to answer.'),
  msg('{name} could not be reached.'),
  msg('{name} does not provide usage statistics.'),
  msg('{name} returned an error.'),
]

export function formatCount(value: number): string {
  return formatNumber(value)
}

export function formatSteps(count: number): string {
  return tn('{count} step', '{count} steps', count, { count: formatCount(count) })
}

export function formatPercent(share: number): string {
  if (share > 0 && share < 0.001) return '<0.1%'
  return `${(share * 100).toFixed(1)}%`
}

export function formatWholePercent(share: number): string {
  if (share >= 1) return '100%'
  const rounded = Math.round(share * 100)
  if (share > 0 && rounded === 0) return '<1%'
  return `${rounded}%`
}

export function formatMultiplier(multiplier: number): string {
  return `${multiplier.toFixed(1)}x`
}

export function formatBucketLabel(timestamp: number, bucketUnit: 'hour' | 'day', timezone: string): string {
  const options: Intl.DateTimeFormatOptions = bucketUnit === 'hour'
    ? { hour: 'numeric', timeZone: timezone }
    : { month: 'short', day: 'numeric', timeZone: timezone }
  return new Intl.DateTimeFormat(intlLocale(), options).format(timestamp)
}

export function unavailableSummary(servers: readonly UsageServerResult[]): string {
  return servers
    .map((server) => {
      if (server.status !== 'unavailable') return server.name
      const key = UNAVAILABLE_MESSAGES.find((message) => message.replace('{name}', () => server.name) === server.message)
      return key ? t(key, { name: server.name }) : server.message
    })
    .join(' ')
}

export function providerColorClass(rank: number): string {
  if (rank === 0) return 'bg-highlight'
  if (rank === 1) return 'bg-info'
  if (rank === 2) return 'bg-success'
  if (rank === 3) return 'bg-warning'
  return 'bg-muted-foreground'
}

export function rangeEmptyTitle(range: UsageRange): string {
  return t(RANGE_EMPTY_TITLES[range])
}
