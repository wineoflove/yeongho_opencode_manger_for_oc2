import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'

const envelope = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'artifacts-test', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
}
const entry = new URL('../pooled.mjs', import.meta.url).href
const bootstrap = `
import { setTimeout } from 'node:timers/promises'
import { serveArtifacts } from ${JSON.stringify(entry)}
const observation = new Map()
const tool = { name: 'fixture', description: 'Test-only cancellation fixture', inputSchema: {type:'object'}, async handler(args, {signal}) {
  if (args.lookup) return {content:[{type:'text',text:observation.get(args.lookup) ?? 'missing'}]}
  observation.set(args.key, 'started')
  try { await setTimeout(args.delay, null, {signal}) }
  catch (error) { observation.set(args.key, 'cancelled'); throw error }
  observation.set(args.key, 'completed')
  return {content:[{type:'text',text:args.key}]}
}}
serveArtifacts([tool])
`

function client(t, command, env) {
  const proc = spawn(process.execPath, command, {
    env: { PATH: process.env.PATH, ...env },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const exit = once(proc, 'close')
  t.after(async () => {
    proc.stdin.end()
    const timer = setTimeout(() => proc.kill('SIGKILL'), 1500).unref()
    try { const [code, signal] = await exit; assert.deepEqual([code, signal], [0, null]) }
    finally { clearTimeout(timer) }
  })
  const messages = new Map()
  const reads = new Map()
  createInterface({ input: proc.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    messages.set(message.id, message)
    reads.get(message.id)?.(message)
  })
  const send = (method, params, id) => proc.stdin.write(`${JSON.stringify({
    jsonrpc: '2.0', id, method, params: { ...params, _meta: envelope },
  })}\n`)
  return {
    send,
    received: (id) => messages.has(id),
    async request(id, method, params) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error(`No ${method} response (id=${id})`)), 4000)
      try {
        const response = await new Promise((resolve, reject) => {
          controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
          reads.set(id, resolve)
          send(method, params, id)
        })
        assert.equal(response.error, undefined)
        return response.result
      } finally { clearTimeout(timer); reads.delete(id) }
    },
  }
}

test('modern stdio retains the six tools, path boundaries and the existing job status contract', async (t) => {
  // macOS temp folders sit behind symlinks (/tmp, /var), and the runner must be a real path.
  const root = await mkdtemp(join(await realpath(tmpdir()), 'oc2-artifacts-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const downloads = join(root, 'downloads')
  await mkdir(downloads)
  await mkdir(join(root, '.cache', 'claude-artifacts-mcp', 'runner'), { recursive: true, mode: 0o700 })
  const html = '<!doctype html><html><style>:root{--accent: #123456;}</style></html>'
  const source = join(downloads, 'design.html')
  const outside = join(root, 'outside.html')
  await Promise.all([writeFile(source, html), writeFile(outside, html)])
  const transport = client(t, [new URL('../server-pooled.mjs', import.meta.url).pathname], {
    HOME: root, CLAUDE_ARTIFACTS_ENABLE_GENERATION: '1', CLAUDE_ARTIFACTS_IMPORT_ROOTS: downloads,
  })
  const list = await transport.request(1, 'server/discover', {})
  assert.ok(list.supportedVersions.includes('2026-07-28'))
  const { tools } = await transport.request(2, 'tools/list', {})
  assert.deepEqual(tools.map((item) => item.name), [
    'status', 'artifact_import', 'bundle_tokens', 'artifact_generate', 'artifact_job_status', 'artifact_workflow',
  ])
  const call = (id, name, args = {}) => transport.request(id, 'tools/call', { name, arguments: args })
  const status = await call(3, 'status')
  assert.deepEqual(JSON.parse(status.content[0].text).importRoots, [downloads])
  const [allowed, denied] = await Promise.all([
    call(4, 'artifact_import', { source }),
    call(5, 'artifact_import', { source: outside }),
  ])
  assert.equal(allowed.isError, undefined)
  assert.match(denied.content[0].text, /outside the allowed/)
  assert.equal(denied.isError, true)
  const { bundleId } = JSON.parse(allowed.content[0].text)
  assert.match((await call(6, 'bundle_tokens', { bundleId })).content[0].text, /--accent/)
  const unknownJob = await call(7, 'artifact_job_status', { jobId: 'design-00000000-0000-4000-8000-000000000000' })
  assert.equal(unknownJob.isError, true)
  assert.match(unknownJob.content[0].text, /job was not found/i)
})

test('cancelling one call does not abort a concurrent request on the same connection', async (t) => {
  const transport = client(t, ['--input-type=module', '--eval', bootstrap])
  await transport.request(1, 'server/discover', {})
  const call = (id, args) => transport.request(id, 'tools/call', { name: 'fixture', arguments: args })
  transport.send('tools/call', { name: 'fixture', arguments: { key: 'a', delay: 3000 } }, 2)
  const sibling = call(3, { key: 'b', delay: 250 })
  assert.equal((await call(4, { lookup: 'a' })).content[0].text, 'started')
  transport.send('notifications/cancelled', { requestId: 2 })
  assert.equal((await sibling).content[0].text, 'b')
  assert.equal((await call(5, { lookup: 'a' })).content[0].text, 'cancelled')
  assert.equal(transport.received(2), false)
})
