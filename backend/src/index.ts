import { ENV } from '@opencode-manager/shared/config/env'
import { createBackendApp, startPreviewGateway } from './backend-app'
import { loadClaudeProxyClient } from './services/claude-proxy-config'
import { loadClaudeInference } from './services/claude-inference-config'
import { enforceSupportedBunRuntime } from './utils/bun-runtime'
import { logger } from './utils/logger'

const { PORT, HOST } = ENV.SERVER
enforceSupportedBunRuntime()

const claudeProxyClient = await loadClaudeProxyClient(process.env)
const claudeInference = await loadClaudeInference(process.env)
const backend = createBackendApp({ claudeProxyClient, claudeInference })
export const opencodeServerRegistry = backend.opencodeServerRegistry
await backend.initialize()

let isShuttingDown = false

const shutdown = async (signal: string): Promise<void> => {
  if (isShuttingDown) return
  isShuttingDown = true

  logger.info(`${signal} received, shutting down gracefully...`)
  await backend.shutdown()
  process.exit(0)
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

await backend.start({ port: PORT, hostname: HOST })

if (ENV.PREVIEW.PORT > 0) {
  await startPreviewGateway({ preview: backend.preview, port: ENV.PREVIEW.PORT, hostname: HOST })
}

logger.info(`🚀 OpenCode WebUI API running on http://${HOST}:${PORT}`)
