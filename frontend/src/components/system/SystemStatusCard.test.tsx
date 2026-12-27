import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { SystemStatusCard } from './SystemStatusCard'
import { systemStatusFixture as data } from '@/test/systemStatusFixture'
import { setLocale } from '@/i18n/locale'

describe('SystemStatusCard', () => {
  it('renders reference metrics and accessible meters', () => {
    render(
      <MemoryRouter>
        <SystemStatusCard data={data} compact />
      </MemoryRouter>,
    )
    for (const text of [
      '38%',
      '63% free',
      '146.8 GB free',
      'Used 313.6 GB of 460.4 GB',
      '18 · 736.6 MB',
    ])
      expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'CPU usage' })).toHaveAttribute('aria-valuenow', '38')
    expect(screen.queryByText(/22.*18 cores|Load 5m|122%/)).not.toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'Memory' })).toHaveAttribute('aria-valuenow', '37')
    expect(screen.getByRole('meter', { name: 'Disk' })).toHaveAttribute('aria-valuenow', '68')
    expect(within(screen.getByTestId('browser-chrome')).getByText('5')).toBeInTheDocument()
    expect(within(screen.getByTestId('browser-headless')).getByText('13')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Details →' })).toHaveAttribute('href', '/system')
  })

  it('translates Korean labels and number templates', () => {
    setLocale('ko')
    render(
      <MemoryRouter>
        <SystemStatusCard data={data} compact />
      </MemoryRouter>,
    )
    for (const text of ['시스템', '30초 주기', '메모리', '63% 여유', 'CPU 사용률', '디스크', '146.8 GB 여유'])
      expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('shows unsupported and missing values without invented measurements', () => {
    render(
      <SystemStatusCard
        data={{
          ...data,
          overall: 'unknown',
          errors: ['UNSUPPORTED_PLATFORM'],
          cpu: { ...data.cpu, level: 'critical', usedPercent: null },
          disk: { level: 'unknown', totalBytes: null, usedBytes: null, freeBytes: null, usedPercent: null },
          browsers: { ...data.browsers, processes: 0, rssBytes: 0 },
        }}
      />,
    )
    expect(screen.getByText('System status is not available on this platform.')).toBeInTheDocument()
    const cpu = screen.getByRole('meter', { name: 'CPU usage' })
    expect(cpu).toHaveAttribute('aria-valuetext', 'n/a')
    expect(cpu).not.toHaveAttribute('aria-valuenow')
    expect(screen.queryByText('Critical')).not.toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'Disk' })).toHaveAttribute('aria-valuetext', 'n/a')
    expect(screen.getByRole('meter', { name: 'Browsers' }).children).toHaveLength(0)
  })
})
