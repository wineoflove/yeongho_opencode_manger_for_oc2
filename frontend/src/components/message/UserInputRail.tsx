import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Clock } from 'lucide-react'
import type { UserInput } from '@/lib/userInputs'
import { cn } from '@/lib/utils'
import { t } from '@/i18n/translate'

const TICK_WIDTHS_BY_DISTANCE = [32, 24, 17, 13]
const TICK_WIDTH = 10
const CURRENT_TICK_WIDTH = 14
const CURRENT_INPUT_OFFSET_PX = 64
const BOTTOM_THRESHOLD_PX = 48

function findCurrentInputId(container: HTMLElement): string | undefined {
  const elements = Array.from(container.querySelectorAll<HTMLElement>('[data-user-input]'))
  if (container.scrollHeight - container.scrollTop - container.clientHeight < BOTTOM_THRESHOLD_PX) {
    return elements.at(-1)?.dataset.userInput
  }
  const limit = container.getBoundingClientRect().top + CURRENT_INPUT_OFFSET_PX
  const passed = elements.filter((element) => element.getBoundingClientRect().top <= limit)
  return (passed.at(-1) ?? elements[0])?.dataset.userInput
}

function useCurrentInputId(container: HTMLElement | null, inputs: readonly UserInput[]): string | undefined {
  const [currentId, setCurrentId] = useState<string>()

  useEffect(() => {
    if (!container) return
    let frame = 0
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setCurrentId(findCurrentInputId(container)))
    }
    schedule()
    container.addEventListener('scroll', schedule, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      container.removeEventListener('scroll', schedule)
    }
  }, [container, inputs])

  return currentId
}

function tickWidth(index: number, hoveredIndex: number, isCurrent: boolean): number {
  const resting = isCurrent ? CURRENT_TICK_WIDTH : TICK_WIDTH
  if (hoveredIndex < 0) return resting
  return Math.max(resting, TICK_WIDTHS_BY_DISTANCE[Math.abs(index - hoveredIndex)] ?? 0)
}

interface UserInputRailProps {
  inputs: readonly UserInput[]
  container: HTMLElement | null
  bottomInset: number
  onJump: (messageID: string) => void
}

export function UserInputRail({ inputs, container, bottomInset, onJump }: UserInputRailProps) {
  const [hovered, setHovered] = useState<{ id: string; top: number } | null>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const currentId = useCurrentInputId(container, inputs)
  const currentIndex = inputs.findIndex((input) => input.id === currentId)
  const hoveredIndex = hovered ? inputs.findIndex((input) => input.id === hovered.id) : -1
  const isHovering = hovered !== null

  useEffect(() => {
    const list = listRef.current
    const tick = list?.children[currentIndex]
    if (!list || !tick || isHovering) return
    const offset = tick.getBoundingClientRect().top - list.getBoundingClientRect().top
    list.scrollTop += offset - list.clientHeight / 2
  }, [currentIndex, inputs.length, isHovering])

  const showPreview = (id: string, tick: HTMLElement) => {
    const rail = railRef.current
    if (!rail) return
    const rect = tick.getBoundingClientRect()
    setHovered({ id, top: rect.top + rect.height / 2 - rail.getBoundingClientRect().top })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: inputs.length - 1 }[event.key]
    if (target === undefined) return
    event.preventDefault()
    const tick = listRef.current?.children[target]
    if (tick instanceof HTMLElement) tick.focus()
  }

  const tabStop = hoveredIndex >= 0 ? hoveredIndex : Math.max(currentIndex, 0)

  return (
    <div
      ref={railRef}
      role="navigation"
      aria-label={t('My inputs')}
      className="pointer-events-none absolute left-0 top-4 flex flex-col justify-center"
      style={{ bottom: bottomInset }}
    >
      <div
        ref={listRef}
        onPointerLeave={() => setHovered(null)}
        className={cn(
          'pointer-events-auto flex max-h-full flex-col overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          isHovering ? 'w-11' : 'w-5',
        )}
      >
        {inputs.map((input, index) => {
          const isCurrent = index === currentIndex
          return (
            <button
              key={input.id}
              type="button"
              tabIndex={index === tabStop ? 0 : -1}
              aria-label={input.preview || t('Attachment only')}
              aria-current={isCurrent ? 'location' : undefined}
              onPointerEnter={(event) => showPreview(input.id, event.currentTarget)}
              onFocus={(event) => showPreview(input.id, event.currentTarget)}
              onBlur={() => setHovered(null)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              onClick={() => onJump(input.id)}
              className="flex h-2.5 w-full shrink-0 cursor-pointer items-center pl-1.5 focus:outline-none"
            >
              <span
                className={cn(
                  'h-0.5 rounded-full transition-[width] duration-100 motion-reduce:transition-none',
                  index === hoveredIndex
                    ? 'bg-foreground'
                    : isCurrent
                      ? 'bg-warning'
                      : 'bg-muted-foreground/50',
                )}
                style={{ width: tickWidth(index, hoveredIndex, isCurrent) }}
              />
            </button>
          )
        })}
      </div>
      {hovered && hoveredIndex >= 0 && (
        <div
          aria-hidden="true"
          style={{ top: hovered.top }}
          className="absolute left-12 flex w-max max-w-80 -translate-y-1/2 items-center gap-2 rounded-lg border border-border bg-popover px-3 py-1.5 text-sm text-popover-foreground shadow-lg"
        >
          <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{inputs[hoveredIndex].preview || t('Attachment only')}</span>
        </div>
      )}
    </div>
  )
}
