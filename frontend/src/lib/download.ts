import { FetchError, fetchWrapperBlob, fetchWrapperVoid } from '@/api/fetchWrapper'
import { showToast } from './toast'
import { t } from '@/i18n/translate'

declare global {
  interface Navigator {
    standalone?: boolean
  }
}

function isIosHomeScreenApp(): boolean {
  const isIos =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (!isIos) return false

  const isStandalone =
    navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches
  return isStandalone
}

function saveViaAnchor(href: string, filename: string): void {
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

async function saveViaShareSheet(blob: Blob, filename: string): Promise<boolean> {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' })

  if (!navigator.canShare?.({ files: [file] })) {
    showToast.error(t('{filename} cannot be saved from this device', { filename }))
    return false
  }

  try {
    await navigator.share({ files: [file] })
    return true
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ''
    if (name === 'AbortError') return false
    if (name === 'NotAllowedError') {
      showToast.info(t('Tap Save to finish saving {filename}', { filename }), {
        action: { label: t('Save'), onClick: () => void saveViaShareSheet(blob, filename) },
      })
      return false
    }
    showToast.error(t('Failed to save {filename}', { filename }))
    return false
  }
}

export async function saveFile(blob: Blob, filename: string): Promise<boolean> {
  if (isIosHomeScreenApp()) {
    return saveViaShareSheet(blob, filename)
  }

  const url = URL.createObjectURL(blob)
  saveViaAnchor(url, filename)
  setTimeout(() => URL.revokeObjectURL(url), 0)
  return true
}

export async function saveFileFromUrl(url: string, filename: string): Promise<boolean> {
  try {
    if (isIosHomeScreenApp()) {
      return await saveFile(await fetchWrapperBlob(url), filename)
    }

    await fetchWrapperVoid(url, { method: 'HEAD', cache: 'no-store' })
    saveViaAnchor(url, filename)
    return true
  } catch (error) {
    if (error instanceof FetchError && error.statusCode === 413) {
      showToast.error(t('{filename} exceeds the download limit. Raise the limit in General Settings and try again.', { filename }))
    } else {
      showToast.error(t('Failed to save {filename}', { filename }))
    }
    return false
  }
}
