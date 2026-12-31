import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import { connectTestEventStream } from '@/test/render'
import { promptTextarea, makeAgent, renderPromptInput } from '@/test/promptInput'
import type { GoalState, GoalStatus, SessionMessageAssistant } from '@opencode-manager/shared/opencode'
import { useComposerQuoteStore } from '@/stores/composerQuoteStore'
import type { FetchRouteResult } from '@/test/fetchFake'

const submitButton = () => document.querySelector('[data-submit-prompt]')
const inputRow = () => screen.getByTestId('composer-input-row')
const keysRow = () => screen.queryByTestId('composer-keys-row')
const micButton = () => screen.queryByRole('button', { name: /^(Start voice conversation|Start dictation)$/ })
const keyButtons = () => screen.queryAllByRole('toolbar', { name: 'Insert' })

afterEach(() => useComposerQuoteStore.setState({ quotes: {}, submitRequests: {} }))

function nativeGoal(status: GoalStatus): GoalState {
  return {
    id: 'goal_1',
    objective: 'Existing native goal',
    status,
    rounds: 0,
    maxRounds: 50,
    boot: 'boot_1',
    updatedAt: 1,
  }
}

async function setNativeGoalResponse(
  rendered: Awaited<ReturnType<typeof renderPromptInput>>,
  respond: () => FetchRouteResult | Promise<FetchRouteResult>,
  refetch = true,
) {
  const originalFetch = rendered.fetchFake.fetch.getMockImplementation()
  if (!originalFetch) throw new Error('fetch fake is missing')
  rendered.fetchFake.fetch.mockImplementation(async (input, init) => {
    if (String(input).includes('/rpc/opencode.goal/get')) {
      const result = await respond()
      return new Response(JSON.stringify(result.json), { status: result.status ?? 200, headers: { 'Content-Type': 'application/json' } })
    }
    return originalFetch(input, init)
  })
  if (refetch) {
    await act(async () => {
      await rendered.queryClient.invalidateQueries({ queryKey: ['session-goal', 'test-session'] })
    })
  }
}

async function armGoalMode() {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /^Session config:/ }))
  const goal = await screen.findByRole('menuitemcheckbox', { name: /Goal mode/ })
  await waitFor(() => expect(goal).toBeEnabled())
  await user.click(goal)
  await user.keyboard('{Escape}')
}

function assistantUsageMessage(tokens: SessionMessageAssistant['tokens']): SessionMessageAssistant {
  return {
    id: 'msg_assistant',
    type: 'assistant',
    agent: 'build',
    model: { providerID: 'anthropic', id: 'claude-sonnet-4-5' },
    content: [{ type: 'text', text: 'A reply' }],
    time: { created: 1, completed: 2 },
    tokens,
  }
}

describe('PromptInput composer layout', () => {
  it('anchors the activity bar in the gap above the input row', async () => {
    useSessionStatus.getState().setStatus('test-session', { type: 'busy' })
    await renderPromptInput()

    const bar = await screen.findByRole('progressbar', { name: 'Session working' })
    expect(inputRow()).toContainElement(bar)
    expect(inputRow().firstElementChild).toBe(bar)
    expect(bar).toHaveClass('absolute', 'bottom-full')
    expect(bar.compareDocumentPosition(promptTextarea()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('holds only the config trigger, the input and the action buttons in the input row', async () => {
    await renderPromptInput()

    fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'hello' } })

    const config = screen.getByRole('button', { name: /^Session config:/ })
    expect(within(inputRow()).getAllByRole('button')).toEqual([config, submitButton()])
    expect(promptTextarea().previousElementSibling).toBe(config)
    expect(screen.queryByRole('button', { name: /^Agent:/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /permission/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /goal/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /sandbox/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /attach|upload/i })).toBeNull()
  })

  describe('primary action placement', () => {
    it('omits the submit button while the prompt is empty', async () => {
      await renderPromptInput()

      expect(await screen.findByPlaceholderText('Send a message...')).toBeInTheDocument()
      expect(submitButton()).toBeNull()
    })

    it('renders the submit button after the textarea in the same row', async () => {
      await renderPromptInput()

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'hello' } })

      const textarea = promptTextarea()
      const button = submitButton()
      if (!(button instanceof HTMLElement)) throw new Error('submit button is missing')

      expect(button.parentElement).toBe(textarea.parentElement)
      expect(textarea.nextElementSibling).toBe(button)
      expect(button.parentElement).toBe(inputRow())
    })

    it('sends the typed prompt from the row button', async () => {
      const { fetchFake } = await renderPromptInput()

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'row send' } })
      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => expect(promptTextarea()).toHaveValue(''))
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'row send',
      })
    })

    it.each([
      ['Ctrl+Enter', 'first line'],
      ['Send button', 'unmatched /command'],
    ])('keeps mobile Enter as a newline and sends using %s', async (method, firstLine) => {
      const user = userEvent.setup()
      const { fetchFake } = await renderPromptInput({ mobile: true })

      const input = promptTextarea()
      await user.type(input, `${firstLine}{Enter}second line`)

      expect(input).toHaveAttribute('enterkeyhint', 'enter')
      expect(input).toHaveValue(`${firstLine}\nsecond line`)
      expect(input).toHaveFocus()
      expect(fetchFake.findRequests('POST', '/api/opencode/api/session/test-session/prompt')).toHaveLength(0)

      if (method === 'Ctrl+Enter') {
        await user.keyboard('{Control>}{Enter}{/Control}')
      } else {
        await user.click(screen.getByTitle('Send'))
      }

      await waitFor(() => expect(fetchFake.findRequests('POST', '/api/opencode/api/session/test-session/prompt')).toHaveLength(1))
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({ text: `${firstLine}\nsecond line` })
    })

    it('steers from the row button by default while the session is active', async () => {
      const { fetchFake } = await renderPromptInput({ isSessionActive: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'follow-up' } })

      expect(screen.getByTitle('Send')).toBeInTheDocument()
      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeDefined())
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'follow-up',
        delivery: 'steer',
      })
    })

    it('queues from the delivery options menu on desktop', async () => {
      const user = userEvent.setup()
      const { fetchFake } = await renderPromptInput({ isSessionActive: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'later' } })
      await user.click(screen.getByRole('button', { name: 'Choose how to deliver' }))
      await user.click(await screen.findByRole('menuitem', { name: /^Queue/ }))

      await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeDefined())
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'later',
        delivery: 'queue',
      })
    })

    it('shows View for a pending permission even while the prompt is empty', async () => {
      const { eventStream } = await renderPromptInput()
      await screen.findByPlaceholderText('Send a message...')
      await connectTestEventStream(eventStream)
      act(() => {
        eventStream?.message({
          id: 'evt_permission',
          created: 1,
          type: 'permission.asked',
          data: { id: 'permission-1', sessionID: 'test-session', action: 'bash', resources: ['echo'], metadata: {} },
          directory: '/test',
        })
      })

      const view = await screen.findByTitle('View pending permission')
      expect(view).toHaveTextContent('View')
      expect(view).toHaveAttribute('data-submit-prompt')
      expect(view.parentElement).toBe(promptTextarea().parentElement)
    })
  })

  describe('model visibility', () => {
    it.each([true, false])('keeps the model selector visible while the session is active (mobile: %s)', async (mobile) => {
      await renderPromptInput({ isSessionActive: true, mobile })

      if (mobile) fireEvent.focus(promptTextarea())
      expect(await screen.findByRole('button', {
        name: mobile ? /^Change model: .*Claude Sonnet 4\.5/ : /^Session config: .*Claude Sonnet 4\.5/,
      })).toBeInTheDocument()
    })
  })

  describe('config trigger context usage', () => {
    it('shows the percentage with its tone and the meter on the config trigger', async () => {
      await renderPromptInput({
        transcript: {
          messages: [assistantUsageMessage({ input: 80000, output: 4000, reasoning: 0, cache: { read: 0, write: 0 } })],
        },
      })

      const trigger = await screen.findByRole('button', { name: /^Session config: .*Claude Sonnet 4\.5, context 42% used/ })
      const meter = screen.getByTestId('context-usage-meter')

      expect(trigger).toContainElement(meter)
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveStyle({ width: '42%' })
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveClass('bg-success')
    })

    it.each([
      [100000, 'bg-warning', 'context 50% used'],
      [176000, 'bg-destructive', 'context 88% used'],
    ])('tints the usage from %i total tokens', async (totalTokens, tone, label) => {
      await renderPromptInput({
        transcript: {
          messages: [assistantUsageMessage({ input: totalTokens, output: 0, reasoning: 0, cache: { read: 0, write: 0 } })],
        },
      })

      expect(await screen.findByRole('button', { name: new RegExp(`^Session config: .*${label}`) })).toBeInTheDocument()
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveClass(tone)
    })

    it('caps the meter at full width when usage exceeds the context window', async () => {
      await renderPromptInput({
        transcript: {
          messages: [assistantUsageMessage({ input: 260000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } })],
        },
      })

      await screen.findByRole('button', { name: /^Session config: .*context 130% used/ })
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveStyle({ width: '100%' })
    })

    it('falls back to a compact token count without a known context limit', async () => {
      await renderPromptInput({
        models: [{ id: 'claude-sonnet-4-5', providerID: 'anthropic', name: 'Claude Sonnet 4.5', contextLimit: 0 }],
        transcript: {
          messages: [assistantUsageMessage({ input: 12400, output: 0, reasoning: 0, cache: { read: 0, write: 0 } })],
        },
      })

      expect(await screen.findByRole('button', { name: /^Session config: .*context 12k tokens used/ })).toBeInTheDocument()
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveStyle({ width: '0%' })
    })

    it('measures usage up to the staged revert boundary', async () => {
      renderPromptInput({
        sessionRevert: { messageID: 'msg_reverted' },
        transcript: {
          messages: [
            assistantUsageMessage({ input: 80000, output: 4000, reasoning: 0, cache: { read: 0, write: 0 } }),
            { ...assistantUsageMessage({ input: 176000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }), id: 'msg_reverted' },
          ],
        },
      })

      expect(await screen.findByRole('button', { name: /^Session config: .*context 42% used/ })).toBeInTheDocument()
    })

    it('hides the usage without context data', async () => {
      await renderPromptInput()

      expect(await screen.findByRole('button', { name: /^Session config: .*Claude Sonnet 4\.5/ })).toBeInTheDocument()
      expect(screen.queryByTestId('context-usage-meter')).not.toBeInTheDocument()
    })
  })

  describe('mobile key bar', () => {
    it('mounts the key bar below the input row while focused and keeps the model chip', async () => {
      await renderPromptInput({ mobile: true })

      expect(await screen.findByPlaceholderText('Send a message...')).toBeInTheDocument()
      expect(keyButtons()).toHaveLength(0)
      expect(keysRow()).toBeNull()
      expect(screen.queryByRole('button', { name: /^Change model:/ })).toBeNull()

      fireEvent.focus(promptTextarea())

      expect(keyButtons()).toHaveLength(1)
      expect(keysRow()).toContainElement(keyButtons()[0])
      expect(inputRow()).not.toContainElement(keyButtons()[0])
      expect(screen.getByRole('button', { name: 'cmd /' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'mention @' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'bash !' })).toBeInTheDocument()
      expect(inputRow()).toContainElement(screen.getByRole('button', { name: /^Change model: .*Claude Sonnet 4\.5/ }))
    })

    it('removes the key bar after the prompt blurs', async () => {
      await renderPromptInput({ mobile: true })

      fireEvent.focus(await screen.findByPlaceholderText('Send a message...'))
      expect(keyButtons()).toHaveLength(1)

      fireEvent.blur(promptTextarea())

      await waitFor(() => expect(keysRow()).toBeNull())
      await waitFor(() => expect(screen.getByTestId('composer-input-row')).toHaveAttribute('data-composer-state', 'collapsed'))
      expect(screen.queryByRole('button', { name: /^Change model:/ })).toBeNull()
    })

    it('keeps the composer at the bottom of the transcript', async () => {
      await renderPromptInput({ mobile: true })

      expect(await screen.findByPlaceholderText('Send a message...')).toBeInTheDocument()
      expect(screen.getByTestId('composer-input-row')).toHaveAttribute('data-composer-state', 'collapsed')
      expect(screen.queryByRole('button', { name: 'Scroll to bottom' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()
    })

    it('keeps the plus, model and voice controls in the input row', async () => {
      await renderPromptInput({ mobile: true })

      await screen.findByPlaceholderText('Send a message...')
      fireEvent.focus(promptTextarea())
      const plus = screen.getByRole('button', { name: 'Attach image or PDF' })
      const model = screen.getByRole('button', { name: /^Change model:/ })

      expect(within(inputRow()).getAllByRole('button')).toEqual([plus, model, micButton()])
    })
  })

  describe('mobile voice button', () => {
    it('replaces the mic with Send once the prompt has content', async () => {
      await renderPromptInput({ mobile: true })

      await screen.findByPlaceholderText('Send a message...')
      expect(micButton()).not.toBeNull()

      fireEvent.change(promptTextarea(), { target: { value: 'hello' } })

      expect(submitButton()).not.toBeNull()
      expect(micButton()).toBeNull()
      expect(inputRow()).toContainElement(submitButton())
    })

    it('docks the request and hides the mic while a permission is pending', async () => {
      const { eventStream } = await renderPromptInput({ mobile: true })
      await screen.findByPlaceholderText('Send a message...')
      await connectTestEventStream(eventStream)
      act(() => {
        eventStream?.message({
          id: 'evt_permission',
          created: 1,
          type: 'permission.asked',
          data: { id: 'permission-1', sessionID: 'test-session', action: 'bash', resources: ['echo'], metadata: {} },
          directory: '/test',
        })
      })

      expect(await screen.findByTestId('composer-request-dock')).toBeInTheDocument()
      expect(screen.queryByTitle('View pending permission')).toBeNull()
      expect(micButton()).toBeNull()
    })
  })

  describe('stop action', () => {
    it.each([true, false])('shows Stop and keeps the mic in the input row while a turn runs (mobile: %s)', async (mobile) => {
      const { rerenderWith } = await renderPromptInput({ mobile, isSessionActive: true })

      await screen.findByPlaceholderText('Send a message...')
      const stop = screen.getByTitle('Stop')
      expect(inputRow()).toContainElement(stop)
      const mic = micButton()
      expect(mic).not.toBeNull()
      expect(inputRow()).toContainElement(mic)
      if (mobile) {
        expect(stop).toHaveClass('min-h-11', 'min-w-11')
      }

      await rerenderWith({ isSessionActive: false })

      expect(screen.queryByTitle('Stop')).toBeNull()
      expect(micButton()).not.toBeNull()
    })

    it('keeps Stop next to the split Send button while the prompt has text during a turn', async () => {
      await renderPromptInput({ isSessionActive: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'follow-up' } })

      const send = screen.getByTitle('Send')
      const options = screen.getByRole('button', { name: 'Choose how to deliver' })
      expect(send.nextElementSibling).toBe(options)
      expect(options.nextElementSibling).toBe(screen.getByTitle('Stop'))
    })
  })

  describe('trailing action slot', () => {
    it('renders the trailing action as the last child of the input row', async () => {
      await renderPromptInput({
        trailingAction: <button type="button" aria-label="Read aloud">Read</button>,
      })

      await screen.findByPlaceholderText('Send a message...')
      const slot = screen.getByTestId('composer-trailing-slot')
      const action = screen.getByRole('button', { name: 'Read aloud' })

      expect(inputRow().lastElementChild).toBe(slot)
      expect(slot).toContainElement(action)
      expect(action.parentElement).toBe(slot)
    })

    it('reserves the mic-sized slot when the action is null', async () => {
      await renderPromptInput({ trailingAction: null })

      await screen.findByPlaceholderText('Send a message...')
      const slot = screen.getByTestId('composer-trailing-slot')

      expect(inputRow()).toContainElement(slot)
      expect(inputRow().lastElementChild).toBe(slot)
      expect(slot).toBeEmptyDOMElement()
      expect(slot).toHaveClass('h-11', 'w-11', 'shrink-0', 'md:h-10', 'md:w-10')
    })

    it('omits the slot when no trailing action is provided', async () => {
      await renderPromptInput()

      await screen.findByPlaceholderText('Send a message...')
      expect(screen.queryByTestId('composer-trailing-slot')).toBeNull()
    })
  })

  describe('control sizing', () => {
    it('keeps the mic at 44px before and after the prompt gains focus on mobile', async () => {
      await renderPromptInput({ mobile: true })

      await screen.findByPlaceholderText('Send a message...')
      const micBeforeFocus = micButton()
      expect(micBeforeFocus).toHaveClass('min-h-11', 'min-w-11')
      expect(micBeforeFocus).not.toHaveClass('min-h-[44px]')

      fireEvent.focus(promptTextarea())

      const micAfterFocus = micButton()
      expect(micAfterFocus).toHaveClass('min-h-11', 'min-w-11')
      expect(micAfterFocus).not.toHaveClass('min-h-[44px]')
    })

    it('keeps the key buttons at 36px after the prompt gains focus on mobile', async () => {
      await renderPromptInput({ mobile: true })

      fireEvent.focus(await screen.findByPlaceholderText('Send a message...'))

      const commandKey = screen.getByRole('button', { name: 'cmd /' })
      expect(commandKey).toHaveClass('min-h-9')
      expect(commandKey).not.toHaveClass('min-h-[44px]')
    })

    it('sizes the submit button at 36px on mobile', async () => {
      await renderPromptInput({ mobile: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'hello' } })

      const send = submitButton()
      if (!(send instanceof HTMLElement)) throw new Error('submit button is missing')
      expect(send).toHaveClass('h-9')
      expect(send).not.toHaveClass('min-h-[44px]')
    })
  })

  describe('phone delivery', () => {
    it('preserves the explicit desktop steer shortcut', async () => {
      const { fetchFake } = await renderPromptInput({ isSessionActive: true })

      fireEvent.change(promptTextarea(), { target: { value: 'steer this task' } })
      fireEvent.keyDown(promptTextarea(), { key: 'Enter', ctrlKey: true, shiftKey: true })

      await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'steer this task',
        delivery: 'steer',
      }))
    })

    it('steers by default while the session is active', async () => {
      const { fetchFake } = await renderPromptInput({ mobile: true, isSessionActive: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'follow-up' } })
      expect(screen.getByRole('button', { name: 'Delivery options' })).toBeInTheDocument()
      expect(screen.getByTitle('Send')).toBeInTheDocument()

      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeDefined())
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'follow-up',
        delivery: 'steer',
      })
    })

    it('queues when Queue for later is chosen', async () => {
      const { fetchFake } = await renderPromptInput({ mobile: true, isSessionActive: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'later' } })
      fireEvent.click(screen.getByRole('button', { name: 'Delivery options' }))

      fireEvent.click(await screen.findByRole('menuitem', { name: 'Queue for later' }))

      await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeDefined())
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'later',
        delivery: 'queue',
      })
    })

    it('opens the delivery menu on a long press', async () => {
      await renderPromptInput({ mobile: true, isSessionActive: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'hold' } })
      const send = screen.getByTitle('Send')
      fireEvent.pointerDown(send)

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 550))
      })
      expect(await screen.findByRole('menuitem', { name: 'Queue for later' })).toBeInTheDocument()

      fireEvent.pointerUp(send)
    })

    it.each([true, false])('runs bash mode via shell endpoint and hides delivery options while session is active (mobile: %s)', async (mobile) => {
      const { fetchFake } = await renderPromptInput({ isSessionActive: true, mobile })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: '!' } })
      fireEvent.change(promptTextarea(), { target: { value: '!ls -la' } })

      expect(screen.queryByRole('button', { name: 'Delivery options' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Choose how to deliver' })).toBeNull()

      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/shell')).toBeDefined())
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/shell')?.body).toEqual({
        command: 'ls -la',
      })
      expect(fetchFake.findRequests('POST', '/api/opencode/api/session/test-session/prompt')).toHaveLength(0)
    })

    it('shows Stop only while the input is empty during a turn', async () => {
      await renderPromptInput({ mobile: true, isSessionActive: true })

      await screen.findByPlaceholderText('Send a message...')
      expect(screen.getByTitle('Stop')).toBeInTheDocument()

      fireEvent.change(promptTextarea(), { target: { value: 'more' } })

      expect(screen.queryByTitle('Stop')).toBeNull()
    })

    it('renders the inline suggestion list inside the capsule above the textarea', async () => {
      await renderPromptInput({ mobile: true, agents: [makeAgent({ id: 'reviewer', description: 'Reviewer' })] })

      fireEvent.change(promptTextarea(), { target: { value: '@', selectionStart: 1 } })

      const list = await screen.findByTestId('prompt-suggestions')
      expect(inputRow()).toContainElement(list)
      expect(list).toHaveAttribute('data-placement', 'inline-up')
      expect(list.compareDocumentPosition(promptTextarea()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })
  })
})

describe('PromptInput native goal admission', () => {
  it.each(['active', 'paused'] as const)('blocks goal start with a %s native goal without blocking regular prompts', async (status) => {
    const rendered = await renderPromptInput({ commands: [{ name: 'goal', description: 'Start goal' }] })
    await setNativeGoalResponse(rendered, () => ({ json: { output: nativeGoal(status) } }))

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Session config:/ }))
    expect(await screen.findByRole('menuitemcheckbox', { name: /Goal mode/ })).toBeDisabled()
    await user.keyboard('{Escape}')

    fireEvent.change(promptTextarea(), { target: { value: '/goal competing objective' } })
    fireEvent.click(screen.getByTitle('Send'))
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/command')).toBeUndefined()
    expect(promptTextarea()).toHaveValue('/goal competing objective')

    fireEvent.change(promptTextarea(), { target: { value: 'Just a regular prompt' } })
    fireEvent.click(screen.getByTitle('Send'))
    await waitFor(() => expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
      text: 'Just a regular prompt',
    }))
  })

  it('fails closed for unknown native goal status and still sends regular prompts', async () => {
    const rendered = await renderPromptInput({ commands: [{ name: 'goal', description: 'Start goal' }] })
    await setNativeGoalResponse(rendered, () => ({ status: 503, json: { error: 'Native goal unavailable' } }))

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Session config:/ }))
    expect(await screen.findByRole('menuitemcheckbox', { name: /Goal mode/ })).toBeDisabled()
    await user.keyboard('{Escape}')

    fireEvent.change(promptTextarea(), { target: { value: '/goal competing objective' } })
    fireEvent.keyDown(promptTextarea(), { key: 'Enter', ctrlKey: true })
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/command')).toBeUndefined()

    fireEvent.change(promptTextarea(), { target: { value: 'Still send this' } })
    fireEvent.click(screen.getByTitle('Send'))
    await waitFor(() => expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
      text: 'Still send this',
    }))
  })

  it.each([null, 'complete'] as const)('allows goal start after a successful native read of %s', async (status) => {
    const rendered = await renderPromptInput()
    await setNativeGoalResponse(rendered, () => ({ json: { output: status ? nativeGoal(status) : null } }))
    await armGoalMode()

    fireEvent.change(promptTextarea(), { target: { value: 'New objective' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/command')?.body).toMatchObject({
      name: 'goal',
      text: 'New objective',
    }))
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeUndefined()
  })

  it.each(['active', 'paused', 'unavailable'] as const)('rechecks a slash objective before replacing a native goal that becomes %s', async (status) => {
    const rendered = await renderPromptInput({ commands: [] })
    await setNativeGoalResponse(rendered, () => ({ json: { output: null } }))
    await setNativeGoalResponse(rendered, () => status === 'unavailable'
      ? { status: 503, json: { error: 'Native goal unavailable' } }
      : { json: { output: nativeGoal(status) } }, false)

    fireEvent.change(promptTextarea(), { target: { value: '/goal New objective' } })
    fireEvent.click(screen.getByTitle('Send'))

    expect(await screen.findByText(status === 'unavailable' ? 'Goal command failed' : 'A goal is already active for this session')).toBeInTheDocument()
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/command')).toBeUndefined()
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeUndefined()
    expect(promptTextarea()).toHaveValue('/goal New objective')
  })

  it.each(['pause', 'resume', 'clear'])('keeps %s out of the prompt path when native reads fail and commands are empty', async (control) => {
    const rendered = await renderPromptInput({ commands: [] })
    await setNativeGoalResponse(rendered, () => ({ status: 503, json: { error: 'Native goal unavailable' } }))

    fireEvent.change(promptTextarea(), { target: { value: `/goal ${control}` } })
    fireEvent.keyDown(promptTextarea(), { key: 'Enter', ctrlKey: true })

    expect(await screen.findByText('Goal command failed')).toBeInTheDocument()
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/command')).toBeUndefined()
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeUndefined()
    expect(promptTextarea()).toHaveValue(`/goal ${control}`)
  })

  it.each(['active', 'paused', 'unavailable'] as const)('rechecks the armed goal on submit when native status becomes %s', async (status) => {
    const rendered = await renderPromptInput({ isSessionActive: true })
    await setNativeGoalResponse(rendered, () => ({ json: { output: null } }))
    await armGoalMode()
    await setNativeGoalResponse(rendered, () => status === 'unavailable'
      ? { status: 503, json: { error: 'Native goal unavailable' } }
      : { json: { output: nativeGoal(status) } }, false)

    fireEvent.change(promptTextarea(), { target: { value: 'Do not start this objective' } })
    fireEvent.click(screen.getByTitle('Send'))

    expect(await screen.findByText(status === 'unavailable' ? 'Goal command failed' : 'A goal is already active for this session')).toBeInTheDocument()
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/command')).toBeUndefined()
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeUndefined()
    expect(promptTextarea()).toHaveValue('Do not start this objective')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Session config:/ }))
    const toggle = await screen.findByRole('menuitemcheckbox', { name: /Goal mode/ })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(toggle).toBeEnabled()
    await user.click(toggle)
    await user.keyboard('{Escape}')
    expect(promptTextarea()).toHaveValue('Do not start this objective')
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeUndefined()
    fireEvent.change(promptTextarea(), { target: { value: 'Send a regular message' } })
    fireEvent.keyDown(promptTextarea(), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body)
      .toMatchObject({ text: 'Send a regular message', delivery: 'queue' }))
    expect(rendered.fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/command')).toBeUndefined()
  })
})

describe('PromptInput fork composer features', () => {
  it('sends quote-only content and removes only the submitted quotes', async () => {
    const { fetchFake } = await renderPromptInput()
    act(() => {
      useComposerQuoteStore.getState().addQuote('test-session', {
        id: 'quote-1', text: 'Quoted reply', comment: 'Please clarify', source: 'the reply', messageId: 'msg-1',
      })
    })
    expect(screen.getByText('Quoted reply')).toBeInTheDocument()
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
      text: 'From the reply:\n> Quoted reply\n\nPlease clarify',
    }))
    await waitFor(() => expect(useComposerQuoteStore.getState().quotes['test-session']).toEqual([]))
  })

  it('keeps sandbox and permission toggles in the upstream mobile plus surface', async () => {
    const { fetchFake } = await renderPromptInput({ mobile: true })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Attach image or PDF' }))

    expect(screen.getByRole('menuitem', { name: 'Camera' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Photos' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Files' })).toBeInTheDocument()
    const permission = screen.getByRole('menuitemcheckbox', { name: /Accept all permissions/ })
    const sandbox = screen.getByRole('menuitemcheckbox', { name: /Sandbox commands/ })
    await waitFor(() => expect(sandbox).toBeEnabled())
    expect(permission).toBeEnabled()
    await user.click(sandbox)

    await waitFor(() => expect(fetchFake.lastRequest('PUT', '/api/session-sandbox/test-session')).toBeDefined())
  })
})
