import { isAbsolute } from 'node:path'
import { exportConfig, importArtifact, resolveContent } from './exports.mjs'
import { collectTokens } from './tokens.mjs'
import { ToolError } from './tool-error.mjs'
import { createDesignRunner } from './runner.mjs'

const DOCS = 'https://code.claude.com/docs/en/artifacts'
const GALLERY = 'https://claude.ai/code/artifacts'
const json = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] })
const str = (description) => ({ type: 'string', description })
const readOnly = { readOnlyHint: true, openWorldHint: false }

function requiredString(args, key, limit) {
  const value = args[key]
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new ToolError(`${key} must be a non-empty string of at most ${limit} characters.`)
  }
  return value.trim()
}

function artifactUrl(value) {
  const url = URL.parse(value)
  if (!url || url.origin !== 'https://claude.ai' || url.username || url.password || url.search ||
      !/^\/code\/artifact\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/i.test(url.pathname)) {
    throw new ToolError('Use the Claude Code artifact URL copied from /artifacts (https://claude.ai/code/artifact/<id>), not a legacy Design URL or handoff link.')
  }
  return `${url.origin}${url.pathname}`
}

function workflow(args) {
  const { action } = args
  if (action === 'create' && args.artifactUrl === undefined) {
    const brief = requiredString(args, 'brief', 8000)
    return {
      entry: '/design',
      prompt: `Create an editable Claude Design artifact from the following brief. Keep it private and return its URL.\n\n${brief}`,
    }
  }
  if (action === 'revise') {
    const brief = requiredString(args, 'brief', 8000)
    const url = artifactUrl(requiredString(args, 'artifactUrl', 2048))
    return {
      entry: '/artifacts',
      artifactUrl: url,
      prompt: `Revise the existing Claude Design artifact at ${url} with the changes below. Keep the same artifact and sharing settings. If you cannot edit it, stop rather than creating a replacement.\n\n${brief}`,
    }
  }
  if (args.brief === undefined && args.artifactUrl === undefined) {
    if (action === 'browse') return { entry: '/artifacts', gallery: GALLERY }
    if (action === 'sync_design_system') return {
      entry: '/design-sync',
      note: 'Start Claude Code in the React design-system repository. Review the destination, replaced files, and scope before confirming the upload.',
    }
  }
  throw new ToolError('Use create with brief, revise with brief and artifactUrl, or browse/sync_design_system without extra arguments.')
}

function tool(name, description, properties, required, annotations, handler) {
  return {
    name, description, annotations,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    handler(args, ctx) {
      if (!args || typeof args !== 'object' || Array.isArray(args) ||
          Object.keys(args).some((key) => !Object.hasOwn(properties, key))) {
        throw new ToolError(`Invalid arguments for ${name}.`)
      }
      return handler(args, ctx)
    },
  }
}

export function createTools(config = exportConfig(), runner = process.env.CLAUDE_ARTIFACTS_ENABLE_GENERATION === '1' ? createDesignRunner() : null) {
  const { importRoots, bundlesRoot } = config
  if (![bundlesRoot, ...importRoots].every(isAbsolute)) throw new ToolError('Import and bundle directories must be absolute paths.')
  return [
    tool('status', 'Show local export configuration and supported Claude Artifacts workflows. Does not check a Claude account.',
      {}, [], readOnly, () => json({
        service: 'claude-artifacts',
        providerConnection: runner ? 'Claude Code subscription login (not checked)' : 'not used',
        cloudActions: runner ? 'background-design-generation-configured' : 'interactive-user-action-required',
        ...(runner && { generationMode: 'start-then-status' }),
        ...(runner && { runnerDirectory: runner.root }),
        exportFormats: ['zip', 'html'],
        importRoots, bundlesRoot, docs: DOCS,
      })),
    tool('artifact_import', 'Import a local Claude Artifact ZIP or HTML export. Returns the bundle ID, local entry HTML and file listing. URLs are not fetched.',
      { source: str('Absolute local path to the export.') }, ['source'],
      { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      async (args, { signal }) => json(await importArtifact(requiredString(args, 'source', 4096), { ...config, signal }))),
    tool('bundle_tokens', 'Extract CSS custom properties from an imported export without opening it in a browser or executing it.',
      { bundleId: str('Bundle ID returned by artifact_import.') }, ['bundleId'], readOnly, async (args) => {
        const bundleId = requiredString(args, 'bundleId', 66)
        const directory = await resolveContent(bundlesRoot, bundleId)
        return json({ bundleId, directory, ...(await collectTokens(directory)) })
      }),
    ...(runner ? [
      tool('artifact_generate', 'Start an editable Claude Design Artifact in the background using the existing Claude Code login. Only for an explicitly requested design. Sends the brief to Anthropic and returns a jobId, not a completed artifact. Use artifact_job_status with the same ID; never launch twice for the same request after an uncertain result.',
        { brief: str('The user-approved visual requirements. No secrets or private repository contents.') }, ['brief'],
        { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
        async (args, ctx) => json(await runner.generate(requiredString(args, 'brief', 8000), ctx))),
      tool('artifact_job_status', 'Check an existing Claude Design job once without stopping it. A published result includes a verified link and local files. Save the jobId to resume the check later; never restart a working or unconfirmed job.',
        { jobId: str('Exact jobId returned by artifact_generate.') }, ['jobId'],
        readOnly, async (args, ctx) => json(await runner.status(requiredString(args, 'jobId', 43), ctx))),
    ] : []),
    tool('artifact_workflow', 'Prepare a manual handoff to interactive Claude Code. Does not run Claude Code, send a prompt, or change any artifact.',
      {
        action: { type: 'string', enum: ['create', 'revise', 'browse', 'sync_design_system'] },
        brief: str('User-approved design brief or requested edits.'),
        artifactUrl: str('Existing Claude Code artifact URL (required for revise).'),
      }, ['action'], readOnly, (args) => json({
        status: 'user_action_required',
        target: 'interactive Claude Code',
        action: args.action,
        ...workflow(args),
        docs: DOCS,
      })),
  ]
}
