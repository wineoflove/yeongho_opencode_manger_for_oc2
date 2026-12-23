import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@/test/render'
import type { FetchRoute } from '@/test/fetchFake'
import { DrawerUtilityNav } from './DrawerUtilityNav'

function renderNav(route = '/', unreadTotal = 0) {
  const onNavigate = vi.fn()
  const fetchRoutes: FetchRoute[] = [
    {
      method: 'GET',
      path: '/api/schedules/all/runs/unread',
      respond: () => ({ json: { runs: [], total: unreadTotal, failed: 0 } }),
    },
  ]
  renderWithProviders(<DrawerUtilityNav onNavigate={onNavigate} />, {
    route,
    auth: false,
    theme: false,
    toaster: false,
    fetchRoutes,
  })
  return { onNavigate, user: userEvent.setup() }
}

describe('DrawerUtilityNav', () => {
  it('lists Schedules, Statistics, Usage and System status in a navigation landmark', () => {
    renderNav()

    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Schedules',
      'Statistics',
      'Usage',
      'System status',
    ])
  })

  it.each([
    ['Schedules', '/schedules'],
    ['Statistics', '/stats'],
    ['Usage', '/usage'],
    ['System status', '/system'],
  ])('navigates to the %s page', async (name, path) => {
    const { onNavigate, user } = renderNav('/repos/1/sessions/abc')

    await user.click(screen.getByRole('button', { name }))

    expect(onNavigate).toHaveBeenCalledWith(path)
  })

  it('marks the current destination', () => {
    renderNav('/usage')

    expect(screen.getByRole('button', { name: 'Usage' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Statistics' })).not.toHaveAttribute('aria-current')
  })

  it('shows a quiet unread cue on Schedules only when schedule reports are unread', async () => {
    renderNav('/', 3)

    const schedules = screen.getByRole('button', { name: /Schedules/ })
    await waitFor(() => expect(within(schedules).getByRole('img', { name: '3 unread' })).toBeInTheDocument())
    expect(within(screen.getByRole('button', { name: 'Usage' })).queryByRole('img')).toBeNull()
  })

  it('omits the unread cue when there are no unread schedule reports', async () => {
    renderNav('/', 0)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Schedules' })).toBeInTheDocument())
    expect(screen.queryByRole('img')).toBeNull()
  })
})
