import type { LucideIcon } from 'lucide-react'
import { BookOpen, ChartColumn, Cpu, Gauge, Plug, Sparkles, ShieldOff, CalendarClock, GitCommitHorizontal, SquareTerminal, Settings, LogOut, Bot, Folder, Home, List, Play, Globe, KeyRound, Layers } from 'lucide-react'
import { ASSISTANT_REPO_ID } from '@opencode-manager/shared/utils'
import { getAssistantPath, isAssistantPath } from '@/lib/navigation'
import { t } from '@/i18n/translate'

export interface NavItem {
  key: string
  label: string
  icon: LucideIcon
  to?: string
  dialog?: string
  panelTool?: string
  danger?: boolean
  surface?: 'mobile'
}

export interface NavPrimaryCta {
  key: string
  label: string
  icon: LucideIcon
  to: string
  variant?: 'primary' | 'secondary'
}

export interface NavModel {
  primary: NavPrimaryCta[]
  items: NavItem[]
}

function getAssistantNavItem(): NavPrimaryCta {
  return {
    key: 'assistant',
    label: t('Assistant'),
    icon: Bot,
    to: getAssistantPath(),
    variant: 'secondary',
  }
}

function getHomeItem(): NavItem {
  return { key: 'home', label: t('Home'), icon: Home, to: '/' }
}

export function getOverviewItems(): NavItem[] {
  return [
    { key: 'stats', label: t('Statistics'), icon: ChartColumn, to: '/stats' },
    { key: 'usage', label: t('Usage'), icon: Gauge, to: '/usage' },
    { key: 'system', label: t('System status'), icon: Cpu, to: '/system' },
  ]
}

function getBaseItems(): NavItem[] {
  return [
    { key: 'usage-analytics', label: t('Usage analytics'), icon: ChartColumn },
    { key: 'settings', label: t('Settings'), icon: Settings },
    { key: 'logout', label: t('Logout'), icon: LogOut },
  ]
}

const SESSION_DETAIL_PATH = /^\/repos\/(\d+)\/sessions\/[^/]+$/
const SERVER_SESSION_DETAIL_PATH = /^\/servers\/[^/]+\/sessions\/[^/]+$/
const SERVER_PROJECT_PATH = /^\/servers\/[^/]+\/projects$/

const NON_TOOL_ITEM_KEYS = new Set(['home', 'usage-analytics', 'settings', 'logout'])

const MANAGER_ONLY_ITEM_KEYS: ReadonlySet<string> = new Set([
  'preview',
  'walkthrough',
  'actions',
  'reset-permissions',
  'schedules',
  'all-schedules',
])

export function isManagerOnlyNavItem(item: NavItem): boolean {
  return MANAGER_ONLY_ITEM_KEYS.has(item.key)
}

function buildMobileSessionItems(pathname: string): NavItem[] {
  const sessionDetailMatch = SESSION_DETAIL_PATH.exec(pathname)
  if (sessionDetailMatch) {
    if (sessionDetailMatch[1] === String(ASSISTANT_REPO_ID)) return []
    return [
      { key: 'multi-runs', label: t('Multi-Runs'), icon: Layers, dialog: 'multiRuns', surface: 'mobile' },
      { key: 'secrets', label: t('Secrets & Variables'), icon: KeyRound, dialog: 'secrets', surface: 'mobile' },
    ]
  }
  if (SERVER_SESSION_DETAIL_PATH.test(pathname)) {
    return [
      { key: 'multi-runs', label: t('Multi-Runs'), icon: Layers, dialog: 'multiRuns', surface: 'mobile' },
      { key: 'server-schedules', label: t('Schedules'), icon: CalendarClock, dialog: 'serverSchedules', surface: 'mobile' },
    ]
  }
  return []
}

export function buildToolItems(pathname: string): NavItem[] {
  const routeItems = buildNavModel(pathname).items.filter((item) => !NON_TOOL_ITEM_KEYS.has(item.key))
  return [
    { key: 'sessions', label: t('Sessions'), icon: List, panelTool: 'sessions' },
    ...routeItems,
    ...buildMobileSessionItems(pathname),
  ]
}

export function toolKeyOf(item: NavItem): string | null {
  return item.panelTool ?? item.dialog ?? null
}

function buildRouteNavModel(pathname: string): NavModel {
  const baseItems = getBaseItems()

  if (SERVER_SESSION_DETAIL_PATH.test(pathname)) {
    return {
      primary: [getAssistantNavItem()],
      items: [
        { key: 'files', label: t('Files'), icon: Folder, dialog: 'files' },
        { key: 'mcp', label: 'MCP', icon: Plug, dialog: 'mcp' },
        { key: 'skills', label: t('Skills'), icon: Sparkles, dialog: 'skills' },
        { key: 'source-control', label: t('Source Control'), icon: GitCommitHorizontal, dialog: 'sourceControl' },
        { key: 'terminal', label: t('Terminal'), icon: SquareTerminal, dialog: 'terminal' },
        { key: 'session-usage', label: t('Session usage'), icon: Gauge, dialog: 'usage' },
        ...baseItems,
      ],
    }
  }

  if (SERVER_PROJECT_PATH.test(pathname)) {
    return {
      primary: [getAssistantNavItem()],
      items: [
        { key: 'files', label: t('Files'), icon: Folder, dialog: 'files' },
        { key: 'mcp', label: 'MCP', icon: Plug, dialog: 'mcp' },
        { key: 'skills', label: t('Skills'), icon: Sparkles, dialog: 'skills' },
        { key: 'source-control', label: t('Source Control'), icon: GitCommitHorizontal, dialog: 'sourceControl' },
        { key: 'terminal', label: t('Terminal'), icon: SquareTerminal, dialog: 'terminal' },
        ...baseItems,
      ],
    }
  }

  const repoDetailMatch = /^\/repos\/(\d+)$/.exec(pathname)
  if (repoDetailMatch) {
    const id = repoDetailMatch[1]
    const items: NavItem[] = [
      { key: 'files', label: t('Files'), icon: Folder, dialog: 'files' },
      { key: 'mcp', label: 'MCP', icon: Plug, dialog: 'mcp' },
      { key: 'skills', label: t('Skills'), icon: Sparkles, dialog: 'skills' },
      { key: 'secrets', label: t('Secrets'), icon: KeyRound, dialog: 'secrets' },
      { key: 'reset-permissions', label: t('Reset Permissions'), icon: ShieldOff, dialog: 'resetPermissions', danger: true },
      { key: 'schedules', label: t('Schedules'), icon: CalendarClock, to: `/repos/${id}/schedules`, panelTool: 'schedules' },
      { key: 'source-control', label: t('Source Control'), icon: GitCommitHorizontal, dialog: 'sourceControl' },
      { key: 'terminal', label: t('Terminal'), icon: SquareTerminal, dialog: 'terminal' },
      { key: 'actions', label: t('Actions'), icon: Play, dialog: 'actions' },
      { key: 'preview', label: t('Preview'), icon: Globe, dialog: 'preview' },
      ...getOverviewItems(),
      ...baseItems,
    ]

    return {
      primary: [getAssistantNavItem()],
      items,
    }
  }

  const sessionDetailMatch = SESSION_DETAIL_PATH.exec(pathname)
  if (sessionDetailMatch) {
    const repoId = sessionDetailMatch[1]
    const isAssistantRepo = repoId === String(ASSISTANT_REPO_ID)
    const items: NavItem[] = [
      { key: 'files', label: t('Files'), icon: Folder, dialog: 'files' },
      { key: 'mcp', label: 'MCP', icon: Plug, dialog: 'mcp' },
      { key: 'skills', label: t('Skills'), icon: Sparkles, dialog: 'skills' },
      { key: 'reset-permissions', label: t('Reset Permissions'), icon: ShieldOff, dialog: 'resetPermissions', danger: true },
      { key: 'schedules', label: t('Schedules'), icon: CalendarClock, to: `/repos/${repoId}/schedules`, panelTool: 'schedules' },
      { key: 'source-control', label: t('Source Control'), icon: GitCommitHorizontal, dialog: 'sourceControl' },
      { key: 'terminal', label: t('Terminal'), icon: SquareTerminal, dialog: 'terminal' },
      { key: 'walkthrough', label: t('Walkthrough'), icon: BookOpen, dialog: 'walkthrough' },
      ...(isAssistantRepo
        ? []
        : [{ key: 'actions', label: t('Actions'), icon: Play, dialog: 'actions' }]),
      { key: 'preview', label: t('Preview'), icon: Globe, dialog: 'preview' },
      ...getOverviewItems(),
      { key: 'session-usage', label: t('Session usage'), icon: Gauge, dialog: 'usage' },
      ...baseItems,
    ]

    return {
      primary: [getAssistantNavItem()],
      items,
    }
  }

  if (isAssistantPath(pathname)) {
    const items: NavItem[] = [
      { key: 'files', label: t('Files'), icon: Folder, dialog: 'files' },
      { key: 'mcp', label: 'MCP', icon: Plug, dialog: 'mcp' },
      { key: 'skills', label: t('Skills'), icon: Sparkles, dialog: 'skills' },
      { key: 'reset-permissions', label: t('Reset Permissions'), icon: ShieldOff, dialog: 'resetPermissions', danger: true },
      { key: 'schedules', label: t('Schedules'), icon: CalendarClock, to: '/repos/0/schedules', panelTool: 'schedules' },
      { key: 'source-control', label: t('Source Control'), icon: GitCommitHorizontal, dialog: 'sourceControl' },
      { key: 'terminal', label: t('Terminal'), icon: SquareTerminal, dialog: 'terminal' },
      { key: 'preview', label: t('Preview'), icon: Globe, dialog: 'preview' },
      ...getOverviewItems(),
      ...baseItems,
    ]

    return {
      primary: [getAssistantNavItem()],
      items,
    }
  }

  if (pathname === '/') {
    return {
      primary: [getAssistantNavItem()],
      items: [
        { key: 'all-schedules', label: t('All Schedules'), icon: CalendarClock, to: '/schedules' },
        ...getOverviewItems(),
        { key: 'files', label: t('Files'), icon: Folder, dialog: 'files' },
        ...baseItems,
      ],
    }
  }

  return {
    primary: [getAssistantNavItem()],
    items: baseItems,
  }
}

export function buildNavModel(pathname: string): NavModel {
  const { primary, items } = buildRouteNavModel(pathname)
  return { primary, items: [getHomeItem(), ...items] }
}
