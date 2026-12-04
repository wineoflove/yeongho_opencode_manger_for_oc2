import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { createMcpServer } from '../src/mcp-server.mjs'
import { ToolError } from '../src/tool-error.mjs'

function harness(tools) {
  const input = new PassThrough()
  const output = new PassThrough()
  const messages = []
  const waiters = []
  let buffer = ''
  output.on('data', (chunk) => {
    buffer += chunk.toString()
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, index))
      buffer = buffer.slice(index + 1)
      messages.push(message)
      for (const waiter of [...waiters]) {
        if (waiter.match(message)) {
          waiters.splice(waiters.indexOf(waiter), 1)
          waiter.resolve(message)
        }
      }
    }
  })
  const server = createMcpServer({ name: 'test', version: '1.0.0', instructions: 'hi', tools, input, output })
  const waitFor = (match) =>
    new Promise((resolve) => {
      const existing = messages.find(match)
      if (existing) return resolve(existing)
      waiters.push({ match, resolve })
    })
  const request = (id, method, params) => {
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    return waitFor((message) => message.id === id)
  }
  return { input, messages, request, waitFor, server }
}

const echoTool = {
  name: 'echo',
  description: 'echo',
  inputSchema: { type: 'object' },
  handler: async (args, { progress }) => {
    progress('step')
    if (args.fail) throw new ToolError('bad input', { field: 'fail' })
    if (args.crash) throw new Error('boom')
    return { content: [{ type: 'text', text: JSON.stringify(args) }] }
  },
}

test('initialize negotiates the protocol version and advertises tools', async () => {
  const { request, input } = harness([echoTool])
  const known = await request(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {} })
  assert.equal(known.result.protocolVersion, '2025-03-26')
  assert.deepEqual(known.result.capabilities, { tools: { listChanged: false } })
  assert.equal(known.result.serverInfo.name, 'test')
  const unknown = await request(2, 'initialize', { protocolVersion: '1999-01-01' })
  assert.equal(unknown.result.protocolVersion, '2025-06-18')
  const listed = await request(3, 'tools/list', {})
  assert.deepEqual(
    listed.result.tools.map((tool) => tool.name),
    ['echo'],
  )
  assert.equal('handler' in listed.result.tools[0], false)
  assert.deepEqual((await request(4, 'ping')).result, {})
  input.end()
})

test('tools/call returns results, tool errors and protocol errors distinctly', async () => {
  const { request, input, waitFor } = harness([echoTool])
  const ok = await request(1, 'tools/call', { name: 'echo', arguments: { a: 1 }, _meta: { progressToken: 'p1' } })
  assert.equal(ok.result.content[0].text, '{"a":1}')
  const progress = await waitFor((message) => message.method === 'notifications/progress')
  assert.deepEqual(progress.params, { progressToken: 'p1', progress: 1, message: 'step' })

  const toolError = await request(2, 'tools/call', { name: 'echo', arguments: { fail: true } })
  assert.equal(toolError.result.isError, true)
  assert.match(toolError.result.content[0].text, /bad input/)
  assert.match(toolError.result.content[0].text, /"field": "fail"/)

  const crash = await request(3, 'tools/call', { name: 'echo', arguments: { crash: true } })
  assert.match(crash.result.content[0].text, /^Internal error\./)
  assert.doesNotMatch(crash.result.content[0].text, /boom/)

  assert.equal((await request(4, 'tools/call', { name: 'missing' })).error.code, -32602)
  assert.equal((await request(5, 'resources/list')).error.code, -32601)
  input.end()
})

test('progress is not sent without a progress token', async () => {
  const { request, input, messages } = harness([echoTool])
  await request(1, 'tools/call', { name: 'echo', arguments: {} })
  assert.equal(
    messages.some((message) => message.method === 'notifications/progress'),
    false,
  )
  input.end()
})

test('cancellation aborts the running handler and suppresses its response', async () => {
  let observedAbort = false
  const slow = {
    name: 'slow',
    inputSchema: { type: 'object' },
    handler: (args, { signal }) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          observedAbort = true
          resolve({ content: [] })
        })
      }),
  }
  const { input, messages, request } = harness([slow])
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'slow' } })}\n`)
  input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 7 } })}\n`)
  await request(8, 'ping')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(observedAbort, true)
  assert.equal(
    messages.some((message) => message.id === 7),
    false,
  )
  input.end()
})

test('malformed JSON yields a parse error and closing stdin aborts in-flight calls', async () => {
  let aborted = false
  const pending = {
    name: 'pending',
    inputSchema: { type: 'object' },
    handler: (args, { signal }) =>
      new Promise(() => {
        signal.addEventListener('abort', () => {
          aborted = true
        })
      }),
  }
  const { input, waitFor, server } = harness([pending])
  input.write('{not json\n')
  assert.equal((await waitFor((message) => message.error?.code === -32700)).error.message, 'Parse error')
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pending' } })}\n`)
  await new Promise((resolve) => setImmediate(resolve))
  input.end()
  await server.closed
  assert.equal(aborted, true)
})
