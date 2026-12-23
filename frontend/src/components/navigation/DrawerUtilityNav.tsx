import { CalendarClock } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { useUnreadScheduleRuns } from '@/hooks/useSchedules'
import { t } from '@/i18n/translate'
import { cn } from '@/lib/utils'
import { getOverviewItems, type NavItem } from './moreDrawerItems'

interface DrawerUtilityNavProps {
  onNavigate: (path: string) => void
}

function buildUtilityItems(): NavItem[] {
  return [
    { key: 'all-schedules', label: t('Schedules'), icon: CalendarClock, to: '/schedules' },
    ...getOverviewItems(),
  ]
}

export function DrawerUtilityNav({ onNavigate }: DrawerUtilityNavProps) {
  const { pathname } = useLocation()
  const { data: unreadReports } = useUnreadScheduleRuns()
  const unreadReportCount = unreadReports?.total ?? 0

  return (
    <nav aria-label={t('Main navigation')} className="grid grid-cols-2 gap-1">
      {buildUtilityItems().map((item) => {
        const Icon = item.icon
        const to = item.to ?? '/'
        const isCurrent = pathname === to
        const showUnread = item.key === 'all-schedules' && unreadReportCount > 0
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onNavigate(to)}
            aria-current={isCurrent ? 'page' : undefined}
            className={cn(
              'flex min-h-11 min-w-0 items-center gap-2 rounded-xl px-3 text-start text-sm transition-colors hover:bg-accent hover:text-foreground',
              isCurrent ? 'bg-accent text-foreground' : 'text-muted-foreground',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {showUnread && (
              <span
                role="img"
                aria-label={t('{count} unread', { count: unreadReportCount })}
                className="size-2 shrink-0 rounded-full bg-info"
              />
            )}
          </button>
        )
      })}
    </nav>
  )
}
