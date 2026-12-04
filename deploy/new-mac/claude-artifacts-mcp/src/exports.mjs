import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, extname, isAbsolute, join, relative, sep } from 'node:path'
import { extractArchive, walkFiles } from './archive.mjs'
import { ToolError } from './tool-error.mjs'

export const MAX_SOURCE_BYTES = 150 * 1024 * 1024
const HTML_START = /^(?:<!doctype\s+html\b|<(?:html|head|body|style|main|div|svg)\b)/i
const BUNDLE_ID = /^a-[a-f0-9]{64}$/

function looksLikeHtml(data) {
  let head = data.subarray(0, 8192).toString('utf8').trimStart()
  while (head.startsWith('<!--')) {
    const end = head.indexOf('-->', 4)
    if (end < 0) return false
    head = head.slice(end + 3).trimStart()
  }
  return HTML_START.test(head)
}

export function exportConfig(env = process.env) {
  return {
    importRoots: env.CLAUDE_ARTIFACTS_IMPORT_ROOTS?.split(delimiter).filter(Boolean) ?? [join(homedir(), 'Downloads')],
    bundlesRoot: env.CLAUDE_ARTIFACTS_BUNDLES_DIR ?? join(homedir(), '.cache', 'claude-artifacts-mcp', 'bundles'),
  }
}

function inside(root, path) {
  const subpath = relative(root, path)
  return !!subpath && subpath !== '..' && !subpath.startsWith(`..${sep}`) && !isAbsolute(subpath)
}

async function readLocalExport(source, importRoots, signal) {
  if (!isAbsolute(source) || source.includes('\0')) {
    throw new ToolError('Export the artifact as ZIP or HTML and pass its absolute local file path, not an Artifact or handoff URL.')
  }
  const path = await realpath(source).catch((error) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    throw new ToolError('The local export file was not found.')
  })
  const roots = await Promise.all(importRoots.map((root) => realpath(root).catch((error) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    return null
  })))
  if (!roots.some((root) => root && inside(root, path))) {
    throw new ToolError('The export is outside the allowed local import directories.')
  }
  const extension = extname(path).toLowerCase()
  if (!['.zip', '.html', '.htm'].includes(extension)) throw new ToolError('Only ZIP and HTML exports are supported.')
  signal?.throwIfAborted()
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await file.stat()
    if (!info.isFile()) throw new ToolError('The export must be a regular file.')
    const { size } = info
    if (size < 1 || size > MAX_SOURCE_BYTES) throw new ToolError('The export is empty or exceeds 150 MiB.')
    const bytes = Buffer.allocUnsafe(size + 1)
    let offset = 0
    while (offset < bytes.length) {
      signal?.throwIfAborted()
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    if (offset !== size) throw new ToolError('The export size changed while reading. Finish the download and try again.')
    const data = bytes.subarray(0, size)
    if (extension === '.zip') {
      if (data.subarray(0, 4).toString('hex') !== '504b0304') throw new ToolError('The file is not a non-empty ZIP export.')
      return { data, format: 'zip' }
    }
    if (!looksLikeHtml(data)) {
      throw new ToolError('The file does not start with recognizable HTML.')
    }
    return { data, format: 'html' }
  } finally {
    await file.close()
  }
}

async function checkDirectory(path, { optional = false, privateRoot = false } = {}) {
  const info = await lstat(path).catch((error) => {
    if (optional && error.code === 'ENOENT') return null
    if (error.code === 'ENOENT') throw new ToolError('Bundle not found. Import the local export first.')
    throw error
  })
  if (!info) return false
  if (!info.isDirectory() || (privateRoot && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid()))) {
    throw new ToolError('The bundle cache must use real directories and have a private root owned by this user.')
  }
  return true
}

export async function resolveContent(bundlesRoot, bundleId, { optional = false } = {}) {
  if (typeof bundleId !== 'string' || !BUNDLE_ID.test(bundleId)) {
    throw new ToolError('bundleId must be an ID returned by artifact_import.')
  }
  if (!(await checkDirectory(bundlesRoot, { optional, privateRoot: true }))) return null
  const directory = join(bundlesRoot, bundleId)
  if (!(await checkDirectory(directory, { optional }))) return null
  const content = join(directory, 'content')
  await checkDirectory(content)
  return content
}

async function describe(content, result) {
  const files = await walkFiles(content)
  return {
    ...result,
    directory: content,
    fileCount: files.length,
    entryHtml: files.map(({ path }) => path).filter((path) => /\.html?$/i.test(path))
      .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b)).slice(0, 20),
    files: files.slice(0, 200),
    filesTruncated: files.length > 200,
    trust: 'untrusted-local-export',
  }
}

export async function importArtifact(source, { importRoots, bundlesRoot, signal }) {
  const { data, format } = await readLocalExport(source, importRoots, signal)
  const sha256 = createHash('sha256').update(data).digest('hex')
  const bundleId = `a-${sha256}`
  const result = { bundleId, format, sha256, bytes: data.length }
  const prior = await resolveContent(bundlesRoot, bundleId, { optional: true })
  if (prior) return describe(prior, { ...result, reused: true })

  await mkdir(bundlesRoot, { recursive: true, mode: 0o700 })
  await checkDirectory(bundlesRoot, { privateRoot: true })
  const staging = await mkdtemp(join(bundlesRoot, '.import-'))
  try {
    const content = join(staging, 'content')
    await mkdir(content, { mode: 0o700 })
    signal?.throwIfAborted()
    if (format === 'zip') {
      const archive = join(staging, 'source.zip')
      await writeFile(archive, data, { mode: 0o600, signal })
      await extractArchive(archive, content, { signal })
      await rm(archive)
    } else {
      await writeFile(join(content, 'index.html'), data, { mode: 0o600, signal })
    }

    const destination = join(bundlesRoot, bundleId)
    signal?.throwIfAborted()
    try {
      await rename(staging, destination)
    } catch (error) {
      if (error.code !== 'EEXIST' && error.code !== 'ENOTEMPTY') throw error
      const concurrent = await resolveContent(bundlesRoot, bundleId)
      return await describe(concurrent, { ...result, reused: true })
    }
    return await describe(join(destination, 'content'), { ...result, reused: false })
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
