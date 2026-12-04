import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdir, readFile, readdir, symlink, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { MAX_SOURCE_BYTES } from '../src/exports.mjs'
import { createTools } from '../src/tools.mjs'
import { tempDir, writeTree } from './helpers.mjs'

const exec = promisify(execFile)
const response = (result) => JSON.parse(result.content[0].text)

async function setup(t) {
  const root = await tempDir(t)
  const downloads = join(root, 'downloads')
  const cache = join(root, 'cache')
  await mkdir(downloads)
  const tools = new Map(createTools({ importRoots: [downloads], bundlesRoot: cache }).map((tool) => [tool.name, tool]))
  const call = async (name, args, signal) => response(await tools.get(name).handler(args, { signal }))
  return { root, downloads, cache, call }
}

test('imports a real ZIP, preserves assets, coalesces concurrent imports, and extracts CSS tokens', async (t) => {
  const { root, downloads, cache, call } = await setup(t)
  const fixture = join(root, 'fixture')
  const html = '<!doctype html><html><style>:root { --brand: #2468ac; }</style><main>Design</main></html>'
  await writeTree(fixture, {
    'index.html': html,
    'assets/design.css': ':root { --space-card: 16px; } .night { --brand: #fff; }',
    'assets/logo.svg': '<svg/>',
  })
  const source = join(downloads, 'export.zip')
  await exec('/usr/bin/zip', ['-qr', source, '.'], { cwd: fixture })
  const results = await Promise.all([call('artifact_import', { source }), call('artifact_import', { source })])
  const [first, second] = results
  assert.deepEqual(results.map(({ reused }) => reused).sort(), [false, true])
  assert.equal(first.bundleId, second.bundleId)
  assert.deepEqual(await readdir(cache), [first.bundleId])
  assert.deepEqual(first.entryHtml, ['index.html'])
  assert.equal(first.format, 'zip')
  assert.equal(first.trust, 'untrusted-local-export')
  assert.equal(first.fileCount, 3)
  assert.equal(await readFile(join(first.directory, 'index.html'), 'utf8'), html)
  assert.equal(await readFile(join(first.directory, 'assets/logo.svg'), 'utf8'), '<svg/>')
  const tokens = await call('bundle_tokens', { bundleId: first.bundleId })
  assert.equal(tokens.tokenCount, 3)
  assert.equal(tokens.variants[0].name, '--brand')
})

test('blocks URLs, out-of-root paths, excessive size, corrupted exports and unknown arguments', async (t) => {
  const { root, downloads, call } = await setup(t)
  await assert.rejects(call('artifact_import', { source: 'https://claude.ai/code/artifact/private' }), /absolute local file/)
  await assert.rejects(call('artifact_import', { source: 'https://api.anthropic.com/v1/design/h/not-real' }), /absolute local file/)
  const outside = join(root, 'outside.html')
  const link = join(downloads, 'link.html')
  await writeFile(outside, '<html></html>')
  await symlink(outside, link)
  await assert.rejects(call('artifact_import', { source: link }), /outside/)
  const broken = join(downloads, 'broken.zip')
  await writeFile(broken, '<html></html>')
  await assert.rejects(call('artifact_import', { source: broken }), /not a non-empty ZIP/)
  const html = join(downloads, 'broken.html')
  await writeFile(html, 'not an export')
  await assert.rejects(call('artifact_import', { source: html }), /recognizable HTML/)
  await truncate(html, MAX_SOURCE_BYTES + 1)
  await assert.rejects(call('artifact_import', { source: html }), /150 MiB/)
  await assert.rejects(call('artifact_import', { source: html, refresh: true }), /Invalid arguments/)
  await assert.rejects(call('bundle_tokens', { bundleId: '../outside' }), /returned by artifact_import/)
})

test('rejects archive symlinks without publishing a bundle and cleans up staging', async (t) => {
  const { root, downloads, cache, call } = await setup(t)
  const fixture = join(root, 'fixture')
  await writeTree(fixture, { 'index.html': '<html></html>' })
  await symlink('index.html', join(fixture, 'link.html'))
  const source = join(downloads, 'linked.zip')
  await exec('/usr/bin/zip', ['-qry', source, '.'], { cwd: fixture })
  await assert.rejects(call('artifact_import', { source }), /link or special file/)
  assert.deepEqual(await readdir(cache), [])
})

test('rejects a symlink cache root and a cancelled import', async (t) => {
  const { root, downloads, cache, call } = await setup(t)
  const source = join(downloads, 'page.html')
  await writeFile(source, '<html></html>')
  await assert.rejects(call('artifact_import', { source }, AbortSignal.abort()), { name: 'AbortError' })
  await symlink(downloads, cache)
  await assert.rejects(call('artifact_import', { source }), /real directories/)
  assert.deepEqual(await readdir(downloads), ['page.html'])
})

test('workflow is a manual draft; never accepts a legacy, lookalike, or query-bearing revision URL', async (t) => {
  const { call } = await setup(t)
  const create = await call('artifact_workflow', { action: 'create', brief: '설정 화면' })
  assert.equal(create.status, 'user_action_required')
  assert.equal(create.entry, '/design')
  assert.match(create.prompt, /설정 화면/)
  const url = 'https://claude.ai/code/artifact/12345678-1234-1234-1234-123456789abc'
  const revise = await call('artifact_workflow', { action: 'revise', brief: '제목 수정', artifactUrl: `${url}#section` })
  assert.equal(revise.artifactUrl, url)
  assert.match(revise.prompt, /stop rather than creating/)
  for (const artifactUrl of [`${url}?key=private`, url.replace('claude.ai', 'claude.ai.invalid'), 'https://claude.ai/design/p/old']) {
    await assert.rejects(call('artifact_workflow', { action: 'revise', brief: 'edit', artifactUrl }), /copied from \/artifacts/)
  }
  assert.equal((await call('artifact_workflow', { action: 'browse' })).entry, '/artifacts')
  assert.equal((await call('artifact_workflow', { action: 'sync_design_system' })).entry, '/design-sync')
  assert.equal((await call('status', {})).providerConnection, 'not used')
})

test('real stdio process negotiates MCP, imports standalone HTML, and extracts its tokens', { timeout: 10_000 }, async (t) => {
  const { downloads, cache } = await setup(t)
  const source = join(downloads, 'standalone.html')
  await writeFile(source, '\uFEFF<!-- export --><!doctype html><html><style>:root{--accent:#abc;}</style></html>')
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, CLAUDE_ARTIFACTS_IMPORT_ROOTS: downloads, CLAUDE_ARTIFACTS_BUNDLES_DIR: cache },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const closed = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolve(code))
  })
  t.after(async () => {
    child.stdin.end()
    assert.equal(await closed, 0)
  })
  const messages = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  let id = 0
  async function request(method, params = {}) {
    send({ id: ++id, method, params })
    const { value, done } = await messages.next()
    assert.equal(done, false)
    const message = JSON.parse(value)
    assert.equal(message.id, id)
    assert.ok(message.result, JSON.stringify(message))
    assert.notEqual(message.result.isError, true)
    return message.result
  }
  const init = await request('initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'node-test', version: '1' },
  })
  assert.equal(init.protocolVersion, '2025-11-25')
  assert.equal(init.serverInfo.name, 'claude-artifacts')
  send({ method: 'notifications/initialized' })
  const { tools } = await request('tools/list')
  assert.deepEqual(tools.map((tool) => tool.name), ['status', 'artifact_import', 'bundle_tokens', 'artifact_workflow'])
  const result = response(await request('tools/call', { name: 'artifact_import', arguments: { source } }))
  assert.equal(result.format, 'html')
  assert.deepEqual(result.entryHtml, ['index.html'])
  assert.deepEqual(await readFile(join(result.directory, 'index.html')), await readFile(source))
  const tokens = response(await request('tools/call', { name: 'bundle_tokens', arguments: { bundleId: result.bundleId } }))
  assert.equal(tokens.byCategory.color[0].value, '#abc')
})
