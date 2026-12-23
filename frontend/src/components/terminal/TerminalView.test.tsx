import { createRef, StrictMode, type ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { installMatchMedia, installResizeObserver, installWebSocket, type WebSocketFake } from '@/test/browserFakes'
import { createFetchFake, type FetchFake } from '@/test/fetchFake'
import { TerminalView, type TerminalViewHandle } from './TerminalView'
import { setLocale } from '@/i18n/locale'

function xtermInput(): HTMLTextAreaElement {
  const textarea = document.querySelector('.xterm-helper-textarea')
  if (!(textarea instanceof HTMLTextAreaElement)) throw new Error('xterm helper textarea missing')
  return textarea
}

function pressKey(key: string, keyCode: number) {
  act(() => {
    xtermInput().dispatchEvent(
      new KeyboardEvent('keydown', { key, keyCode, which: keyCode, code: `Key${key.toUpperCase()}`, bubbles: true }),
    )
  })
}

function terminalContainer(container: HTMLElement): HTMLElement {
  const element = container.querySelector('[data-terminal-id="t1"]')
  if (!(element instanceof HTMLElement)) throw new Error('terminal container missing')
  return element
}

function setVisibleSize(container: HTMLElement) {
  Object.defineProperty(container, 'clientWidth', { value: 800, configurable: true })
  Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true })
}

let socketFake: WebSocketFake
let fetchFake: FetchFake

function renderView(overrides: Partial<ComponentProps<typeof TerminalView>> = {}) {
  const ref = createRef<TerminalViewHandle>()
  const onCtrlConsumed = vi.fn()
  const view = render(
    <TerminalView
      ref={ref}
      target={{ kind: 'repo', repoId: 1 }}
      directory="/repo"
      ptyID="t1"
      active
      ctrlArmed={false}
      onCtrlConsumed={onCtrlConsumed}
      onOpenLink={vi.fn()}
      onExited={vi.fn()}
      {...overrides}
    />,
  )
  return { ref, onCtrlConsumed, view }
}

describe('TerminalView input handling', () => {
  it('sends key-bar arrows as CSI normally and as SS3 in application cursor mode', () => {
    vi.useFakeTimers()
    const { ref } = renderView()
    const connection = openSocket()

    act(() => {
      ref.current?.sendArrow('up')
    })
    expect(connection.sent).toEqual(['\x1b[A'])

    act(() => {
      connection.message('\x1b[?1h')
      vi.advanceTimersByTime(10)
    })
    act(() => {
      ref.current?.sendArrow('left')
    })
    expect(connection.sent).toEqual(['\x1b[A', '\x1bOD'])
  })

  it.each([false, true])(
    'applies armed modifiers to key-bar arrows and consumes them before the next character (application mode %s)',
    (applicationMode) => {
      vi.useFakeTimers()
      const arrow = applicationMode ? '\x1bOA' : '\x1b[A'
      const onAltConsumed = vi.fn()
      const alt = renderView({ altArmed: true, onAltConsumed })
      const altConnection = openSocket()
      act(() => {
        altConnection.message(applicationMode ? '\x1b[?1h' : '\x1b[?1l')
        vi.advanceTimersByTime(10)
      })
      act(() => {
        alt.ref.current?.sendArrow('up')
        alt.ref.current?.send('c')
      })
      expect(altConnection.sent).toEqual([`\x1b${arrow}`, 'c'])
      expect(onAltConsumed).toHaveBeenCalledTimes(1)

      alt.view.unmount()
      const ctrl = renderView({ ctrlArmed: true })
      const ctrlConnection = openSocket()
      act(() => {
        ctrlConnection.message(applicationMode ? '\x1b[?1h' : '\x1b[?1l')
        vi.advanceTimersByTime(10)
      })
      act(() => {
        ctrl.ref.current?.sendArrow('up')
        ctrl.ref.current?.send('c')
      })
      expect(ctrlConnection.sent).toEqual([arrow, 'c'])
      expect(ctrl.onCtrlConsumed).toHaveBeenCalledTimes(1)
    },
  )

  it('writes a localized notice when the process exits', async () => {
    setLocale('ko')
    try {
      const onExited = vi.fn()
      const { view } = renderView({ onExited })
      const connection = openSocket()
      act(() => {
        connection.serverClose(1000)
      })
      await waitFor(() => expect(view.container).toHaveTextContent('[프로세스가 종료되었습니다]'))
      expect(onExited).toHaveBeenCalledTimes(1)
    } finally {
      setLocale('en')
    }
  })

  it.each(['ctrl', 'alt'] as const)(
    'does not re-arm a consumed %s modifier when the parent rerenders with the same armed prop',
    (modifier) => {
      const ref = createRef<TerminalViewHandle>()
      const onCtrlConsumed = vi.fn()
      const onAltConsumed = vi.fn()
      const props: ComponentProps<typeof TerminalView> = {
        target: { kind: 'repo', repoId: 1 },
        directory: '/repo',
        ptyID: 't1',
        active: true,
        ctrlArmed: modifier === 'ctrl',
        onCtrlConsumed,
        altArmed: modifier === 'alt',
        onAltConsumed,
        onOpenLink: vi.fn(),
        onExited: vi.fn(),
      }
      const { rerender } = render(<TerminalView ref={ref} {...props} />)
      openSocket()
      const consumed = modifier === 'ctrl' ? onCtrlConsumed : onAltConsumed

      act(() => {
        ref.current?.sendArrow('up')
      })
      rerender(<TerminalView ref={ref} {...props} directory="/repo/other" />)
      const connection = openSocket()
      act(() => {
        ref.current?.send('c')
      })
      expect(connection.sent).toEqual(['c'])
      expect(consumed).toHaveBeenCalledTimes(1)

      const off = modifier === 'ctrl' ? { ctrlArmed: false } : { altArmed: false }
      const on = modifier === 'ctrl' ? { ctrlArmed: true } : { altArmed: true }
      rerender(<TerminalView ref={ref} {...props} {...off} directory="/repo/other" />)
      rerender(<TerminalView ref={ref} {...props} {...on} directory="/repo/other" />)
      act(() => {
        ref.current?.send('c')
      })
      expect(connection.sent).toEqual(['c', modifier === 'ctrl' ? '\x03' : '\x1bc'])
      expect(consumed).toHaveBeenCalledTimes(2)
    },
  )

  it('keeps a consumed modifier disarmed across StrictMode replays and same-value rerenders', () => {
    const ref = createRef<TerminalViewHandle>()
    const onCtrlConsumed = vi.fn()
    const props: ComponentProps<typeof TerminalView> = {
      target: { kind: 'repo', repoId: 1 },
      directory: '/repo',
      ptyID: 't1',
      active: true,
      ctrlArmed: true,
      onCtrlConsumed,
      onOpenLink: vi.fn(),
      onExited: vi.fn(),
    }
    const { rerender } = render(
      <StrictMode>
        <TerminalView ref={ref} {...props} />
      </StrictMode>,
    )
    const firstConnection = openSocket()

    act(() => {
      ref.current?.send('c')
    })
    rerender(
      <StrictMode>
        <TerminalView ref={ref} {...props} directory="/repo/other" />
      </StrictMode>,
    )
    const connection = openSocket()
    act(() => {
      ref.current?.send('c')
    })

    expect(firstConnection.sent).toEqual(['\x03'])
    expect(connection.sent).toEqual(['c'])
    expect(onCtrlConsumed).toHaveBeenCalledTimes(1)
  })

  it('consumes each one-shot modifier once even when two inputs arrive before a rerender', () => {
    const onAltConsumed = vi.fn()
    const { ref, onCtrlConsumed } = renderView({ ctrlArmed: true, altArmed: true, onAltConsumed })
    const connection = openSocket()

    act(() => {
      ref.current?.send('x')
      ref.current?.send('x')
    })

    expect(connection.sent).toEqual(['\x1b\x18', 'x'])
    expect(onCtrlConsumed).toHaveBeenCalledTimes(1)
    expect(onAltConsumed).toHaveBeenCalledTimes(1)
  })

  it('meta-prefixes the next input once while alt is armed and combines it with ctrl', () => {
    const onAltConsumed = vi.fn()
    const { ref, view } = renderView({ altArmed: true, onAltConsumed })
    const connection = openSocket()

    pressKey('b', 66)
    expect(connection.sent).toEqual(['\x1bb'])
    expect(onAltConsumed).toHaveBeenCalledTimes(1)
    expect(ref.current).not.toBeNull()
    view.unmount()

    const combined = renderView({ altArmed: true, ctrlArmed: true, onAltConsumed })
    const combinedConnection = openSocket()
    act(() => {
      combined.ref.current?.send('x')
    })
    expect(combinedConnection.sent).toEqual(['\x1b\x18'])
  })
})

function openSocket() {
  const connection = socketFake.instances.filter((instance) => instance.url.includes('/terminals/t1/connect')).at(-1)
  if (!connection) throw new Error('terminal socket missing')
  act(() => connection.open())
  return connection
}

beforeEach(() => {
  installMatchMedia(false)
  socketFake = installWebSocket()
  fetchFake = createFetchFake([
    { method: 'PATCH', path: '/api/repos/1/terminals/t1', respond: () => ({ status: 204 }) },
  ])
  fetchFake.install()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('TerminalView input handling', () => {
  it('applies the ctrl modifier and consumes it for imperative key-bar sends', () => {
    const { ref, onCtrlConsumed } = renderView({ ctrlArmed: true })
    const connection = openSocket()

    act(() => {
      ref.current?.send('c')
    })

    expect(connection.sent).toEqual(['\u0003'])
    expect(onCtrlConsumed).toHaveBeenCalledTimes(1)
  })

  it('applies the ctrl modifier to keyboard input while armed', () => {
    const { onCtrlConsumed } = renderView({ ctrlArmed: true })
    const connection = openSocket()

    pressKey('c', 67)

    expect(connection.sent).toEqual(['\u0003'])
    expect(onCtrlConsumed).toHaveBeenCalledTimes(1)
  })

  it('consumes ctrl exactly once so subsequent keyboard input is unmodified', () => {
    const ref = createRef<TerminalViewHandle>()
    const onCtrlConsumed = vi.fn()
    const props: ComponentProps<typeof TerminalView> = {
      target: { kind: 'repo', repoId: 1 },
      directory: '/repo',
      ptyID: 't1',
      active: true,
      ctrlArmed: true,
      onCtrlConsumed,
      onOpenLink: vi.fn(),
      onExited: vi.fn(),
    }

    const { rerender } = render(<TerminalView ref={ref} {...props} />)
    const connection = openSocket()

    act(() => {
      ref.current?.send('c')
    })
    expect(connection.sent).toEqual(['\u0003'])
    expect(onCtrlConsumed).toHaveBeenCalledTimes(1)

    rerender(<TerminalView ref={ref} {...props} ctrlArmed={false} />)

    pressKey('c', 67)

    expect(connection.sent).toEqual(['\u0003', 'c'])
    expect(onCtrlConsumed).toHaveBeenCalledTimes(1)
  })
})

describe('TerminalView resize', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('sends a resize only when the fitted size changes', () => {
    const resizeObserver = installResizeObserver()
    const { view } = renderView()
    setVisibleSize(terminalContainer(view.container))

    act(() => {
      vi.advanceTimersByTime(150)
    })
    const resizeRequests = fetchFake.findRequests('PATCH', '/api/repos/1/terminals/t1')
    expect(resizeRequests).toHaveLength(1)
    expect(resizeRequests[0].body).toMatchObject({ directory: '/repo' })

    act(() => {
      resizeObserver.reportHeight(400)
      vi.advanceTimersByTime(150)
    })
    act(() => {
      resizeObserver.reportHeight(400)
      vi.advanceTimersByTime(150)
    })

    expect(fetchFake.findRequests('PATCH', '/api/repos/1/terminals/t1')).toHaveLength(1)
  })

  it('does not send a resize while the view is hidden', () => {
    installResizeObserver()
    const { view } = renderView({ active: false })
    setVisibleSize(terminalContainer(view.container))

    act(() => {
      vi.advanceTimersByTime(150)
    })

    expect(fetchFake.findRequests('PATCH', '/api/repos/1/terminals/t1')).toHaveLength(0)
  })

  it('does not send a resize when the container has no size', () => {
    installResizeObserver()
    renderView()

    act(() => {
      vi.advanceTimersByTime(150)
    })

    expect(fetchFake.findRequests('PATCH', '/api/repos/1/terminals/t1')).toHaveLength(0)
  })
})
