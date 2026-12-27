import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useSearchParams } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SystemStatus } from './SystemStatus'
import { fetchSystemStatus } from '@/api/system'
import { systemStatusFixture } from '@/test/systemStatusFixture'

vi.mock('@/api/system', () => ({ fetchSystemStatus: vi.fn() }))
vi.mock('@/hooks/useMobile', () => ({ useMobile: () => true }))
vi.mock('@/contexts/EventContext', () => ({
  usePermissions: () => ({ pendingCount: 0 }),
  useQuestions: () => ({ pendingCount: 0 }),
}))

function DrawerStateProbe() {
  const [params] = useSearchParams()
  return <output aria-label="Mobile navigation state">{params.get('mobileTab') ?? 'closed'}</output>
}

describe('SystemStatus', () => {
  beforeEach(() => vi.mocked(fetchSystemStatus).mockReset().mockResolvedValue(systemStatusFixture))

  it('shows detailed status and the global mobile navigation', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/system']}>
          <SystemStatus />
          <DrawerStateProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('meter', { name: 'CPU usage' })).toHaveAttribute('aria-valuenow', '38')
    expect(screen.getByText('1-minute load per core').nextElementSibling?.textContent).toBe('1.22')
    expect(screen.getByText('Load 1 / 5 / 15 minutes').nextElementSibling?.textContent).toBe('22.00 / 21.00 / 20.00')
    expect(screen.getByRole('heading', { name: 'System status' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Disk' })).toBeInTheDocument()
    expect(screen.getByText('313.6 GB / 146.8 GB')).toBeInTheDocument()
    expect(screen.getByText('Disk usage').nextElementSibling).toHaveTextContent('68%')
    expect(screen.getByText('Read-only. OCM does not stop or restart processes.')).toBeInTheDocument()
    expect(screen.getByText(/Collected .* · darwin/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open sessions' }))
    expect(screen.getByRole('status', { name: 'Mobile navigation state' })).toHaveTextContent('drawer')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(fetchSystemStatus).toHaveBeenCalledTimes(2)
  })
})
