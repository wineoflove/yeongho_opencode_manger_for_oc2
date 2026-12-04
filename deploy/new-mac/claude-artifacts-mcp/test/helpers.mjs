import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export async function tempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), 'claude-artifacts-mcp-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

export async function writeTree(root, files) {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
}
