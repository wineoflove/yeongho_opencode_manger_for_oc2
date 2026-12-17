import { promises as fs } from 'node:fs'
import path from 'node:path'
import { ARTIFACT_LIMITS } from '@opencode-manager/shared/schemas'
import { getWorkspacePath } from '@opencode-manager/shared/config/env'
import type { OpenCodeClient } from './opencode/client'
import { ServiceError } from '../utils/service-error'
import { isPathWithinRoot } from '../utils/fs-safe'

const ARTIFACT_EXTENSIONS = new Set(['.html', '.htm'])

export class SessionArtifactError extends ServiceError {
  constructor(message: string, status: 400 | 404 | 413) {
    super(message, status)
    this.name = 'SessionArtifactError'
  }
}

/**
 * Validates that a resolved path is a regular `.html`/`.htm` file within the artifact size limit.
 * This is the single owner of the HTML artifact file rules; callers that already know the path is
 * contained pass the lexical display path for error messages.
 */
export async function assertHtmlArtifactFile(filePath: string, displayPath: string): Promise<void> {
  const stats = await fs.stat(filePath).catch(() => {
    throw new SessionArtifactError(`Artifact file not found: ${displayPath}`, 404)
  })
  if (!stats.isFile()) {
    throw new SessionArtifactError(`Artifact file not found: ${displayPath}`, 404)
  }

  if (!ARTIFACT_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
    throw new SessionArtifactError('Artifact must be an .html file', 400)
  }

  if (stats.size > ARTIFACT_LIMITS.FILE_MAX_BYTES) {
    throw new SessionArtifactError('Artifact file exceeds 5 MB', 413)
  }
}

export function getSharedArtifactRoot(): string {
  return path.join(getWorkspacePath(), '.opencode')
}

async function realpathOrUndefined(target: string): Promise<string | undefined> {
  try {
    return await fs.realpath(target)
  } catch {
    return undefined
  }
}

/**
 * Resolves an `ocm` `show_artifact` path to the absolute path of a self-contained HTML file inside the session
 * directory or the shared workspace `.opencode` directory, rejecting paths that escape both (including through
 * symlinks), non-HTML files and oversized files. Relative paths resolve against the session directory.
 * Symlinks are resolved for validation only; the returned path stays lexical so callers can map it by the
 * session directory or repo prefix they were given.
 */
export async function resolveSessionArtifactFile(
  openCodeClient: OpenCodeClient,
  sessionId: string,
  artifactPath: string,
): Promise<string> {
  const session = await openCodeClient.api.session.get({ sessionID: sessionId })
  const sessionDirectory = session.location.directory
  const sharedRoot = getSharedArtifactRoot()
  const outsideError = () =>
    new SessionArtifactError(
      `Artifact path must be inside the session directory ${sessionDirectory} or the shared directory ${sharedRoot}`,
      400,
    )

  const resolved = path.isAbsolute(artifactPath) ? path.resolve(artifactPath) : path.resolve(sessionDirectory, artifactPath)

  let realFile: string
  try {
    realFile = await fs.realpath(resolved)
  } catch {
    throw new SessionArtifactError(`Artifact file not found: ${artifactPath}`, 404)
  }

  const allowedRoots = (await Promise.all([realpathOrUndefined(sessionDirectory), realpathOrUndefined(sharedRoot)]))
    .filter((root): root is string => root !== undefined)
  if (!allowedRoots.some((root) => isPathWithinRoot(root, realFile))) {
    throw outsideError()
  }

  await assertHtmlArtifactFile(realFile, artifactPath)

  return resolved
}
