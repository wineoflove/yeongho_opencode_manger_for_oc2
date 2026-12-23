import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SessionAutomationSettings } from './SessionAutomationSettings'
import { renderWithProviders } from '@/test/render'
import { createSettingsServer } from '@/test/fixtures/settingsServer'
import { installPointerCapture } from '@/test/browserFakes'

function renderAutomation(initial: Parameters<typeof createSettingsServer>[0] = {}) {
  installPointerCapture()
  const settings = createSettingsServer(initial)
  const result = renderWithProviders(<SessionAutomationSettings />, {
    auth: false,
    theme: false,
    tts: false,
    fetchRoutes: settings.routes,
  })
  return { ...result, settings }
}

describe('SessionAutomationSettings', () => {
  it('defaults the select to ask every time', async () => {
    renderAutomation()

    expect(screen.getByRole('heading', { name: 'Sessions' })).toBeInTheDocument()
    expect(
      await screen.findByRole('combobox', { name: 'Default permission mode for new sessions' }),
    ).toHaveTextContent('Ask every time')
  })

  it('persists the chosen default permission mode immediately', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderAutomation()

    await user.click(
      await screen.findByRole('combobox', { name: 'Default permission mode for new sessions' }),
    )
    await user.click(screen.getByRole('option', { name: 'Accept everything' }))

    expect(fetchFake.lastRequest('PATCH', '/api/settings')?.body).toEqual({
      preferences: { sessionDefaults: { permissionMode: 'auto', goalMaxContinuations: 20 } },
    })
    expect(
      screen.getByRole('combobox', { name: 'Default permission mode for new sessions' }),
    ).toHaveTextContent('Accept everything')
  })

  it('preserves Manager goal limits and auditor when changing permission mode', async () => {
    const user = userEvent.setup()
    const sessionDefaults = {
      permissionMode: 'ask' as const,
      goalAuditorModel: 'provider/reviewer',
      goalMaxContinuations: 7,
      goalTokenBudget: 1234,
    }
    const { settings } = renderAutomation({ sessionDefaults })

    expect(await screen.findByLabelText('Goal auditor model')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Max automatic continuations')).toHaveValue(7))
    expect(screen.getByLabelText('Token budget per goal')).toHaveValue(1234)
    await user.click(screen.getByRole('combobox', { name: 'Default permission mode for new sessions' }))
    await user.click(screen.getByRole('option', { name: 'Accept everything' }))
    await waitFor(() => expect(settings.preferences().sessionDefaults).toEqual({ ...sessionDefaults, permissionMode: 'auto' }))
  })
})
