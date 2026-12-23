import * as path from 'path'
import { existsSync } from 'fs'
import { fileURLToPath } from 'url'
import { z } from 'zod'
import type { JsonValue } from '@opencode-manager/shared/utils'
import type { IPCServer, IPCHandler, IpcEnvironment } from './ipcServer'
import { CredentialProvider } from '../services/credential-provider'
import { normalizeHost } from '../utils/git-auth'
import { logger } from '../utils/logger'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export function resolveAskpassScriptsDir(moduleDir: string): string {
  const sourceLayout = path.join(moduleDir, '../../scripts')
  const bundleLayout = path.join(moduleDir, '../scripts')
  return existsSync(path.join(sourceLayout, 'askpass.sh')) || !existsSync(path.join(bundleLayout, 'askpass.sh'))
    ? sourceLayout
    : bundleLayout
}

interface Credentials {
  username: string
  password: string
}

const AskpassRequestSchema = z.object({
  askpassType: z.enum(['https', 'ssh']),
  argv: z.array(z.string()),
  cwd: z.string().optional(),
  repoId: z.number().optional(),
})

type AskpassRequest = z.infer<typeof AskpassRequestSchema>

export class AskpassHandler implements IPCHandler {
  private cache = new Map<string, Credentials>()
  private env: IpcEnvironment

  constructor(
    private ipcServer: IPCServer | undefined,
    private credentialProvider: CredentialProvider
  ) {
    const scriptsDir = resolveAskpassScriptsDir(__dirname)

    this.env = {
      GIT_ASKPASS: path.join(scriptsDir, this.ipcServer ? 'askpass.sh' : 'askpass-empty.sh'),
      VSCODE_GIT_ASKPASS_NODE: process.execPath,
      VSCODE_GIT_ASKPASS_EXTRA_ARGS: '',
      VSCODE_GIT_ASKPASS_MAIN: path.join(scriptsDir, 'askpass-main.ts'),
    }

    logger.info(`AskpassHandler initialized: execPath=${process.execPath}, GIT_ASKPASS=${this.env.GIT_ASKPASS}, VSCODE_GIT_ASKPASS_NODE=${this.env.VSCODE_GIT_ASKPASS_NODE}, VSCODE_GIT_ASKPASS_MAIN=${this.env.VSCODE_GIT_ASKPASS_MAIN}`)

    if (this.ipcServer) {
      this.ipcServer.registerHandler('askpass', this)
      logger.info('AskpassHandler registered with IPC server')
    } else {
      logger.warn('AskpassHandler: No IPC server provided, using empty askpass')
    }
  }

  async handle(payload: JsonValue): Promise<string> {
    const request = AskpassRequestSchema.parse(payload)
    logger.info(`Askpass request received: type=${request.askpassType}, argv=${JSON.stringify(request.argv)}`)
    if (request.askpassType === 'https') {
      return this.handleHttpsAskpass(request)
    }
    return this.handleSshAskpass()
  }

  private async handleHttpsAskpass(request: AskpassRequest): Promise<string> {
    const { argv } = request
    const prompt = argv[2] || ''
    const host = argv[4]?.replace(/^["']+|["':]+$/g, '') || ''

    let authority = ''
    try {
      const uri = new URL(host)
      authority = uri.hostname
    } catch {
      authority = host
    }

    const isPassword = /password/i.test(prompt)

    const cacheKey = `${authority}:${request.repoId ?? ''}:${request.cwd ?? ''}`
    const cached = this.cache.get(cacheKey)
    if (cached && isPassword) {
      this.cache.delete(cacheKey)
      return cached.password
    }

    const credentials = this.credentialProvider.getPatCredentialForHost(authority, {
      cwd: request.cwd,
      repoId: request.repoId,
    })
    if (credentials) {
      this.cache.set(cacheKey, credentials)
      setTimeout(() => this.cache.delete(cacheKey), 60_000)
      return isPassword ? credentials.password : credentials.username
    }

    return ''
  }

  private async handleSshAskpass(): Promise<string> {
    return ''
  }

  getEnv(): IpcEnvironment {
    const env: IpcEnvironment = {
      ...this.env,
      ...(this.ipcServer?.getEnv() || {}),
    }
    if (!this.ipcServer) return env

    const inheritedConfigCount = Number(process.env.GIT_CONFIG_COUNT ?? '0')
    if (!Number.isSafeInteger(inheritedConfigCount) || inheritedConfigCount < 0) return env

    const managedHosts = new Set<string>()
    for (const credential of this.credentialProvider.getGitCredentials()) {
      if ((credential.type && credential.type !== 'pat') || !credential.host || !credential.token) continue
      const host = normalizeHost(credential.host)
      if (host) managedHosts.add(host)
    }

    let index = inheritedConfigCount
    for (const host of managedHosts) {
      env[`GIT_CONFIG_KEY_${index}`] = `credential.${host}.helper`
      env[`GIT_CONFIG_VALUE_${index}`] = ''
      index++
    }
    if (index !== inheritedConfigCount) env.GIT_CONFIG_COUNT = String(index)

    return env
  }
}
