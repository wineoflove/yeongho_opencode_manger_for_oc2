import { Hono, type Context } from 'hono'
import { Readable } from 'node:stream'
import { z } from 'zod'
import * as fileService from '../services/files'
import * as archiveService from '../services/archive'
import { logger } from '../utils/logger'
import { getErrorMessage, getStatusCode } from '../utils/error-utils'
import { contentDisposition } from '../utils/content-disposition'
import { basename, isAbsolute, relative, sep } from 'node:path'
import { BYTES_PER_MIB } from '@opencode-manager/shared/config/defaults'
import { DEFAULT_FILE_DOWNLOAD_LIMIT_MIB, getReposPath, getWorkspacePath } from '@opencode-manager/shared/config/env'
import { createFileAccessPolicy, type RegisteredFileRoot } from '../services/file-access'
import { createPromptAttachmentRoutes } from './prompt-attachments'

function decodeFilePath(path: string): string {
  return decodeURIComponent(path)
}

function getFilePathFromRequest(c: Context, fallbackPath: string): string {
  return c.req.query('path') ?? decodeFilePath(fallbackPath)
}

function getSpecialRoutePathFromRequest(c: Context, routeName: string): string | undefined {
  const queryPath = c.req.query('path')
  if (queryPath !== undefined) {
    return queryPath
  }

  const match = c.req.path.match(new RegExp(`/api/files/(.+?)/${routeName}$`))
  return match?.[1] ? decodeFilePath(match[1]) : undefined
}

function buildWeakEtag(size: number, lastModified: Date): string {
  return `W/"${size}-${lastModified.getTime()}"`
}

function matchesIfNoneMatch(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) {
    return false
  }

  const values = ifNoneMatch.split(',').map((value) => value.trim())
  return values.includes('*') || values.includes(etag)
}

export type FileRoutesService = Pick<
  typeof fileService,
  | 'getFile'
  | 'getFileDownload'
  | 'getRawFileContent'
  | 'getRawFileMetadata'
  | 'getFileRange'
  | 'uploadFile'
  | 'createFileOrFolder'
  | 'deleteFileOrFolder'
  | 'renameOrMoveFile'
  | 'applyFilePatches'
>

export type FileArchiveRoutesService = Pick<
  typeof archiveService,
  | 'createDirectoryArchive'
  | 'getArchiveSize'
  | 'getArchiveStream'
  | 'deleteArchive'
  | 'getIgnoredPathsList'
>

export function createFileRoutes(
  filesOrRoots: FileRoutesService | (() => readonly RegisteredFileRoot[] | Promise<readonly RegisteredFileRoot[]>) = fileService,
  archives: FileArchiveRoutesService = archiveService,
  registeredRoots: () => readonly RegisteredFileRoot[] | Promise<readonly RegisteredFileRoot[]> = () => [],
  getFileDownloadLimitMiB: () => number = () => DEFAULT_FILE_DOWNLOAD_LIMIT_MIB,
) {
  const files = 'getFile' in filesOrRoots ? filesOrRoots : fileService
  const getRegisteredRoots = 'getFile' in filesOrRoots ? registeredRoots : filesOrRoots
  const app = new Hono()
  const access = async () =>
    createFileAccessPolicy({
      workspacePath: getWorkspacePath(),
      reposPath: getReposPath(),
      roots: await getRegisteredRoots(),
    })
  app.route('/attachments', createPromptAttachmentRoutes())

  app.get('*', async (c) => {
    const path = c.req.path

    if (path.endsWith('/download-zip')) {
      const userPath = getSpecialRoutePathFromRequest(c, 'download-zip')

      if (!userPath) {
        return c.json({ error: 'No path provided' }, 400)
      }

      try {
        const policy = await access()
        const directoryPath = await policy.resolveArchive(userPath)
        logger.info(`Starting ZIP archive creation for ${userPath}`)

        const includeGit = c.req.query('includeGit') === 'true'
        const includePathsParam = c.req.query('includePaths')
        const includePaths = includePathsParam ? includePathsParam.split(',').map((p: string) => p.trim()) : undefined

        const options: import('../services/archive').ArchiveOptions = {
          includeGit,
          includePaths,
          canReadPath: await policy.archiveFilter(userPath),
        }

        const archivePath = await archives.createDirectoryArchive(directoryPath, undefined, options)
        const archiveSize = await archives.getArchiveSize(archivePath)
        const archiveStream = archives.getArchiveStream(archivePath)
        const dirName = userPath.split('/').pop() || 'download'

        logger.info(`ZIP archive created: ${archivePath} (${archiveSize} bytes)`)

        archiveStream.on('end', () => {
          archives.deleteArchive(archivePath)
        })

        archiveStream.on('error', () => {
          archives.deleteArchive(archivePath)
        })

        return new Response(Readable.toWeb(archiveStream), {
          status: 200,
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': contentDisposition('attachment', `${dirName}.zip`),
            'Content-Length': archiveSize.toString(),
          },
        })
      } catch (error: unknown) {
        logger.error('Failed to create directory archive:', error)
        return c.json({ error: getErrorMessage(error) || 'Failed to create archive' }, getStatusCode(error))
      }
    }

    if (path.endsWith('/ignored-paths')) {
      const userPath = getSpecialRoutePathFromRequest(c, 'ignored-paths')

      if (!userPath || userPath === '/ignored-paths') {
        return c.json({ error: 'No path provided' }, 400)
      }

      try {
        const policy = await access()
        const ignoredPaths = await archives.getIgnoredPathsList(await policy.resolveArchive(userPath), {
          canReadPath: await policy.archiveFilter(userPath),
        })
        return c.json({ ignoredPaths })
      } catch (error: unknown) {
        logger.error('Failed to get ignored paths:', error)
        return c.json({ error: getErrorMessage(error) || 'Failed to get ignored paths' }, getStatusCode(error))
      }
    }

    try {
      const userPath = getFilePathFromRequest(c, path.replace(/^\/api\/files\//, '') || '')
      const policy = await access()
      const download = c.req.query('download') === 'true'
      const raw = c.req.query('raw') === 'true'
      const startLineParam = c.req.query('startLine')
      const endLineParam = c.req.query('endLine')
      const hasRange = startLineParam !== undefined && endLineParam !== undefined

      if (download && !raw && !hasRange) {
        const target = await policy.resolve(userPath, { canonical: true })
        const filename = basename(userPath.trim())
        const limitMiB = getFileDownloadLimitMiB()
        const result = await files.getFileDownload(target, filename, limitMiB * BYTES_PER_MIB, c.req.method === 'HEAD')

        if (result?.exceedsLimit) {
          c.header('Cache-Control', 'private, no-store')
          return c.json({ error: `File exceeds the download limit of ${limitMiB} MiB` }, 413)
        }
        if (result) {
          return new Response(result.body, {
            headers: {
              'Content-Type': result.mimeType,
              'Content-Disposition': contentDisposition('attachment', filename),
              'Content-Length': result.size.toString(),
              'Cache-Control': 'private, no-store',
              'X-Content-Type-Options': 'nosniff',
            },
          })
        }
      }

      const target = await policy.resolve(userPath)
      const servicePath = isAbsolute(userPath.trim()) ? target : userPath
      const canReadEntry = (entry: string) => policy.canRead(relative(policy.reposPath, entry))

      if (hasRange) {
        const startLine = parseInt(startLineParam, 10)
        const endLine = parseInt(endLineParam, 10)
        
        if (isNaN(startLine) || isNaN(endLine) || startLine < 0 || endLine <= startLine) {
          return c.json({ error: 'Invalid line range parameters' }, 400)
        }
        
        const result = await files.getFileRange(servicePath, startLine, endLine)
        return c.json(result)
      }
      
      if (raw) {
        const metadata = await files.getRawFileMetadata(servicePath)

        if (!metadata) {
          const result = await files.getFile(servicePath, canReadEntry)
          return c.json(result)
        }

        const etag = buildWeakEtag(metadata.size, metadata.lastModified)
        const lastModified = metadata.lastModified.toUTCString()

        if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
          return new Response(null, {
            status: 304,
            headers: {
              'ETag': etag,
              'Last-Modified': lastModified,
              'Cache-Control': 'no-cache',
              'Content-Security-Policy': 'sandbox allow-scripts',
              'X-Content-Type-Options': 'nosniff',
            },
          })
        }

        const content = await files.getRawFileContent(servicePath)
        return new Response(content, {
          headers: {
            'Content-Type': metadata.mimeType,
            'Content-Length': content.byteLength.toString(),
            'Content-Security-Policy': 'sandbox allow-scripts',
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
            'ETag': etag,
            'Last-Modified': lastModified,
          }
        })
      }

      return c.json(await files.getFile(servicePath, canReadEntry))
    } catch (error: unknown) {
      logger.error('Failed to get file:', error)
      return c.json({ error: getErrorMessage(error) || 'Failed to get file' }, getStatusCode(error))
    }
  })

  app.post('/*', async (c) => {
    try {
      const path = getFilePathFromRequest(c, c.req.path.replace(/^\/api\/files\//, '') || '')
      const body = await c.req.parseBody()
      
      const file = body.file
      if (!(file instanceof File)) {
        return c.json({ error: 'No file provided' }, 400)
      }
      const parsedRelativePath = z.string().safeParse(body.relativePath)
      const relativePath = parsedRelativePath.success ? parsedRelativePath.data : undefined
      const policy = await access()
      await policy.resolve(path)
      await policy.resolve(`${path}${sep}${relativePath || file.name}`, { scopePath: path })
      const result = await files.uploadFile(path, file, relativePath)
      return c.json(result)
    } catch (error: unknown) {
      logger.error('Failed to upload file:', error)
      return c.json({ error: getErrorMessage(error) }, getStatusCode(error))
    }
  })

  app.put('/*', async (c) => {
    try {
      const path = getFilePathFromRequest(c, c.req.path.replace(/^\/api\/files\//, '') || '')
      const body = await c.req.json()
      
      await (await access()).resolve(path)
      const result = await files.createFileOrFolder(path, body)
      return c.json(result)
    } catch (error: unknown) {
      logger.error('Failed to create file/folder:', error)
      return c.json({ error: getErrorMessage(error) }, getStatusCode(error))
    }
  })

  app.delete('/*', async (c) => {
    try {
      const path = getFilePathFromRequest(c, c.req.path.replace(/^\/api\/files\//, '') || '')
      
      await (await access()).resolve(path, { entryOnly: true })
      await files.deleteFileOrFolder(path)
      return c.json({ success: true })
    } catch (error: unknown) {
      logger.error('Failed to delete file/folder:', error)
      return c.json({ error: getErrorMessage(error) }, getStatusCode(error))
    }
  })

  app.patch('/*', async (c) => {
    try {
      const path = getFilePathFromRequest(c, c.req.path.replace(/^\/api\/files\//, '') || '')
      const body = await c.req.json()
      const policy = await access()

      if (body.patches && Array.isArray(body.patches)) {
        await policy.resolve(path)
        const result = await files.applyFilePatches(path, body.patches)
        return c.json(result)
      }

      await policy.resolve(path, { entryOnly: true })
      await policy.resolve(body.newPath, { entryOnly: true })
      const result = await files.renameOrMoveFile(path, body, () => policy.canRead(body.newPath))
      return c.json(result)
    } catch (error: unknown) {
      logger.error('Failed to patch file:', error)
      return c.json({ error: getErrorMessage(error) }, getStatusCode(error))
    }
  })

  return app
}
