import assert from 'node:assert/strict'
import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDesignRunner } from '../src/runner.mjs'
import { createTools } from '../src/tools.mjs'
import { tempDir, writeTree } from './helpers.mjs'

const artifactUrl = 'https://claude.ai/artifact/abcdefghijk'
const id = '0123abcd'
const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' })

async function fixture(t, { state = 'done', published = true, receipt = true, trust = true, launchTimeout = false } = {}) {
  const home = await realpath(await tempDir(t))
  const root = join(home, '.cache', 'claude-artifacts-mcp', 'runner')
  await mkdir(root, { mode: 0o700, recursive: true })
  const calls = []
  const makeRunner = () => createDesignRunner({ home, run: async (command, args, opts) => {
    calls.push(args)
    assert.equal(command, join(home, '.local', 'bin', 'claude'))
    assert.equal(opts.env.HOME, home)
    assert.equal(opts.env.ANTHROPIC_API_KEY, undefined)
    assert.ok(opts.cwd.startsWith(`${root}/design-`))
    if (args[0] === '--bg') {
      if (!trust) return { code: 1, stdout: '', stderr: 'Workspace not trusted' }
      assert.ok(!args.includes('--bare'))
      assert.ok(!args.includes('Bash'))
      assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk')
      if (receipt) await writeFile(join(opts.cwd, 'result.json'), JSON.stringify({ artifactUrl }))
      await writeTree(opts.cwd, { 'design/project/canvas.json': '{}', 'design/project/Main.dc.html': '<html></html>' })
      if (launchTimeout) return { ...ok(), code: null, timedOut: true }
      return ok(`backgrounded · ${id} · demo`)
    }
    if (args[0] === 'agents') return ok(JSON.stringify([
      { id: 'aaaa1234', cwd: '/another/session', state: 'working', pid: 123 },
      { id, cwd: opts.cwd, state, kind: 'background', name: `OC2 ${opts.cwd.split('/').at(-1)}` },
    ]))
    if (args[0] === 'logs') return ok(`${published ? 'Updated' : 'Created'} ⧉ ${artifactUrl}`)
    throw new Error('Unexpected command')
  } })
  return { home, root, runner: makeRunner(), makeRunner, calls }
}

test('publishes only with a matching provider update and returns the generated local files', async (t) => {
  const { runner, calls, makeRunner } = await fixture(t)
  const started = await runner.generate('Test design')
  assert.equal(started.status, 'started')
  assert.deepEqual(calls.map(([command]) => command), ['--bg'])
  const result = await makeRunner().status(started.jobId)
  assert.equal(result.status, 'published')
  assert.equal(result.artifactUrl, artifactUrl)
  assert.equal(result.fileCount, 2)
  assert.deepEqual(calls.map(([command]) => command), ['--bg', 'agents', 'logs'])
})

test('draft URLs, missing receipts and permission prompts never report publication and never stop jobs', async (t) => {
  for (const [scenario, status] of [
    [{ published: false }, 'publication_unverified'],
    [{ receipt: false }, 'publication_unverified'],
    [{ state: 'blocked' }, 'blocked'],
  ]) {
    const { runner, calls } = await fixture(t, scenario)
    const { jobId } = await runner.generate('Test design')
    const result = await runner.status(jobId)
    assert.equal(result.status, status)
    assert.equal(result.artifactUrl, undefined)
    assert.ok(!calls.some(([command]) => command === 'stop'))
  }
})

test('launch timeout leaves a reference for reconciliation and repeated lookup does not stop or restart active work', async (t) => {
  const { runner, calls } = await fixture(t, { state: 'working', launchTimeout: true })
  const started = await runner.generate('Test design')
  assert.equal(started.status, 'launch_unconfirmed')
  assert.equal((await runner.status(started.jobId)).status, 'working')
  assert.equal((await runner.status(started.jobId)).status, 'working')
  await assert.rejects(runner.status('../other'), /Use the jobId/)
  assert.deepEqual(calls.map(([command]) => command), ['--bg', 'agents', 'agents'])
})

test('untrusted runner does not retry, and symlink runner fails before starting Claude', async (t) => {
  const { runner, calls } = await fixture(t, { trust: false })
  await assert.rejects(runner.generate('Test design'), /one-time trust/)
  assert.deepEqual(calls.map(([command]) => command), ['--bg'])
  const home = await realpath(await tempDir(t))
  const parent = join(home, '.cache', 'claude-artifacts-mcp')
  await mkdir(parent, { recursive: true })
  await symlink(home, join(parent, 'runner'))
  const unsafe = createDesignRunner({ home, run: () => assert.fail('must not launch') })
  await assert.rejects(unsafe.generate('Test design'), /real private directory/)
})

test('generation is opt-in and never launches for invalid input', async () => {
  const config = { importRoots: ['/downloads'], bundlesRoot: '/bundles' }
  assert.ok(!createTools(config, null).some((tool) => tool.name === 'artifact_generate'))
  const tool = createTools(config, { generate: () => assert.fail('must not launch') })
    .find((entry) => entry.name === 'artifact_generate')
  await assert.rejects(tool.handler({ brief: ' ' }, {}), /non-empty/)
})
