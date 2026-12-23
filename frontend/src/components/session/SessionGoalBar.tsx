import { useState } from 'react'
import { ChevronDown, ChevronUp, Target } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useManagerSessionGoal, useManagerSessionGoalAction, useSessionGoal, useSessionGoalCommand } from '@/hooks/useSessionGoals'
import { getGoalOutcomeReason, getGoalOutcomeTitle, getGoalRoundsLabel, getGoalStatusTitle, getGoalTokenLabel, getGoalTurnLabel } from '@opencode-manager/shared/notifications'
import type { GoalStatus } from '@opencode-manager/shared/opencode'
import { isOpenSessionGoal, type SessionGoalStatus } from '@opencode-manager/shared/schemas'
import { t } from '@/i18n/translate'

const STATUS_CHIP_CLASSES = {
  active: 'bg-highlight text-highlight-foreground border-highlight',
  paused: 'bg-warning/15 text-warning border-warning/40',
  complete: 'bg-success/15 text-success border-success/40',
  completed: 'bg-success/15 text-success border-success/40',
  blocked: 'bg-destructive/15 text-destructive border-destructive/40',
  stopped: 'bg-muted text-muted-foreground border-border',
} satisfies Record<GoalStatus | SessionGoalStatus, string>

const GOAL_BUTTON_CLASSES = 'h-6 px-2 text-xs'

export function SessionGoalBar({ sessionID, directory }: { sessionID: string; directory?: string }) {
  const { data } = useSessionGoal(sessionID, directory)
  const { data: managerGoal } = useManagerSessionGoal(sessionID, directory)
  const goalCommand = useSessionGoalCommand(directory)
  const managerGoalAction = useManagerSessionGoalAction()
  const [expanded, setExpanded] = useState(false)
  const [dismissedManagerGoalId, setDismissedManagerGoalId] = useState<number | null>(null)

  const nativeGoal = data?.supported ? data.goal : null
  const legacy = managerGoal && (isOpenSessionGoal(managerGoal) || !nativeGoal) ? managerGoal : null
  const goal = legacy ?? nativeGoal
  if (!goal || (legacy && dismissedManagerGoalId === legacy.id && !isOpenSessionGoal(legacy))) return null

  const open = legacy ? isOpenSessionGoal(legacy) : goal.status !== 'complete'
  const pending = legacy ? managerGoalAction.isPending : goalCommand.isPending
  const reason = legacy ? getGoalOutcomeReason(legacy) : nativeGoal?.reason
  const rounds = legacy ? getGoalTurnLabel(legacy) : nativeGoal && getGoalRoundsLabel(nativeGoal)
  const tokens = legacy ? getGoalTokenLabel(legacy) : null
  const update = (action: 'pause' | 'resume' | 'clear') => {
    if (legacy) {
      if (action === 'clear' && !isOpenSessionGoal(legacy)) setDismissedManagerGoalId(legacy.id)
      else managerGoalAction.mutate({ id: legacy.id, action: action === 'clear' ? 'cancel' : action })
    } else {
      goalCommand.mutate({ sessionID, text: action })
    }
  }

  return (
    <div className="mb-1 flex flex-col gap-1 rounded-lg border border-border bg-card px-2 py-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant="outline"
          className={`gap-1 px-2 py-0.5 font-medium ${STATUS_CHIP_CLASSES[goal.status]}`}
        >
          <Target className="h-3 w-3" />
          {t(legacy ? getGoalOutcomeTitle(legacy.status) : nativeGoal ? getGoalStatusTitle(nativeGoal.status) : '')}
        </Badge>

        {goal.status === 'active' && rounds && <span className="text-muted-foreground">{rounds}</span>}
        {legacy && open && tokens && <span className="text-muted-foreground">{tokens}</span>}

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
            {legacy ? (open ? t('Cancel') : t('Dismiss')) : t('Clear')}
          </Button>
        </div>
      </div>

      {open && (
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

      {reason && (
        <p className="truncate text-muted-foreground" title={reason}>
          {reason}
        </p>
      )}
    </div>
  )
}
