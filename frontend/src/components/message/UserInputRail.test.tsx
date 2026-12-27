import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { UserInputRail } from './UserInputRail'

const inputs = ['first', 'second', 'third', 'fourth', 'fifth', ''].map((preview, index) => ({
  id: `m${index}`,
  created: index,
  preview,
}))

function renderRail(onJump = vi.fn()) {
  render(<UserInputRail inputs={inputs} container={null} bottomInset={0} onJump={onJump} />)
  return onJump
}

function widthOf(name: string) {
  const tick = screen.getByRole('button', { name }).firstElementChild
  return tick instanceof HTMLElement ? tick.style.width : undefined
}

describe('UserInputRail', () => {
  it('lengthens the hovered tick, tapers its neighbours and previews the input', () => {
    renderRail()
    const tick = screen.getByRole('button', { name: 'second' })
    expect(widthOf('second')).toBe('10px')

    fireEvent.pointerEnter(tick)
    expect(widthOf('second')).toBe('32px')
    expect(widthOf('first')).toBe('24px')
    expect(widthOf('fourth')).toBe('17px')
    expect(screen.getByText('second')).toBeInTheDocument()

    fireEvent.pointerLeave(tick.parentElement!)
    expect(screen.queryByText('second')).not.toBeInTheDocument()
    expect(widthOf('second')).toBe('10px')
  })

  it('jumps to the clicked input and names attachment-only inputs', () => {
    const onJump = renderRail()
    fireEvent.click(screen.getByRole('button', { name: 'Attachment only' }))
    expect(onJump).toHaveBeenCalledWith('m5')
  })

  it('is one tab stop moved through with the arrow keys', () => {
    renderRail()
    const first = screen.getByRole('button', { name: 'first' })
    expect(screen.getAllByRole('button').filter((button) => button.tabIndex === 0)).toEqual([first])
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(screen.getByRole('button', { name: 'second' })).toHaveFocus()
    expect(screen.getByText('second')).toBeInTheDocument()
  })
})
