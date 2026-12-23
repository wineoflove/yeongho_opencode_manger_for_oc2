import cronstrue from 'cronstrue'
import 'cronstrue/locales/ko'
import { getLocale } from '@/i18n/locale'
import { formatRelativeTime, intlLocale } from '@/i18n/format'
import type {
  CreateScheduleJobRequest,
  ScheduleJob,
  ScheduleRun,
  ScheduleSandboxConfig,
  ScheduleWorkspaceMode,
  UpdateScheduleJobRequest,
} from '@opencode-manager/shared/types'
import type { RadioOption } from '@/components/ui/radio-option-group'
import { formatDuration } from '@/lib/utils'
import { formatSandboxResources } from '@/lib/sandboxResources'
import { msg, t, tn } from '@/i18n/translate'

export const intervalOptions = [
  { label: msg('15m'), value: 15 },
  { label: msg('30m'), value: 30 },
  { label: msg('1h'), value: 60 },
  { label: msg('4h'), value: 240 },
  { label: msg('1d'), value: 1440 },
]

export const cronPresetOptions = [
  { label: msg('Weekdays 9 AM'), value: '0 9 * * 1-5' },
  { label: msg('Daily 9 AM'), value: '0 9 * * *' },
  { label: msg('Twice daily'), value: '0 9,17 * * *' },
  { label: msg('Mondays 8 AM'), value: '0 8 * * 1' },
]

export const schedulePresetOptions = [
  { label: msg('Interval'), value: 'interval' },
  { label: msg('Hourly'), value: 'hourly' },
  { label: msg('Daily'), value: 'daily' },
  { label: msg('Weekdays'), value: 'weekdays' },
  { label: msg('Weekly'), value: 'weekly' },
  { label: msg('Monthly'), value: 'monthly' },
  { label: msg('Advanced'), value: 'advanced' },
] as const

export const weekdayOptions = [
  { label: msg('Mon'), value: '1' },
  { label: msg('Tue'), value: '2' },
  { label: msg('Wed'), value: '3' },
  { label: msg('Thu'), value: '4' },
  { label: msg('Fri'), value: '5' },
  { label: msg('Sat'), value: '6' },
  { label: msg('Sun'), value: '0' },
] as const

export type SchedulePreset = (typeof schedulePresetOptions)[number]['value']

export const workspaceModeOptions: Array<RadioOption<ScheduleWorkspaceMode>> = [
  {
    value: 'worktree',
    label: msg('Fresh worktree, cleaned up'),
    description: msg(
      'Each run gets its own worktree. Changes are committed to a run branch and the worktree is removed when the run ends.',
    ),
  },
  {
    value: 'kept-worktree',
    label: msg('Fresh worktree, kept'),
    description: msg(
      'Each run gets its own worktree, which stays on disk afterwards so you can continue in it. Kept worktrees are listed on the job details.',
    ),
  },
  {
    value: 'shared-worktree',
    label: msg('Shared worktree'),
    description: msg('Every run reuses one worktree and branch, so work builds up from run to run.'),
  },
  {
    value: 'in-place',
    label: msg('In place'),
    description: msg('Runs directly in the target project directory. Used for projects on a linked server.'),
  },
]

export function formatWorkspaceMode(mode: ScheduleWorkspaceMode): string {
  const label = workspaceModeOptions.find((option) => option.value === mode)?.label
  return label ? t(label) : mode
}

export function formatScheduleSandbox(sandbox: ScheduleSandboxConfig | null | undefined): string {
  if (!sandbox?.enabled) {
    return t('Off')
  }

  return sandbox.resources
    ? t('On · {resources}', {
        resources: formatSandboxResources(sandbox.resources),
      })
    : t('On · server defaults')
}

export function formatScheduleInbox(showInInbox: boolean): string {
  return showInInbox ? t('Every run') : t('Failures only')
}

export function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function isNumericToken(value: string): boolean {
  return /^\d+$/.test(value)
}

function parseTimeValue(value: string) {
  const [hourValue = '9', minuteValue = '0'] = value.split(':')
  const hour = Number.parseInt(hourValue, 10)
  const minute = Number.parseInt(minuteValue, 10)

  return {
    hour: Number.isNaN(hour) ? 9 : Math.min(Math.max(hour, 0), 23),
    minute: Number.isNaN(minute) ? 0 : Math.min(Math.max(minute, 0), 59),
  }
}

function toTimeValue(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function expandDayOfWeekExpression(expression: string): string[] | null {
  const days = new Set<string>()

  for (const token of expression.split(',')) {
    const trimmedToken = token.trim()

    if (!trimmedToken) {
      continue
    }

    if (isNumericToken(trimmedToken)) {
      const normalized = trimmedToken === '7' ? '0' : trimmedToken
      if (!weekdayOptions.some((option) => option.value === normalized)) {
        return null
      }
      days.add(normalized)
      continue
    }

    const rangeMatch = trimmedToken.match(/^(\d)-(\d)$/)
    if (rangeMatch) {
      const start = rangeMatch[1] === '7' ? 0 : Number.parseInt(rangeMatch[1], 10)
      const end = rangeMatch[2] === '7' ? 0 : Number.parseInt(rangeMatch[2], 10)

      if (start > end) {
        return null
      }

      for (let value = start; value <= end; value += 1) {
        days.add(String(value))
      }
      continue
    }

    return null
  }

  return weekdayOptions.flatMap((option) => (days.has(option.value) ? [option.value] : []))
}

function sortWeekdayValues(values: string[]): string[] {
  const order = new Map<string, number>(weekdayOptions.map((option, index) => [option.value, index]))
  return [...new Set(values)].sort((left, right) => (order.get(left) ?? 99) - (order.get(right) ?? 99))
}

export interface SchedulePresetState {
  preset: SchedulePreset
  intervalMinutes: string
  timeOfDay: string
  hourlyMinute: string
  weeklyDays: string[]
  monthlyDay: string
  cronExpression: string
  timezone: string
}

export function detectSchedulePreset(job?: ScheduleJob): SchedulePresetState {
  const defaultTimezone = job?.timezone ?? getLocalTimeZone()
  const defaults = {
    preset: 'interval',
    intervalMinutes: String(job?.intervalMinutes ?? 60),
    timeOfDay: '09:00',
    hourlyMinute: '0',
    weeklyDays: ['1'],
    monthlyDay: '1',
    cronExpression: job?.cronExpression ?? '0 9 * * 1-5',
    timezone: defaultTimezone,
  } satisfies SchedulePresetState

  if (!job || job.scheduleMode === 'interval') {
    return defaults
  }

  const expression = job.cronExpression?.trim() ?? ''
  const fields = expression.split(/\s+/)
  if (fields.length !== 5) {
    return {
      ...defaults,
      preset: 'advanced',
      cronExpression: expression || defaults.cronExpression,
    }
  }

  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields
  if (!isNumericToken(minute)) {
    return { ...defaults, preset: 'advanced', cronExpression: expression }
  }

  if (month === '*' && hour === '*' && dayOfMonth === '*' && dayOfWeek === '*') {
    return {
      ...defaults,
      preset: 'hourly',
      hourlyMinute: minute,
      cronExpression: expression,
    }
  }

  if (!isNumericToken(hour)) {
    return { ...defaults, preset: 'advanced', cronExpression: expression }
  }

  const timeOfDay = toTimeValue(Number.parseInt(hour, 10), Number.parseInt(minute, 10))

  if (month === '*' && dayOfMonth === '*' && dayOfWeek === '*') {
    return {
      ...defaults,
      preset: 'daily',
      timeOfDay,
      cronExpression: expression,
    }
  }

  if (month === '*' && dayOfMonth === '*' && dayOfWeek === '1-5') {
    return {
      ...defaults,
      preset: 'weekdays',
      timeOfDay,
      cronExpression: expression,
      weeklyDays: ['1', '2', '3', '4', '5'],
    }
  }

  if (month === '*' && dayOfMonth === '*') {
    const weeklyDays = expandDayOfWeekExpression(dayOfWeek)
    if (weeklyDays && weeklyDays.length > 0) {
      return {
        ...defaults,
        preset: 'weekly',
        timeOfDay,
        weeklyDays,
        cronExpression: expression,
      }
    }
  }

  if (month === '*' && dayOfWeek === '*' && isNumericToken(dayOfMonth)) {
    return {
      ...defaults,
      preset: 'monthly',
      timeOfDay,
      monthlyDay: dayOfMonth,
      cronExpression: expression,
    }
  }

  return {
    ...defaults,
    preset: 'advanced',
    timeOfDay,
    cronExpression: expression,
  }
}

export function buildCronExpressionFromPreset(input: {
  preset: SchedulePreset
  intervalMinutes?: string
  timeOfDay: string
  hourlyMinute: string
  weeklyDays: string[]
  monthlyDay: string
  cronExpression: string
}): string {
  const { hour, minute } = parseTimeValue(input.timeOfDay)

  switch (input.preset) {
    case 'hourly':
      return `${Math.min(Math.max(Number.parseInt(input.hourlyMinute, 10) || 0, 0), 59)} * * * *`
    case 'daily':
      return `${minute} ${hour} * * *`
    case 'weekdays':
      return `${minute} ${hour} * * 1-5`
    case 'weekly':
      return `${minute} ${hour} * * ${sortWeekdayValues(input.weeklyDays).join(',') || '1'}`
    case 'monthly':
      return `${minute} ${hour} ${Math.min(Math.max(Number.parseInt(input.monthlyDay, 10) || 1, 1), 31)} * *`
    case 'advanced':
      return input.cronExpression.trim()
    default:
      return input.cronExpression.trim()
  }
}

export function formatIntervalLabel(intervalMinutes: number | null): string {
  if (!intervalMinutes) {
    return t('Custom interval')
  }

  if (intervalMinutes % 1440 === 0) {
    const days = intervalMinutes / 1440
    return tn('Every {count} day', 'Every {count} days', days)
  }

  if (intervalMinutes % 60 === 0) {
    const hours = intervalMinutes / 60
    return tn('Every {count} hour', 'Every {count} hours', hours)
  }

  return tn('Every {count} minute', 'Every {count} minutes', intervalMinutes)
}

export function formatCronHumanText(cronExpression: string | null): string | null {
  if (!cronExpression) {
    return null
  }

  try {
    return cronstrue.toString(cronExpression, {
      throwExceptionOnParseError: true,
      locale: getLocale(),
      use24HourTimeFormat: false,
    })
  } catch {
    return null
  }
}

export function formatScheduleSummary(job: ScheduleJob): string {
  if (job.scheduleMode === 'cron') {
    return `${formatCronHumanText(job.cronExpression) ?? job.cronExpression ?? t('Custom cron')}${job.timezone ? ` - ${job.timezone}` : ''}`
  }

  return formatIntervalLabel(job.intervalMinutes)
}

export function formatScheduleShortLabel(job: ScheduleJob): string {
  if (job.scheduleMode === 'cron') {
    return formatCronHumanText(job.cronExpression) ?? t('Custom cron')
  }

  return formatIntervalLabel(job.intervalMinutes)
}

export function formatDraftScheduleSummary(input: {
  preset: SchedulePreset
  intervalMinutes: string
  timeOfDay: string
  hourlyMinute: string
  weeklyDays: string[]
  monthlyDay: string
  cronExpression: string
  timezone: string
}): string {
  if (input.preset === 'interval') {
    const parsedInterval = Number.parseInt(input.intervalMinutes, 10)
    return formatIntervalLabel(Number.isNaN(parsedInterval) ? null : parsedInterval)
  }

  const builtCronExpression = buildCronExpressionFromPreset(input)
  const humanText = formatCronHumanText(builtCronExpression)

  return builtCronExpression
    ? `${humanText ?? builtCronExpression} - ${input.timezone.trim() || 'UTC'}`
    : t('Choose a schedule')
}

export function toUpdateScheduleRequest(data: CreateScheduleJobRequest): UpdateScheduleJobRequest {
  if (data.scheduleMode === 'cron') {
    return {
      ...data,
      description: data.description ?? null,
      agentSlug: data.agentSlug ?? null,
      model: data.model ?? null,
      intervalMinutes: null,
    }
  }

  return {
    ...data,
    description: data.description ?? null,
    agentSlug: data.agentSlug ?? null,
    model: data.model ?? null,
    cronExpression: null,
    timezone: null,
  }
}

export function formatTimestamp(value: number | null): string {
  if (!value) {
    return t('Never')
  }

  return `${new Date(value).toLocaleString(intlLocale())} (${formatRelativeTime(value)})`
}

export function formatRunDuration(
  run: Pick<ScheduleRun, 'startedAt' | 'finishedAt'>,
  now: number = Date.now(),
): string {
  return formatDuration((run.finishedAt ?? now) - run.startedAt)
}

export function getJobStatusTone(job: ScheduleJob): string {
  return job.enabled ? 'bg-success/10 text-success border-success/20' : 'bg-muted text-muted-foreground border-border'
}

export function hasSkillMetadata(job?: ScheduleJob | null): boolean {
  if (!job?.skillMetadata) {
    return false
  }

  return job.skillMetadata.skillSlugs.length > 0 || Boolean(job.skillMetadata.notes?.trim())
}

export function matchesScheduleJobSearch(job: ScheduleJob & { repoName?: string }, searchTerm: string): boolean {
  const term = searchTerm.trim().toLowerCase()
  if (!term) return true
  return [job.name, job.description, job.repoName].some((field) => field?.toLowerCase().includes(term))
}

export const DELETE_SCHEDULE_DESCRIPTION = msg(
  'This removes the job definition and all recorded run history for it. Any kept or shared worktrees are removed after their pending changes are committed to their branches; the branches are kept.',
)
