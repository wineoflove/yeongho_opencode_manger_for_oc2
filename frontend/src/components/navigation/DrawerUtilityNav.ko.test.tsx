import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { setLocale } from '@/i18n/locale'
import { renderWithProviders } from '@/test/render'
import { DrawerUtilityNav } from './DrawerUtilityNav'

beforeEach(() => {
  setLocale('ko')
})

describe('DrawerUtilityNav in Korean', () => {
  it('renders the destinations and the unread cue from the Korean catalog', async () => {
    renderWithProviders(<DrawerUtilityNav onNavigate={vi.fn()} />, {
      route: '/',
      auth: false,
      theme: false,
      toaster: false,
      fetchRoutes: [
        {
          method: 'GET',
          path: '/api/schedules/all/runs/unread',
          respond: () => ({ json: { runs: [], total: 2, failed: 0 } }),
        },
      ],
    })

    const nav = screen.getByRole('navigation', { name: '주요 메뉴' })
    expect(within(nav).getAllByRole('button').map((button) => button.textContent)).toEqual([
      '스케줄',
      '통계',
      '사용량',
      '시스템 상태',
    ])
    await waitFor(() => expect(within(nav).getByRole('img', { name: '읽지 않음 2개' })).toBeInTheDocument())
  })
})
