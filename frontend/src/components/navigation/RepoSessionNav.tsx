import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Archive, Bell, ChevronDown, ChevronRight, HelpCircle, Loader2, MoreVertical, Pin, PinOff, Plus, X } from 'lucide-react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useToggleSessionPin } from '@/hooks/useSessionPins'
import { useSetSessionsArchived } from '@/hooks/useSessionArchive'
import { SessionStatusIndicator } from '@/components/ui/session-status-indicator'
import { RepoActivityIndicator } from '@/components/activity/RepoActivityIndicator'
import { useForms, usePermissions } from '@/contexts/event-context'
import { useCreateSession } from '@/hooks/useOpenCode'
import { useRepoSiblings } from '@/hooks/useRepoSiblings'
import { useSidebarRepoGroups } from '@/hooks/useSidebarRepoGroups'
import { isSessionUnviewed, useSessionViews } from '@/hooks/useSessionViews'
import { attentionKey, isSessionUnread, useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useSessionStatus, useSessionStatusForSession } from '@/stores/sessionStatusStore'
import { buildWorktreeActivity, type ActiveWorktree } from '@/lib/activeWork'
import { cn, formatShortRelativeTime, getRepoBranchLabel, getRepoDisplayName } from '@/lib/utils'
import { getRepoPath, getSessionPath } from '@/lib/navigation'
import {
  isCurrentSessionItem,
  isRepoReady,
  type SidebarSessionItem,
} from '@/components/navigation/sidebar-session-tree'
import type { Repo } from '@/api/types'
import { t } from '@/i18n/translate'

const OPEN_REPO_HEADER_STYLE: CSSProperties = {
  background: 'color-mix(in srgb, var(--color-primary) 15%, var(--color-card))',
}

function OpenRepoRail() {
  return <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px] bg-primary" />
}

interface RepoNavGroupProps {
  name: string
  branch?: string | null
  isWorktree?: boolean
  isOpen: boolean
  isCurrent: boolean
  onOpenRepo: () => void
  onToggle?: () => void
  indicator?: ReactNode
  actions?: ReactNode
  children?: ReactNode
}

export function RepoNavGroup({
  name,
  branch,
  isWorktree,
  isOpen,
  isCurrent,
  onOpenRepo,
  onToggle,
  indicator,
  actions,
  children,
}: RepoNavGroupProps) {
  return (
    <div className="relative">
      <div
        data-current={isCurrent}
        className={cn(
          'group/repo relative flex h-[52px] items-stretch border-b border-border bg-card',
          isOpen && 'sticky top-0 z-10',
        )}
        style={isOpen ? OPEN_REPO_HEADER_STYLE : undefined}
      >
        {isOpen && <OpenRepoRail />}
        {onToggle && (
          <button
            type="button"
            aria-expanded={isOpen}
            aria-label={t('Show sessions in {name}', { name })}
            onClick={onToggle}
            className="flex w-9 shrink-0 items-center justify-center pl-1 text-muted-foreground"
          >
            {isOpen ? <ChevronDown className="h-4 w-4 text-primary" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        )}
        <button
          type="button"
          onClick={onOpenRepo}
          aria-current={isCurrent ? 'page' : undefined}
          className={cn(
            'flex min-w-0 flex-1 flex-col justify-center gap-0.5 pr-2 text-left hover:bg-accent/30',
            onToggle ? 'pl-0' : 'pl-4',
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-bold tracking-tight text-highlight">
              {name}
            </span>
            {indicator}
          </span>
          {branch && (
            <span
              className={cn(
                'truncate font-mono text-[11.5px]',
                isWorktree ? 'text-primary' : 'text-muted-foreground',
              )}
            >
              {branch}
            </span>
          )}
        </button>
        {actions && <div className="flex shrink-0 items-stretch">{actions}</div>}
      </div>
      {isOpen && children && (
        <div className="relative">
          <OpenRepoRail />
          {children}
        </div>
      )}
    </div>
  )
}

interface SessionNavRowProps {
  item: SidebarSessionItem
  isCurrent: boolean
  onSelect: (path: string) => void
  repoLabel?: string
  serverLabel?: string
  stackRepoLabel?: boolean
}

function UnviewedDot({ label }: { label: string }) {
  return <span role="img" aria-label={label} className="block h-[7px] w-[7px] rounded-full bg-warning" />
}

export function SessionNavRow({ item, isCurrent, onSelect, repoLabel, serverLabel, stackRepoLabel = false }: SessionNavRowProps) {
  const { hasForSession: hasPermission } = usePermissions()
  const { hasForSession: hasForm } = useForms()
  const serverId = item.serverId ?? LOCAL_OPENCODE_SERVER_ID
  const isLocal = serverId === LOCAL_OPENCODE_SERVER_ID
  const { data: sessionViews } = useSessionViews(isLocal)
  const record = useSessionAttentionStore((state) => state.records[attentionKey(serverId, item.session.id)])
  const baseline = useSessionAttentionStore((state) => state.baselines[serverId])
  useEffect(() => {
    if (!isLocal && baseline === undefined) useSessionAttentionStore.getState().ensureBaseline(serverId, Date.now())
  }, [baseline, isLocal, serverId])
  const ownsActivity = useSessionStatus((state) =>
    (state.sessionServers.get(item.session.id) ?? LOCAL_OPENCODE_SERVER_ID) === serverId,
  )
  const isIdle = useSessionStatusForSession(ownsActivity ? item.session.id : undefined).type === 'idle'
  const isUnviewed = !isCurrent && isIdle && (isLocal
    ? isSessionUnviewed(item.session, sessionViews, record)
    : isSessionUnread({ record, baseline, activityAt: item.session.time.idle ?? item.session.time.updated }))
  const branchLabel = item.worktreeBranch ?? item.branchLabel

  return (
    <div className="group/row relative">
      <button
        type="button"
        onClick={() => onSelect(item.path)}
        aria-current={isCurrent ? 'page' : undefined}
        title={branchLabel ? `${item.repoLabel} · ${branchLabel}` : item.repoLabel}
        className={cn(
          'flex w-full items-center gap-2 pl-4 text-left text-[13.5px] text-foreground hover:bg-accent/50 group-hover/row:bg-accent/50',
          stackRepoLabel ? 'min-h-12 py-1.5 pr-2' : 'h-9 pr-3.5',
          isCurrent && 'bg-primary/25 font-semibold group-hover/row:bg-primary/25',
        )}
      >
        <span className="flex w-3 shrink-0 items-center justify-center">
          {isUnviewed ? (
            <UnviewedDot label={t('New reply')} />
          ) : (
            item.isPinned && <Pin className="h-3 w-3" aria-label={t('Pinned')} />
          )}
        </span>
        {stackRepoLabel ? (
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className={cn('min-w-0 flex-1 truncate', isUnviewed && 'font-bold')}>
                {item.session.title || t('Untitled Session')}
              </span>
              <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground group-hover/row:invisible group-has-[[data-state=open]]/row:invisible">
                {formatShortRelativeTime(new Date(item.session.time.updated))}
              </span>
            </span>
            {repoLabel && (
              <span className="block truncate text-[11.5px] leading-tight">
                <span className="text-highlight">{repoLabel}</span>
                {serverLabel && <span className="text-muted-foreground"> · {serverLabel}</span>}
              </span>
            )}
          </span>
        ) : (
          <>
            <span className={cn('min-w-0 flex-1 truncate', isUnviewed && 'font-bold')}>
              {item.session.title || t('Untitled Session')}
            </span>
            {repoLabel && (
              <span className="max-w-24 shrink-0 truncate text-xs text-highlight">{repoLabel}</span>
            )}
          </>
        )}
        {item.worktreeBranch && (
          <span className="max-w-24 shrink-0 truncate font-mono text-[11px] text-primary">
            {item.worktreeBranch}
          </span>
        )}
        {ownsActivity && <SessionStatusIndicator sessionID={item.session.id} />}
        {ownsActivity && hasPermission(item.session.id) && (
          <Bell className="h-3 w-3 shrink-0 text-highlight" aria-label={t('Pending permission')} />
        )}
        {ownsActivity && hasForm(item.session.id) && (
          <HelpCircle className="h-3 w-3 shrink-0 text-info" aria-label={t('Pending form')} />
        )}
        {!stackRepoLabel && (
          <span className="ml-auto min-w-[30px] shrink-0 text-right text-xs tabular-nums text-muted-foreground group-hover/row:invisible group-has-[[data-state=open]]/row:invisible">
            {formatShortRelativeTime(new Date(item.session.time.updated))}
          </span>
        )}
      </button>
      <SessionNavRowMenu item={item} />
    </div>
  )
}

function SessionNavRowMenu({ item }: { item: SidebarSessionItem }) {
  const togglePin = useToggleSessionPin()
  const setArchived = useSetSessionsArchived()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('Session actions')}
          className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100 data-[state=open]:bg-accent data-[state=open]:opacity-100"
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {!item.serverId && (
          <DropdownMenuItem
            onClick={() =>
              togglePin.mutate({
                sessionId: item.session.id,
                directory: item.session.location.directory,
                pinned: !item.isPinned,
              })
            }
          >
            {item.isPinned ? <PinOff className="mr-2 h-4 w-4" /> : <Pin className="mr-2 h-4 w-4" />}
            {item.isPinned ? t('Unpin') : t('Pin to top')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onClick={() =>
            setArchived.mutate({ sessionIDs: [item.session.id], archived: true, serverId: item.serverId ?? LOCAL_OPENCODE_SERVER_ID })
          }
        >
          <Archive className="mr-2 h-4 w-4" />
          {t('Archive')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function SessionNavStatus({ children }: { children: ReactNode }) {
  return <div className="flex h-10 items-center pl-4 text-xs text-muted-foreground">{children}</div>
}

export function SessionNavLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-9 w-full items-center pl-4 text-left text-xs text-muted-foreground hover:bg-accent/50"
    >
      {children}
    </button>
  )
}

export function SearchClearButton({ onClear }: { onClear: () => void }) {
  return (
    <button
      type="button"
      aria-label={t('Clear search')}
      onClick={onClear}
      className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
    >
      <X className="h-4 w-4" />
    </button>
  )
}

interface RepoSessionListProps {
  repo: Repo
  onSelectSession: (path: string) => void
}

function useRepoSessionWorktrees(repo: Repo) {
  const siblings = useRepoSiblings(repo.isWorktree ? undefined : repo.id)
  const worktrees = useMemo(
    () =>
      repo.isWorktree
        ? undefined
        : buildWorktreeActivity([repo], [{ data: siblings.data }]).filter(
            (worktree) => !worktree.isSchedule,
          ),
    [repo, siblings.data],
  )
  return { siblings, worktrees }
}

function RepoUnviewedIndicator({ repo }: { repo: Repo }) {
  const location = useLocation()
  const { worktrees } = useRepoSessionWorktrees(repo)
  const repos = useMemo(() => [repo], [repo])
  const { groups } = useSidebarRepoGroups({ repos, worktrees })
  const { data: sessionViews } = useSessionViews()
  const items = groups[0]?.items
  const records = useSessionAttentionStore((state) => state.records)
  const hasUnviewed = useSessionStatus((state) =>
    (items ?? []).some(
      (item) =>
        !isCurrentSessionItem(item, location.pathname) &&
        (state.sessionServers.has(item.session.id) || (state.statuses.get(item.session.id)?.type ?? 'idle') === 'idle') &&
        isSessionUnviewed(item.session, sessionViews, records[attentionKey(LOCAL_OPENCODE_SERVER_ID, item.session.id)]),
    ),
  )

  return hasUnviewed ? <UnviewedDot label={t('New reply')} /> : null
}

function RepoSessionList({ repo, onSelectSession }: RepoSessionListProps) {
  const { siblings, worktrees } = useRepoSessionWorktrees(repo)

  if (siblings.isLoading) return <SessionNavStatus>{t('Loading sessions...')}</SessionNavStatus>
  if (siblings.isError && siblings.data === undefined)
    return <SessionNavStatus>{t('Failed to load sessions')}</SessionNavStatus>

  return <RepoSessionListItems repo={repo} worktrees={worktrees} onSelectSession={onSelectSession} />
}

interface RepoSessionListItemsProps {
  repo: Repo
  worktrees?: ActiveWorktree[]
  onSelectSession: (path: string) => void
}

function RepoSessionListItems({ repo, worktrees, onSelectSession }: RepoSessionListItemsProps) {
  const location = useLocation()
  const repos = useMemo(() => [repo], [repo])
  const { groups, isLoading, isError, hasMore } = useSidebarRepoGroups({ repos, worktrees })
  const items = groups[0]?.items ?? []

  if (isLoading) return <SessionNavStatus>{t('Loading sessions...')}</SessionNavStatus>
  if (isError) return <SessionNavStatus>{t('Failed to load sessions')}</SessionNavStatus>
  if (items.length === 0) return <SessionNavStatus>{t('No sessions')}</SessionNavStatus>

  return (
    <>
      {items.map((item) => (
        <SessionNavRow
          key={item.key}
          item={item}
          isCurrent={isCurrentSessionItem(item, location.pathname)}
          onSelect={onSelectSession}
        />
      ))}
      {hasMore && (
        <SessionNavLink onClick={() => onSelectSession(getRepoPath(repo.id))}>{t('All sessions')}</SessionNavLink>
      )}
    </>
  )
}

interface RepoSessionNavListProps {
  repos: Repo[]
  activeRepoId: number | null
  isVisible: boolean
  onOpenRepo: (repoId: number) => void
  onSelectSession: (path: string) => void
  renderActions?: (repo: Repo) => ReactNode
}

export function RepoSessionNavList({
  repos,
  activeRepoId,
  isVisible,
  onOpenRepo,
  onSelectSession,
  renderActions,
}: RepoSessionNavListProps) {
  const [expandedRepoId, setExpandedRepoId] = useState<number | null>(null)

  useEffect(() => {
    if (isVisible && activeRepoId !== null) setExpandedRepoId(activeRepoId)
  }, [isVisible, activeRepoId])

  return (
    <div className="flex flex-col">
      {repos.map((repo) => {
        const isExpanded = expandedRepoId === repo.id
        const ready = isRepoReady(repo)
        return (
          <RepoNavGroup
            key={repo.id}
            name={getRepoDisplayName(repo)}
            branch={getRepoBranchLabel(repo)}
            isWorktree={repo.isWorktree}
            isOpen={isExpanded}
            isCurrent={repo.id === activeRepoId}
            onOpenRepo={() => onOpenRepo(repo.id)}
            onToggle={() => setExpandedRepoId((current) => (current === repo.id ? null : repo.id))}
            indicator={
              <>
                <RepoActivityIndicator repo={repo} />
                {!isExpanded && ready && <RepoUnviewedIndicator repo={repo} />}
              </>
            }
            actions={ready ? renderActions?.(repo) : undefined}
          >
            {ready ? (
              <RepoSessionList repo={repo} onSelectSession={onSelectSession} />
            ) : (
              <SessionNavStatus>{t('Repository not ready')}</SessionNavStatus>
            )}
          </RepoNavGroup>
        )
      })}
    </div>
  )
}

interface NewSessionButtonProps {
  directory: string
  label: string
  onOpenSession: (path: string) => void
  sessionPath: (sessionId: string) => string
  serverId?: string
}

export function NewSessionButton({
  directory,
  label,
  onOpenSession,
  sessionPath,
  serverId,
}: NewSessionButtonProps) {
  const createSession = useCreateSession(
    directory,
    (session) => {
      onOpenSession(sessionPath(session.id))
    },
    serverId,
  )

  const isCreating = createSession.isPending

  return (
    <button
      type="button"
      title={t('New session')}
      aria-label={t('New session in {name}', { name: label })}
      aria-busy={isCreating}
      disabled={isCreating}
      onClick={() => createSession.mutate({ agent: undefined })}
      className="group/new flex w-11 shrink-0 cursor-pointer items-center justify-center outline-none disabled:cursor-default"
    >
      <span
        className={cn(
          'flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors',
          'group-hover/new:bg-accent group-hover/new:text-primary',
          'group-focus-visible/new:ring-[3px] group-focus-visible/new:ring-ring/50',
          'group-data-[current=true]/repo:bg-primary group-data-[current=true]/repo:text-primary-foreground',
          'group-data-[current=true]/repo:group-hover/new:bg-primary/90 group-data-[current=true]/repo:group-hover/new:text-primary-foreground',
          'group-disabled/new:opacity-60',
        )}
      >
        {isCreating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
      </span>
    </button>
  )
}

interface LocalRepoNewSessionButtonProps {
  repo: Repo
  onOpenSession: (path: string) => void
}

export function LocalRepoNewSessionButton({ repo, onOpenSession }: LocalRepoNewSessionButtonProps) {
  return (
    <NewSessionButton
      directory={repo.fullPath}
      label={getRepoDisplayName(repo)}
      sessionPath={(sessionId) => getSessionPath(repo.id, sessionId)}
      onOpenSession={onOpenSession}
    />
  )
}
