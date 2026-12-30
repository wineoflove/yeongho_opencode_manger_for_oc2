import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeAgent, promptTextarea, renderPromptInput } from '@/test/promptInput'

const agents = [
  makeAgent({ id: 'build', mode: 'primary' }),
  makeAgent({ id: 'MKT-copywriter', name: 'mkt-copywriter', mode: 'primary' }),
  makeAgent({ id: 'marketing', mode: 'all' }),
]

describe('PromptInput agent visibility', () => {
  it.each([
    { mobile: true, hideGrowthAgentsOnMobile: undefined, visible: true },
    { mobile: true, hideGrowthAgentsOnMobile: false, visible: true },
    { mobile: true, hideGrowthAgentsOnMobile: true, visible: false },
    { mobile: false, hideGrowthAgentsOnMobile: true, visible: true },
  ])('respects mobile visibility settings: %j', async ({ mobile, hideGrowthAgentsOnMobile, visible }) => {
    const user = userEvent.setup()
    const { fetchFake } = await renderPromptInput({
      mobile,
      settings: { hideGrowthAgentsOnMobile },
      sessionAgent: 'MKT-copywriter',
      agents,
    })

    if (mobile) {
      await user.click(promptTextarea())
      await user.click(await screen.findByRole('button', { name: 'Change agent: Mkt-copywriter' }))
    } else {
      await user.click(await screen.findByRole('button', { name: /^Session config: Mkt-copywriter,/ }))
      await user.click(await screen.findByRole('menuitem', { name: /Change agent: Mkt-copywriter/ }))
    }

    expect(screen.queryByRole('menuitemradio', { name: 'Mkt-copywriter' }) !== null).toBe(visible)
    expect(screen.getByRole('menuitemradio', { name: 'Marketing' })).toBeInTheDocument()
    expect(fetchFake.findRequests('POST', '/api/opencode/api/session/test-session/agent')).toHaveLength(0)

    await user.click(screen.getByRole('menuitemradio', { name: 'Build' }))
    if (!mobile) await user.keyboard('{Escape}')
    fireEvent.change(promptTextarea(), { target: { value: 'hello' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() =>
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/agent')?.body).toMatchObject({
        agent: 'build',
      }),
    )
  })

  it('keeps the hidden current agent for sending and allows switching to the only visible agent', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderPromptInput({
      mobile: true,
      settings: { hideGrowthAgentsOnMobile: true },
      sessionAgent: 'MKT-copywriter',
      agents: agents.slice(0, 2),
    })

    fireEvent.change(promptTextarea(), { target: { value: 'keep the current agent' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() =>
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'keep the current agent',
      }),
    )
    expect(fetchFake.findRequests('POST', '/api/opencode/api/session/test-session/agent')).toHaveLength(0)

    await user.click(promptTextarea())
    await user.click(await screen.findByRole('button', { name: 'Change agent: Mkt-copywriter' }))
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(1)
    await user.click(screen.getByRole('menuitemradio', { name: 'Build' }))
    expect(await screen.findByRole('button', { name: 'Change agent: Build' })).toBeInTheDocument()
  })
})
