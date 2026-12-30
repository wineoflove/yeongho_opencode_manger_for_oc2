import { useState, useEffect } from 'react'

const isTextInputFocused = () => {
  const el = document.activeElement
  if (!el) return false
  const tag = el.tagName
  return tag === 'TEXTAREA' || tag === 'INPUT' || (el instanceof HTMLElement && el.isContentEditable)
}

interface UseVisualViewportOptions {
  enabled?: boolean
}

export function useVisualViewport({ enabled = true }: UseVisualViewportOptions = {}) {
  const [keyboardHeight, setKeyboardHeight] = useState(0)

  useEffect(() => {
    if (!enabled) {
      setKeyboardHeight(0)
      return
    }
    const viewport = window.visualViewport
    if (!viewport) return

    const update = () => {
      if (!isTextInputFocused()) {
        setKeyboardHeight(0)
        return
      }
      const layoutHeight = window.innerHeight
      const visualHeight = viewport.height + viewport.offsetTop
      const offset = Math.max(0, layoutHeight - visualHeight)
      setKeyboardHeight(offset)
    }

    let pendingUpdate: ReturnType<typeof setTimeout> | undefined
    const updateAfterTap = () => {
      clearTimeout(pendingUpdate)
      pendingUpdate = setTimeout(update, 0)
    }

    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    window.addEventListener('focusin', updateAfterTap)
    window.addEventListener('focusout', updateAfterTap)
    window.addEventListener('pageshow', update)
    document.addEventListener('visibilitychange', update)
    update()

    return () => {
      clearTimeout(pendingUpdate)
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      window.removeEventListener('focusin', updateAfterTap)
      window.removeEventListener('focusout', updateAfterTap)
      window.removeEventListener('pageshow', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [enabled])

  return { keyboardHeight }
}
