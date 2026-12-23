import { describe, expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import type { RepoSibling } from '@opencode-manager/shared/utils'
import {
  LOCAL_OPENCODE_SERVER_ID,
  type OpenCodeServer,
  type OpenCodeServerStatus,
  type SessionPin,
  type SessionViews,
} from '@opencode-manager/shared/schemas'
import { DesktopSessionTree } from './DesktopSessionTree'
import { SessionNavRow } from './RepoSessionNav'
import { connectTestEventStream, renderWithProviders } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { formCreated, permissionAsked } from '@/test/fixtures/events'
import { makeOpenCodeServer, makeRepo, makeSession } from '@/test/fixtures/api'
import type { Repo } from '@/api/types'
import { SIDEBAR_SESSIONS_PER_REPO } from './sidebar-session-tree'
import type { OpenCodeProject } from '@/api/opencode'
import type { FetchRoute } from '@/test/fetchFake'
import { LOCAL_SERVER_LABEL } from './LinkedServersNav'
import { useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useSessionStatus } from '@/stores/sessionStatusStore'

const repoA = makeRepo({ id: 1, name: 'Alpha', fullPath: '/repos/a', localPath: 'repos/a', lastAccessedAt: 20, branch: undefined, currentBranch: undefined })
const repoB = makeRepo({ id: 2, name: 'Beta', fullPath: '/repos/b', localPath: 'repos/b', lastAccessedAt: 10, branch: undefined, currentBranch: undefined })
const repoC = makeRepo({ id: 3, name: 'Gamma', fullPath: '/repos/c', localPath: 'repos/c', lastAccessedAt: 30, branch: undefined, currentBranch: undefined })

function createSession(id: string, directory: string, updated = Date.now()): SessionInfo {
  return makeSession({ id, title: `Session ${id}`, location: { directory }, time: { created: updated - 10000, updated, idle: updated } })
}

const defaultSessions = [
  createSession('a1', '/repos/a'),
  createSession('b1', '/repos/b'),
  createSession('c1', '/repos/c'),
]

interface RenderOptions {
  route?: string
  repos?: Repo[]
  siblings?: RepoSibling[]
  sessions?: SessionInfo[]
  pins?: SessionPin[]
  sessionDetails?: SessionInfo[]
  sessionNextCursor?: string
  sessionSearchError?: boolean
  siblingsError?: boolean
  permissionSessionID?: string
  formSessionID?: string
  servers?: OpenCodeServer[]
  statuses?: OpenCodeServerStatus[]
  projects?: OpenCodeProject[]
  extraRoutes?: FetchRoute[]
  sessionViews?: SessionViews | null
}

function renderTree(options: RenderOptions = {}) {
  const capturedPathname = { current: '' }
  const capturedSearch = { current: '' }
  const sessions = options.sessions ?? defaultSessions
  const searchErrorRoute: FetchRoute[] = options.sessionSearchError
    ? [
        {
          method: 'GET',
          path: '/api/opencode/api/session',
          respond: (request) => {
            if (request.searchParams.get('search') !== null) {
              return { status: 500, json: { error: 'search failed' } }
            }
            const directory = request.searchParams.get('location[directory]')
            return {
              json: {
                data: sessions.filter((session) => directory === null || session.location.directory === directory),
                cursor: {},
              },
            }
          },
        },
      ]
    : []
  const siblingsErrorRoute: FetchRoute[] = options.siblingsError
    ? [{ method: 'GET', path: '/api/repos/:id/siblings', respond: () => ({ status: 500, json: { error: 'siblings failed' } }) }]
    : []
  const result = renderWithProviders(
    <>
      <DesktopSessionTree />
      <LocationCatcher capturedPathname={capturedPathname} capturedSearch={capturedSearch} />
    </>,
    {
      route: options.route ?? '/repos/1',
      events: true,
      fetchRoutes: [
        ...(options.extraRoutes ?? []),
        ...searchErrorRoute,
        ...siblingsErrorRoute,
        {
          method: 'GET',
          path: '/api/session-views',
          respond: () => options.sessionViews === null
            ? { status: 503, json: { error: 'view state unavailable' } }
            : { json: options.sessionViews ?? { trackingStartedAt: Date.now() + 60_000, views: {} } },
        },
        ...appRoutes({
          repos: options.repos ?? [repoA, repoB, repoC],
          siblings: options.siblings ?? [],
          servers: options.servers ?? [],
          statuses: options.statuses ?? [],
          projects: options.projects ?? [],
          sessions,
          sessionDetails: options.sessionDetails,
          pins: options.pins ?? [],
          sessionNextCursor: options.sessionNextCursor,
        }),
      ],
    },
  )
  return { ...result, capturedPathname, capturedSearch }
}

async function pushPendingActions(
  eventStream: ReturnType<typeof renderTree>['eventStream'],
  options: RenderOptions,
): Promise<void> {
  await act(async () => {
    if (options.permissionSessionID) {
      eventStream?.message(
        permissionAsked(
          { id: 'perm-1', sessionID: options.permissionSessionID, action: 'shell', resources: ['ls'], metadata: {} },
          { directory: '/repos/a' },
        ),
      )
    }
    if (options.formSessionID) {
      eventStream?.message(
        formCreated(
          {
            id: 'form-1',
            sessionID: options.formSessionID,
            title: 'Continue',
            fields: [{ key: 'q0', title: 'Confirm', type: 'string', options: [] }],
          },
          { directory: '/repos/a' },
        ),
      )
    }
    await Promise.resolve()
  })
}

function sessionListRequests(fetchFake: ReturnType<typeof renderTree>['fetchFake']) {
  return fetchFake.findRequests('GET', '/api/opencode/api/session')
}

function fetchedDirectories(fetchFake: ReturnType<typeof renderTree>['fetchFake']): Set<string> {
  const directories = sessionListRequests(fetchFake)
    .map((request) => request.searchParams.get('directory'))
    .filter((directory): directory is string => directory !== null)
  return new Set(directories)
}

const toggleFor = (name: string) => screen.getByRole('button', { name: `Show sessions in ${name}` })

const betaHeader = () => screen.getByRole('button', { name: /^Beta/ })

describe('DesktopSessionTree', () => {
  it('keeps identical local and remote session IDs separate after reading a remote reply', async () => {
    const store = useSessionAttentionStore.getState()
    store.ensureBaseline('srv_remote', 10000)
    const session = createSession('same', '/repos/a', 20000)
    const item = {
      key: 'same', session, repoId: 1, repoLabel: 'Alpha', branchLabel: null,
      isWorktree: false, isPinned: false, path: '/repos/1/sessions/same',
    }
    const { queryClient } = renderWithProviders(
      <>
        <SessionNavRow item={item} isCurrent={false} onSelect={() => {}} />
        <SessionNavRow
          item={{ ...item, serverId: 'srv_remote', session: { ...session, title: 'Remote reply' }, path: '/servers/srv_remote/sessions/same' }}
          isCurrent={false}
          onSelect={() => {}}
        />
      </>,
      {
        events: true,
        fetchRoutes: [
          { method: 'GET', path: '/api/session-views', respond: () => ({ json: { trackingStartedAt: 1, views: { same: 25000 } } }) },
          ...appRoutes({ repos: [repoA] }),
        ],
      },
    )
    await waitFor(() => expect(queryClient.getQueryState(['session-views'])?.status).toBe('success'))
    const local = within(screen.getByRole('button', { name: /Session same/ }))
    const remote = within(screen.getByRole('button', { name: /Remote reply/ }))
    expect(local.queryByRole('img', { name: 'New reply' })).toBeNull()
    expect(remote.getByRole('img', { name: 'New reply' })).toBeInTheDocument()
    const activity = useSessionStatus.getState()
    act(() => activity.setStatus(session.id, { type: 'busy' }))
    expect(local.getByRole('img', { name: 'Running' })).toBeInTheDocument()
    expect(remote.queryByRole('img', { name: 'Running' })).toBeNull()
    expect(remote.getByRole('img', { name: 'New reply' })).toBeInTheDocument()
    act(() => activity.setSessionServer(session.id, 'srv_remote'))
    expect(remote.getByRole('img', { name: 'Running' })).toBeInTheDocument()
    expect(local.queryByRole('img', { name: 'Running' })).toBeNull()
    act(() => activity.setStatus(session.id, { type: 'idle' }))
    act(() => store.markViewed('srv_remote', session.id, 25000))
    act(() => queryClient.setQueryData(['session-views'], { trackingStartedAt: 1, views: {} }))
    await local.findByRole('img', { name: 'New reply' })
    expect(remote.queryByRole('img', { name: 'New reply' })).toBeNull()
    act(() => store.setUnread('srv_remote', session.id, true))
    expect(remote.getByRole('img', { name: 'New reply' })).toBeInTheDocument()
    act(() => store.setMuted('srv_remote', session.id, true))
    expect(remote.queryByRole('img', { name: 'New reply' })).toBeNull()
    expect(local.getByRole('img', { name: 'New reply' })).toBeInTheDocument()
  })

  it.each([
    { itemServerId: undefined, contextServerId: 'srv_remote', apiPath: '/api/opencode/api/session/a1', sessionPath: '/repos/1/sessions/a1' },
    { itemServerId: 'srv_remote', contextServerId: LOCAL_OPENCODE_SERVER_ID, apiPath: '/api/opencode/servers/srv_remote/api/session/a1', sessionPath: '/servers/srv_remote/sessions/a1' },
  ])('archives on the row server rather than the context server: $apiPath', async ({ itemServerId, contextServerId, apiPath, sessionPath }) => {
    const user = userEvent.setup()
    const { fetchFake } = renderWithProviders(
      <SessionNavRow
        item={{
          key: 'a1',
          session: createSession('a1', '/repos/a'),
          repoId: 1,
          serverId: itemServerId,
          repoLabel: 'Alpha',
          branchLabel: null,
          isWorktree: false,
          isPinned: false,
          path: sessionPath,
        }}
        isCurrent={false}
        onSelect={() => {}}
      />,
      {
        serverId: contextServerId,
        events: true,
        fetchRoutes: [
          { method: 'GET', path: '/api/session-views', respond: () => ({ json: { trackingStartedAt: Date.now(), views: {} } }) },
          { method: 'PATCH', path: apiPath, respond: () => ({ status: 204 }) },
          ...appRoutes({ repos: [repoA], servers: [], sessions: [] }),
        ],
      },
    )

    await user.click(screen.getByRole('button', { name: 'Session actions' }))
    await user.click(await screen.findByText('Archive'))

    await waitFor(() => expect(fetchFake.lastRequest('PATCH', apiPath)?.body).toEqual({ archived: true }))
    expect(fetchFake.requests.filter((request) => request.method === 'PATCH')).toHaveLength(1)
    expect(fetchFake.unmatchedRequests).toEqual([])
  })

  it('archives a session from the sidebar row menu', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderTree({
      extraRoutes: [
        { method: 'PATCH', path: '/api/opencode/api/session/a1', respond: () => ({ status: 204 }) },
      ],
    })

    await screen.findByRole('button', { name: /^Session a1/ })
    await user.click(screen.getByRole('button', { name: 'Session actions' }))
    await user.click(await screen.findByText('Archive'))

    await waitFor(() => expect(fetchFake.lastRequest('PATCH', '/api/opencode/api/session/a1')?.body).toEqual({ archived: true }))
  })

  it('lists every repo by last access, even inside a repo, with no Recent section', async () => {
    renderTree({ route: '/repos/1' })

    await screen.findByText('Alpha')
    const names = screen
      .getAllByRole('button', { name: /^Show sessions in / })
      .map((button) => button.getAttribute('aria-label'))

    expect(names).toEqual(['Show sessions in Gamma', 'Show sessions in Alpha', 'Show sessions in Beta'])
    expect(screen.queryByText('Recent')).toBeNull()
  })

  it('opens the active repo by default and renders only its sessions', async () => {
    const { fetchFake } = renderTree({ route: '/repos/1' })

    expect(await screen.findByRole('button', { name: /^Session a1/ })).toBeTruthy()
    expect(toggleFor('Alpha')).toHaveAttribute('aria-expanded', 'true')
    expect(toggleFor('Beta')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /^Session b1/ })).toBeNull()
    await waitFor(() => expect(fetchedDirectories(fetchFake)).toEqual(new Set(['/repos/a', '/repos/b', '/repos/c'])))
    expect(sessionListRequests(fetchFake).every((request) => request.searchParams.get('limit') === String(SIDEBAR_SESSIONS_PER_REPO))).toBe(true)
  })

  it('marks an unviewed idle session and the collapsed repo that holds one', async () => {
    renderTree({ sessionViews: { trackingStartedAt: 0, views: { a1: Date.now() + 60_000 } } })

    const viewedRow = await screen.findByRole('button', { name: /^Session a1/ })
    expect(within(viewedRow).queryByRole('img', { name: 'New reply' })).toBeNull()
    expect(await within(betaHeader()).findByRole('img', { name: 'New reply' })).toBeTruthy()
    const activity = useSessionStatus.getState()
    act(() => {
      activity.setSessionServer('b1', 'srv_remote')
      activity.setStatus('b1', { type: 'busy' })
    })
    expect(within(betaHeader()).getByRole('img', { name: 'New reply' })).toBeInTheDocument()
    act(() => activity.setSessionServer('b1', LOCAL_OPENCODE_SERVER_ID))
    expect(within(betaHeader()).queryByRole('img', { name: 'New reply' })).toBeNull()
    act(() => activity.setStatus('b1', { type: 'idle' }))
    const attention = useSessionAttentionStore.getState()
    act(() => attention.setMuted(LOCAL_OPENCODE_SERVER_ID, 'b1', true))
    expect(within(betaHeader()).queryByRole('img', { name: 'New reply' })).toBeNull()
    act(() => attention.setMuted(LOCAL_OPENCODE_SERVER_ID, 'b1', false))

    await userEvent.setup().click(toggleFor('Beta'))
    const unviewedRow = await screen.findByRole('button', { name: /Session b1/ })
    expect(within(unviewedRow).getByRole('img', { name: 'New reply' })).toBeTruthy()
    expect(within(betaHeader()).queryByRole('img', { name: 'New reply' })).toBeNull()
  })

  it('does not mark the current session', async () => {
    renderTree({ route: '/repos/1/sessions/a1', sessionViews: { trackingStartedAt: 0, views: {} } })
    const currentRow = await screen.findByRole('button', { name: /^Session a1/ })
    await within(betaHeader()).findByRole('img', { name: 'New reply' })
    expect(within(currentRow).queryByRole('img', { name: 'New reply' })).toBeNull()
  })

  it('does not mark any session while view state is unknown', async () => {
    const { queryClient } = renderTree({ route: '/repos/2', sessionViews: null })
    await screen.findByRole('button', { name: /^Session b1/ })
    await waitFor(() => expect(queryClient.getQueryState(['session-views'])?.status).toBe('error'))
    expect(screen.queryByRole('img', { name: 'New reply' })).toBeNull()
  })

  it('shows a worktree session under its repo with the worktree branch tag', async () => {
    renderTree({
      route: '/repos/1',
      sessions: [...defaultSessions, createSession('w1', '/repos/a/.worktrees/feat', Date.now() - 1000)],
      siblings: [
        {
          ...makeRepo({
            id: 1,
            name: 'Alpha',
            fullPath: '/repos/a/.worktrees/feat',
            localPath: 'repos/a/.worktrees/feat',
            currentBranch: 'feat/x',
            branch: 'feat/x',
            isWorktree: true,
          }),
          worktreeSource: 'git',
        },
      ],
    })

    const row = await screen.findByRole('button', { name: /^Session w1/ })
    expect(row).toHaveTextContent('feat/x')
  })

  it('opens nothing outside a repo', async () => {
    const { fetchFake } = renderTree({ route: '/' })

    await screen.findByText('Alpha')

    expect(screen.queryByRole('button', { name: /^Session / })).toBeNull()
    await waitFor(() => expect(fetchedDirectories(fetchFake)).toEqual(new Set(['/repos/a', '/repos/b', '/repos/c'])))
  })

  it('keeps only one repo open at a time', async () => {
    const user = userEvent.setup()
    renderTree({ route: '/repos/1' })

    await screen.findByRole('button', { name: /^Session a1/ })
    await user.click(toggleFor('Beta'))

    expect(toggleFor('Alpha')).toHaveAttribute('aria-expanded', 'false')
    expect(toggleFor('Beta')).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByRole('button', { name: /^Session b1/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Session a1/ })).toBeNull()

    await user.click(toggleFor('Beta'))

    expect(toggleFor('Beta')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /^Session / })).toBeNull()
  })

  it('opens the repo page when the repo name is clicked', async () => {
    const user = userEvent.setup()
    const { capturedPathname } = renderTree({ route: '/' })

    await user.click(await screen.findByRole('button', { name: 'Beta' }))

    await waitFor(() => expect(capturedPathname.current).toBe('/repos/2'))
  })

  it('navigates to a session and marks it current', async () => {
    const user = userEvent.setup()
    const { capturedPathname } = renderTree({
      route: '/repos/1/sessions/a1',
      sessions: [...defaultSessions, createSession('a2', '/repos/a', Date.now() - 1000)],
    })

    expect(await screen.findByRole('button', { name: /^Session a1/ })).toHaveAttribute('aria-current', 'page')

    await user.click(screen.getByRole('button', { name: /^Session a2/ }))

    await waitFor(() => expect(capturedPathname.current).toBe('/repos/1/sessions/a2'))
    expect(screen.getByRole('button', { name: /^Session a2/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: /^Session a1/ })).not.toHaveAttribute('aria-current')
  })

  it('offers All sessions when there is a next page', async () => {
    const user = userEvent.setup()
    const { capturedPathname } = renderTree({ route: '/repos/1/sessions/a1', sessionNextCursor: 'cursor_2' })

    await user.click(await screen.findByText('All sessions'))

    await waitFor(() => expect(capturedPathname.current).toBe('/repos/1'))
  })

  it('hides All sessions when there is no next page', async () => {
    renderTree({ route: '/repos/1' })

    await screen.findByRole('button', { name: /^Session a1/ })

    expect(screen.queryByText('All sessions')).toBeNull()
  })

  it('shows a pinned session that is outside the first page', async () => {
    const { fetchFake } = renderTree({
      route: '/repos/1',
      sessions: [createSession('a1', '/repos/a'), createSession('a2', '/repos/a', Date.now() - 1000)],
      sessionDetails: [createSession('old', '/repos/a', Date.now() - 100000)],
      pins: [
        {
          sessionId: 'old',
          directory: '/repos/a',
          pinnedAt: 1,
          serverId: LOCAL_OPENCODE_SERVER_ID,
        },
      ],
    })

    await screen.findByRole('button', { name: /Session old/ })
    const rows = screen.getAllByRole('button', { name: /Session / })
    expect(rows[0]).toHaveTextContent('Session old')
    expect(rows[0].querySelector('[aria-label="Pinned"]')).not.toBeNull()
    expect(fetchFake.lastRequest('GET', '/api/opencode/api/session/old')).toBeDefined()
  })

  it('keeps a non-ready repo navigable without actions or session requests', async () => {
    const user = userEvent.setup()
    const notReady = makeRepo({
      id: 4,
      name: 'Delta',
      fullPath: '/repos/d',
      localPath: 'repos/d',
      cloneStatus: 'cloning',
      branch: undefined,
      currentBranch: undefined,
    })
    const { fetchFake, capturedPathname } = renderTree({
      route: '/repos/4',
      repos: [repoA, notReady],
      sessions: [createSession('a1', '/repos/a')],
    })

    await screen.findByText('Delta')

    expect(toggleFor('Delta')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByRole('button', { name: 'New session in Delta' })).toBeNull()
    expect(await screen.findByText('Repository not ready')).toBeTruthy()
    expect(fetchedDirectories(fetchFake)).not.toContain('/repos/d')

    await user.click(screen.getByRole('button', { name: 'Delta' }))
    await waitFor(() => expect(capturedPathname.current).toBe('/repos/4'))
  })

  it('searches as you type across ready repos and clears with Escape', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderTree({
      route: '/',
      repos: [
        repoA,
        repoB,
        makeRepo({
          id: 4,
          name: 'Delta',
          fullPath: '/repos/d',
          localPath: 'repos/d',
          cloneStatus: 'cloning',
          branch: undefined,
          currentBranch: undefined,
        }),
      ],
    })

    const input = await screen.findByLabelText('Search sessions')
    await screen.findByText('Alpha')
    await user.type(input, 'Session')

    expect(await screen.findByRole('button', { name: /^Session a1/ })).toBeTruthy()
    await waitFor(() =>
      expect(
        sessionListRequests(fetchFake).some((request) => request.searchParams.get('search') === 'Session'),
      ).toBe(true),
    )
    const searchCall = sessionListRequests(fetchFake).find(
      (request) => request.searchParams.get('search') === 'Session',
    )
    const directories = sessionListRequests(fetchFake)
      .filter((request) => request.searchParams.get('search') === 'Session')
      .map((request) => request.searchParams.get('directory'))
    expect(directories.sort()).toEqual(['/repos/a', '/repos/b'])
    expect(searchCall?.searchParams.get('limit')).toBe('10')
    expect(
      sessionListRequests(fetchFake).some((request) => request.searchParams.get('search') === 'Sess'),
    ).toBe(false)
    expect(screen.getByRole('button', { name: /^Session b1/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Show sessions in / })).toBeNull()

    await user.type(input, '{Escape}')

    expect(input).toHaveValue('')
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Session / })).toBeNull())
    expect(toggleFor('Alpha')).toBeTruthy()
  })

  it('filters loaded sessions by title immediately', async () => {
    const user = userEvent.setup()
    renderTree({ route: '/' })

    const input = await screen.findByLabelText('Search sessions')
    await screen.findByText('Alpha')
    await user.type(input, 'a1')

    expect(await screen.findByRole('button', { name: /^Session a1/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Session b1/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Session c1/ })).toBeNull()
  })

  it('clears an active search with the clear button', async () => {
    const user = userEvent.setup()
    renderTree({ route: '/' })

    const input = await screen.findByLabelText('Search sessions')
    await user.type(input, 'Session')
    await screen.findByRole('button', { name: /^Session a1/ })

    await user.click(screen.getByLabelText('Clear search'))

    expect(input).toHaveValue('')
    expect(screen.queryByLabelText('Clear search')).toBeNull()
    expect(toggleFor('Alpha')).toBeTruthy()
  })

  it('matches repo names and shows their recent sessions', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderTree({ route: '/' })

    const input = await screen.findByLabelText('Search sessions')
    await user.type(input, 'bet')

    expect(await screen.findByRole('button', { name: /^Session b1/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Session a1/ })).toBeNull()
    await waitFor(() =>
      expect(
        sessionListRequests(fetchFake).some((request) => request.searchParams.get('search') === 'bet'),
      ).toBe(true),
    )
    const directories = sessionListRequests(fetchFake)
      .filter((request) => request.searchParams.get('search') === 'bet')
      .map((request) => request.searchParams.get('directory'))
    expect(directories.sort()).toEqual(['/repos/a', '/repos/c'])
  })

  it('restores the full list when the input is emptied', async () => {
    const user = userEvent.setup()
    renderTree({ route: '/' })

    const input = await screen.findByLabelText('Search sessions')
    await user.type(input, 'Session')
    await screen.findByRole('button', { name: /^Session a1/ })

    await user.clear(input)

    await waitFor(() => expect(screen.queryByRole('button', { name: /^Session / })).toBeNull())
    expect(toggleFor('Alpha')).toBeTruthy()
  })

  it('shows the empty search state when a search returns nothing', async () => {
    const user = userEvent.setup()
    renderTree({ route: '/', sessions: [createSession('a1', '/repos/a', Date.now())] })

    const input = await screen.findByLabelText('Search sessions')
    await user.type(input, 'nothing')

    expect(await screen.findByText('No sessions found')).toBeTruthy()
  })

  it('shows the error state when the session search fails', async () => {
    const user = userEvent.setup()
    renderTree({ route: '/', sessionSearchError: true })

    const input = await screen.findByLabelText('Search sessions')
    await user.type(input, 'Session')

    expect(await screen.findByText('Failed to load sessions')).toBeTruthy()
  })

  it('shows the error state when the worktree siblings lookup fails', async () => {
    renderTree({ route: '/repos/1', siblingsError: true })

    expect(await screen.findByText('Failed to load sessions')).toBeTruthy()
  })

  it('creates a session in the repo full path', async () => {
    const { capturedPathname, fetchFake } = renderTree({ route: '/' })

    fireEvent.click(await screen.findByRole('button', { name: 'New session in Beta' }))

    await waitFor(() =>
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session')?.body).toMatchObject({
        location: { directory: '/repos/b' },
      }),
    )
    await waitFor(() => expect(capturedPathname.current).toBe('/repos/2/sessions/new-session'))
  })

  it('renders permission and form badges for sessions with pending requests', async () => {
    const { eventStream } = renderTree({
      route: '/repos/1',
      sessions: [...defaultSessions, createSession('a2', '/repos/a', Date.now() - 1000)],
    })
    await connectTestEventStream(eventStream)
    await pushPendingActions(eventStream, { permissionSessionID: 'a1', formSessionID: 'a2' })

    await screen.findByRole('button', { name: /^Session a1/ })

    expect(await screen.findByLabelText('Pending permission')).toBeTruthy()
    expect(await screen.findByLabelText('Pending form')).toBeTruthy()
  })

  it('shows a collapsible recent-across-servers section that navigates and hides while searching', async () => {
    const user = userEvent.setup()
    const remoteServer = makeOpenCodeServer({ id: 'srv_remote', name: 'Remote' })
    const remoteProject: OpenCodeProject = {
      id: 'p_remote',
      canonical: '/remote/alpha',
      name: 'Remote Alpha',
      time: { created: 1, updated: 2, active: 0 },
      sandboxes: [],
    }
    const remoteSession = makeSession({
      id: 'r1',
      title: 'Session r1',
      projectID: remoteProject.id,
      location: { directory: remoteProject.canonical },
      time: { created: 9000, updated: 10000 },
    })
    const localSessions = [
      createSession('a1', '/repos/a', 5000),
      createSession('b1', '/repos/b', 4000),
      createSession('c1', '/repos/c', 3000),
    ]
    const { capturedPathname } = renderTree({
      route: '/repos/1',
      sessions: localSessions,
      servers: [remoteServer],
      statuses: [{ serverId: remoteServer.id, connected: true, version: null, error: null }],
      projects: [remoteProject],
      extraRoutes: [
        {
          method: 'GET',
          path: `/api/opencode/servers/${remoteServer.id}/api/session`,
          respond: () => ({ json: { data: [remoteSession], cursor: {} } }),
        },
      ],
    })

    const section = await screen.findByRole('region', { name: 'Recent across servers' })
    await waitFor(() => {
      expect(
        within(section)
          .getAllByRole('button')
           .filter((button) => button.hasAttribute('title')),
      ).toHaveLength(4)
    })

    const rows = within(section)
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('title'))
    expect(rows.map((row) => row.textContent ?? '')).toEqual([
      expect.stringContaining('Session r1'),
      expect.stringContaining('Session a1'),
      expect.stringContaining('Session b1'),
      expect.stringContaining('Session c1'),
    ])
    expect(rows[0]).toHaveAttribute('title', 'Remote Alpha · Remote')
    expect(rows[1]).toHaveAttribute('title', `Alpha · ${LOCAL_SERVER_LABEL}`)
    expect(within(rows[0]).getByText('Remote Alpha')).toHaveClass('text-highlight')
    expect(within(rows[0]).getByText('· Remote')).toHaveClass('text-muted-foreground')
    expect(within(rows[1]).getByText('Alpha')).toHaveClass('text-highlight')
    expect(within(rows[1]).getByText(`· ${LOCAL_SERVER_LABEL}`)).toHaveClass('text-muted-foreground')

    const header = within(section).getByRole('button', { name: /Recent across servers/ })
    expect(header).toHaveAttribute('aria-expanded', 'true')
    await user.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(within(section).queryByText('Session r1')).not.toBeInTheDocument()
    await user.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(within(section).getByText('Session r1')).toBeInTheDocument())

    await user.click(within(section).getByText('Session r1').closest('button')!)
    await waitFor(() => expect(capturedPathname.current).toBe('/servers/srv_remote/sessions/r1'))

    const input = screen.getByLabelText('Search sessions')
    await user.type(input, 'Session')
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Recent across servers' })).toBeNull(),
    )
  })
})
