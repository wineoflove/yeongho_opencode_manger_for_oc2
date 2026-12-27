import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { makeRepo, makeSettingsResponse } from '@/test/fixtures/api'
import { renderWithProviders } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'
import type { FetchRoute } from '@/test/fetchFake'
import { MobileSessionDrawer } from './MobileSessionDrawer'

const repo = makeRepo({ id: 1, name: 'Alpha', fullPath: '/repos/a' })

function renderDrawer(route: string) {
  const capturedPathname = { current: '' }
  const capturedSearch = { current: '' }
  const fetchRoutes: FetchRoute[] = [
    { method: 'GET', path: '/api/settings', respond: () => ({ json: makeSettingsResponse() }) },
    ...appRoutes({ repos: [repo], servers: [], statuses: [], sessions: [] }),
  ]
  renderWithProviders(
    <>
      <LocationCatcher capturedPathname={capturedPathname} capturedSearch={capturedSearch} />
      <MobileSessionDrawer isOpen progress={1} onClose={vi.fn()} />
    </>,
    { route, events: true, theme: false, toaster: false, fetchRoutes },
  )
  return { user: userEvent.setup(), capturedPathname, capturedSearch }
}

describe('MobileSessionDrawer utility navigation', () => {
  it('keeps the Manager pages next to the drawer footer actions, outside the session list', async () => {
    renderDrawer('/repos/1/sessions/ses_1?mobileTab=drawer')

    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).getByRole('button', { name: 'Statistics' })).toBeInTheDocument()
    expect(nav.parentElement).toContainElement(screen.getByRole('button', { name: 'New Session' }))
    expect(await screen.findByRole('region', { name: 'Recents' })).not.toContainElement(nav)
  })

  it('opens the System status page and leaves the drawer', async () => {
    const { user, capturedPathname, capturedSearch } = renderDrawer('/repos/1/sessions/ses_1?mobileTab=drawer')

    await user.click(screen.getByRole('button', { name: 'System status' }))

    await waitFor(() => expect(capturedPathname.current).toBe('/system'))
    expect(capturedSearch.current).not.toContain('mobileTab')
  })

  it('opens the project list and leaves the drawer when tapping the header title', async () => {
    const { user, capturedPathname, capturedSearch } = renderDrawer('/repos/1/sessions/ses_1?mobileTab=drawer')

    await user.click(await screen.findByRole('link', { name: 'OC Manager: Projects' }))

    await waitFor(() => expect(capturedPathname.current).toBe('/repos'))
    expect(capturedSearch.current).not.toContain('mobileTab')
  })
})
