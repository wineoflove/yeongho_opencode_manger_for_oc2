import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getLocale, setLocale, type Locale } from '@/i18n/locale'
import { parseNetworkError } from '@/lib/opencode-errors'
import { z } from 'zod'
import { createFetchFake, type FetchRouteResult } from '@/test/fetchFake'
import { FetchError, fetchWrapper } from './fetchWrapper'

function installFailingRoute(reply: FetchRouteResult): void {
  const fetchFake = createFetchFake([{ method: 'GET', path: '/api/x', respond: () => reply }])
  fetchFake.install()
}

describe('fetchWrapper error bodies', () => {
  let original: Locale
  beforeEach(() => {
    original = getLocale()
    setLocale('en')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    setLocale(original)
  })

  it('uses the JSON error message', async () => {
    installFailingRoute({ status: 404, json: { error: 'Session not found', code: 'NOT_FOUND' } })

    const request = fetchWrapper('/api/x', z.object({}))

    await expect(request).rejects.toBeInstanceOf(FetchError)
    await expect(request).rejects.toMatchObject({
      message: 'Session not found',
      statusCode: 404,
      code: 'NOT_FOUND',
    })
  })

  it('localizes local fallback errors but preserves machine-readable failure codes', async () => {
    setLocale('ko')
    installFailingRoute({ status: 524, text: '<html>private gateway body</html>' })
    await expect(fetchWrapper('/api/x', z.object({}))).rejects.toMatchObject({
      message: '요청에 실패했습니다 (상태 코드: 524)',
      statusCode: 524,
    })
    installFailingRoute({ status: 200, text: 'not JSON' })
    await expect(fetchWrapper('/api/x', z.object({}))).rejects.toMatchObject({
      message: 'JSON 응답이 올바르지 않습니다',
      code: 'INVALID_JSON',
    })
    createFetchFake([{
      method: 'GET',
      path: '/api/x',
      respond: () => {
        throw new DOMException('Aborted', 'AbortError')
      },
    }]).install()
    const error = await fetchWrapper('/api/x', z.object({})).catch((caught: Error) => caught)
    expect(error).toMatchObject({
      message: '요청 시간이 초과되었습니다',
      statusCode: 408,
      code: 'TIMEOUT',
    })
    expect(parseNetworkError(error)).toMatchObject({
      title: '요청 시간이 초과되었습니다',
      isRetryable: true,
    })
  })

  it('keeps a plain-text error body', async () => {
    installFailingRoute({ status: 502, text: 'upstream unavailable' })

    await expect(fetchWrapper('/api/x', z.object({}))).rejects.toMatchObject({
      message: 'upstream unavailable',
    })
  })

  it('replaces an HTML error page with a status message', async () => {
    installFailingRoute({ status: 524, text: '<!DOCTYPE html><html><body>A timeout occurred</body></html>' })

    await expect(fetchWrapper('/api/x', z.object({}))).rejects.toMatchObject({
      message: 'Request failed with status 524',
    })
  })

  it('renders validation detail paths that contain array indexes', async () => {
    installFailingRoute({
      status: 400,
      json: {
        error: 'Invalid request body',
        details: [{ path: ['items', 0, 'name'], message: 'Required' }],
      },
    })

    await expect(fetchWrapper('/api/x', z.object({}))).rejects.toMatchObject({
      message: 'Invalid request body',
      detail: 'items.0.name: Required',
    })
  })

  it('validates schema-based responses', async () => {
    installFailingRoute({ json: { count: 'not a number' } })

    await expect(fetchWrapper('/api/x', z.object({ count: z.number() }))).rejects.toMatchObject({
      statusCode: 200,
      code: 'INVALID_RESPONSE',
    })
  })

  it('preserves the legacy options argument and response contract', async () => {
    const fetchFake = createFetchFake([{
      method: 'POST',
      path: '/api/x',
      respond: () => ({ json: { success: true, extra: 'retained' } }),
    }])
    fetchFake.install()

    await expect(fetchWrapper<{ success: boolean; extra: string }>('/api/x', {
      method: 'POST',
      params: { scope: 'fork' },
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    })).resolves.toEqual({ success: true, extra: 'retained' })
    const request = fetchFake.lastRequest('POST', '/api/x')
    expect(request?.searchParams.get('scope')).toBe('fork')
    expect(request?.body).toEqual({ enabled: true })
  })
})
