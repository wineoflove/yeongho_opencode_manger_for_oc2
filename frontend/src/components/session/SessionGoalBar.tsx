import { useState } from 'react'
import { ChevronDown, ChevronUp, Target } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useSessionGoal, useSessionGoalCommand } from '@/hooks/useSessionGoals'
import { getGoalRoundsLabel, getGoalStatusTitle } from '@opencode-manager/shared/notifications'
import type { GoalStatus } from '@opencode-manager/shared/opencode'
import { t } from '@/i18n/translate'

const STATUS_CHIP_CLASSES = {
  active: 'bg-highlight text-highlight-foreground border-highlight',
  paused: 'bg-warning/15 text-warning border-warning/40',
  complete: 'bg-success/15 text-success border-success/40',
} satisfies Record<GoalStatus, string>

const GOAL_BUTTON_CLASSES = 'h-6 px-2 text-xs'

export function SessionGoalBar({ sessionID, directory }: { sessionID: string; directory?: string }) {
  const { data } = useSessionGoal(sessionID, directory)
  const goalCommand = useSessionGoalCommand(directory)
  const [expanded, setExpanded] = useState(false)

  if (!data?.supported || !data.goal) return null

  const goal = data.goal
  const pending = goalCommand.isPending
  const update = (action: 'pause' | 'resume' | 'clear') => {
    goalCommand.mutate({ sessionID, text: action })
  }

  return (
    <div className="mb-1 flex flex-col gap-1 rounded-lg border border-border bg-card px-2 py-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant="outline"
          className={`gap-1 px-2 py-0.5 font-medium ${STATUS_CHIP_CLASSES[goal.status]}`}
        >
          <Target className="h-3 w-3" />
          {t(getGoalStatusTitle(goal.status))}
        </Badge>

        {goal.status === 'active' && <span className="text-muted-foreground">{getGoalRoundsLabel(goal)}</span>}

        <div className="ml-auto flex items-center gap-1">
          {goal.status === 'active' && (
            <Button
              variant="ghost"
              size="sm"
              className={GOAL_BUTTON_CLASSES}
              disabled={pending}
              onClick={() => update('pause')}
            >
              {t('Pause')}
            </Button>
          )}
          {goal.status === 'paused' && (
            <Button
              variant="ghost"
              size="sm"
              className={GOAL_BUTTON_CLASSES}
              disabled={pending}
              onClick={() => update('resume')}
            >
              {t('Resume')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className={`${GOAL_BUTTON_CLASSES} text-destructive hover:text-destructive`}
            disabled={pending}
            onClick={() => update('clear')}
          >
            {t('Clear')}
          </Button>
        </div>
      </div>

      {goal.status !== 'complete' && (
        <div className="flex items-start gap-1">
          <p className={`min-w-0 flex-1 text-muted-foreground ${expanded ? 'whitespace-pre-wrap break-words' : 'truncate'}`}>
            {goal.objective}
          </p>
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-label={expanded ? t('Collapse goal objective') : t('Expand goal objective')}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>
      )}

      {goal.reason && (
        <p className="truncate text-muted-foreground" title={goal.reason}>
          {goal.reason}
        </p>
      )}
    </div>
  )
}
