import { afterEach, describe, expect, it, vi } from 'vitest'
import { SystemStatusResponseSchema } from '@opencode-manager/shared/schemas'
import { SystemStatusService } from '../../src/services/system-status'
import { logger } from '../../src/utils/logger'

const os = {
  cpus: () => Array.from({ length: 18 }, () => ({})),
  loadavg: () => [12.59, 13.9, 10.58],
  totalmem: () => 32 * 1024 ** 3,
}
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const secret = '--token=SECRET123 /Users/someone/x'
const ps = [
  ...Array.from({ length: 5 }, () => `100 ${chrome}`),
  ...Array.from({ length: 13 }, () => `200 ${chrome} --headless`),
].join('\n')
const outputs: Record<string, string> = {
  'kern.memorystatus_level': '63',
  'kern.memorystatus_vm_pressure_level': '1',
  'vm.swapusage': 'total = 16384.00M  used = 10342.25M  free = 6041.75M',
}
const topSamples = (idle = 62.2) => `CPU usage: 98.0% user, 1.0% sys, 1.0% idle
CPU usage: 0.0% user, ${100 - idle}% sys, ${idle}% idle`
const runner = (processes = ps, top = topSamples()) =>
  vi.fn(async (args: string[]) => {
    if (args[0] === 'ps') return processes
    if (args[0] === '/usr/bin/top') return top
    return outputs[args[2] ?? ''] ?? ''
  })
const readFile = vi.fn(async (path: string) =>
  path === '/proc/meminfo'
    ? 'MemTotal: 1000 kB\nMemAvailable: 300 kB\nSwapTotal: 200 kB\nSwapFree: 50 kB\n'
    : 'some avg10=12.00 avg60=1.00 avg300=0.00 total=10\nfull avg10=80.0',
)
const statfs = vi.fn(async () => ({ bsize: 4096, blocks: 1000, bfree: 400, bavail: 400 }))
const wait = vi.fn(async (_milliseconds: number) => {})

afterEach(() => vi.restoreAllMocks())

describe('SystemStatusService', () => {
  it('collects schema-valid darwin aggregates without retaining process details', async () => {
    const run = runner()
    const service = new SystemStatusService({ platform: 'darwin', run, os, statfs, readFile, now: () => 100 })
    const status = SystemStatusResponseSchema.parse(await service.getStatus())
    expect(status).toMatchObject({
      collectedAt: 100,
      platform: 'darwin',
      intervalSeconds: 30,
      overall: 'normal',
      errors: [],
      cpu: { cores: 18, ratio: 0.699, usedPercent: 38, level: 'normal' },
      memory: { freePercent: 63, usedPercent: 37, level: 'normal', swapUsedBytes: 10342.25 * 1024 ** 2 },
      disk: {
        level: 'normal',
        totalBytes: 1000 * 4096,
        usedBytes: 600 * 4096,
        freeBytes: 400 * 4096,
        usedPercent: 60,
      },
      browsers: {
        processes: 18,
        rssBytes: 3100 * 1024,
        categories: {
          chrome: { processes: 5 },
          headless: { processes: 13 },
          playwright: { processes: 0 },
          agentBrowser: { processes: 0 },
        },
      },
    })
    expect(run).toHaveBeenCalledWith(['sysctl', '-n', 'kern.memorystatus_level'], { timeout: 2000 })
    expect(run).toHaveBeenCalledWith(['ps', '-axo', 'rss=,command='], { timeout: 3000 })
  })

  it('collects linux available memory, swap and first-line PSI', async () => {
    const run = runner('')
    const samples = [
      'cpu 100 10 20 500 5 2 3 1 30 2\ncpu0 1 2 3 4 5 6 7 8',
      'cpu 135 10 25 555 10 2 3 1 50 2\ncpu0 1 2 3 4 5 6 7 8',
    ]
    const read = vi.fn(async (path: string) => path === '/proc/stat' ? (samples.shift() ?? '') : readFile(path))
    const status = await new SystemStatusService({ platform: 'linux', run, os, statfs, readFile: read, wait }).getStatus()
    expect(status.cpu).toMatchObject({ usedPercent: 40, level: 'normal' })
    expect(read.mock.calls.filter(([path]) => path === '/proc/stat')).toHaveLength(2)
    expect(wait).toHaveBeenCalledWith(1000)
    expect(status.memory).toEqual({
      level: 'warning',
      totalBytes: 1024000,
      freePercent: 30,
      usedPercent: 70,
      pressure: 'warning',
      swapTotalBytes: 204800,
      swapUsedBytes: 153600,
    })
    expect(status.overall).toBe('warning')
    expect(run).toHaveBeenCalledWith(['ps', '-eo', 'rss=,args='], { timeout: 3000 })
  })

  it('shares the in-flight promise and caches for strictly less than five seconds', async () => {
    let time = 100
    const run = runner('')
    const service = new SystemStatusService({ platform: 'linux', run, os, statfs, readFile, now: () => time })
    const first = service.getStatus()
    expect(service.getStatus()).toBe(first)
    const result = await first
    time = 5099
    expect(await service.getStatus()).toBe(result)
    expect(run).toHaveBeenCalledTimes(1)
    time = 5100
    expect(await service.getStatus()).not.toBe(result)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('returns only reason codes when sysctl and ps throw secret-bearing errors', async () => {
    const spies = (['info', 'warn', 'error', 'debug'] as const).map((method) => vi.spyOn(logger, method))
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) => vi.spyOn(console, method))
    const run = vi.fn(async (args: string[]) => {
      if (args[0] === 'ps' || args[2] === 'kern.memorystatus_level') throw new Error(secret)
      return outputs[args[2] ?? ''] ?? ''
    })
    const status = await new SystemStatusService({ platform: 'darwin', run, os, statfs, readFile }).getStatus()
    expect(status.memory.freePercent).toBeNull()
    expect(status.memory.usedPercent).toBeNull()
    expect(status.errors).toEqual(expect.arrayContaining(['SYSCTL_FAILED: kern.memorystatus_level', 'PS_FAILED']))
    expect(status.browsers).toMatchObject({ processes: 0, rssBytes: 0, level: 'unknown' })
    expect(
      JSON.stringify([status, ...spies.map((spy) => spy.mock.calls), ...consoleSpies.map((spy) => spy.mock.calls)]),
    ).not.toMatch(/SECRET123|\/Users\//)
  })

  it('classifies only browser executables in exclusive priority order and discards command lines', async () => {
    const processes = [
      `10 ${chrome} --headless --user-data-dir=/tmp/omowright-profile ${secret}`,
      '20 /cache/ms-playwright/chromium/chrome --headless',
      '30 /cache/chrome-headless-shell --type=renderer',
      `40 ${chrome} --headless=new`,
      `50 ${chrome} ${secret}`,
      '60 /opt/homebrew/bin/node /x/mcp.js --browser chromium',
      '70 /usr/bin/soffice --headless',
      `80 ${chrome} --user-data-dir=/tmp/agent-browser --headless`,
    ].join('\n')
    const status = await new SystemStatusService({
      platform: 'darwin',
      run: runner(processes),
      os,
      statfs,
      readFile,
    }).getStatus()
    expect(status.browsers.categories).toEqual({
      agentBrowser: { processes: 2, rssBytes: 90 * 1024 },
      playwright: { processes: 1, rssBytes: 20 * 1024 },
      headless: { processes: 2, rssBytes: 70 * 1024 },
      chrome: { processes: 1, rssBytes: 50 * 1024 },
    })
    expect(status.browsers.processes).toBe(6)
    expect(JSON.stringify(status)).not.toMatch(/SECRET123|\/Users\/|Google Chrome|--headless/)
  })

  it.each([
    [79, 'normal'],
    [80, 'warning'],
    [95, 'critical'],
    [100, 'critical'],
    [0, 'normal'],
  ] as const)('applies CPU usage boundary %s independently of load', async (usedPercent, level) => {
    const status = await new SystemStatusService({
      platform: 'darwin',
      run: runner('', topSamples(100 - usedPercent)),
      os: { ...os, loadavg: () => [22, 0, 0] },
      statfs,
      readFile,
    }).getStatus()
    expect(status.cpu).toMatchObject({ level, usedPercent, ratio: 1.222 })
    expect(status.overall).toBe(level)
  })

  it.each([
    ['darwin', async (): Promise<string> => '', 'CPU usage: 0% user, 0% sys, 100% idle'],
    ['linux', async (): Promise<string> => 'cpu 100 0 0 500 0 0 0 0', ''],
    ['linux', async (): Promise<string> => { throw new Error(secret) }, ''],
  ] as const)('reports missing %s CPU samples without falling back to load', async (platform, read, top) => {
    const status = await new SystemStatusService({
      platform, run: runner('', top), os, statfs, readFile: read, wait,
    }).getStatus()
    expect(status.cpu).toMatchObject({ usedPercent: null, level: 'unknown', ratio: 0.699 })
    expect(status.errors).toContain('CPU_SAMPLE_FAILED')
    expect(JSON.stringify(status)).not.toContain(secret)
  })

  it.each([
    [2, 'warning'],
    [4, 'critical'],
  ] as const)('applies browser RSS boundary %s GiB', async (gib, level) => {
    const status = await new SystemStatusService({
      platform: 'darwin',
      run: runner(`${gib * 1024 ** 2} ${chrome}`),
      os,
      statfs,
      readFile,
    }).getStatus()
    expect(status.browsers.level).toBe(level)
    expect(status.overall).toBe(level)
  })

  it('warns at eighty browser processes', async () => {
    const status = await new SystemStatusService({
      platform: 'darwin',
      run: runner(Array.from({ length: 80 }, () => `1 ${chrome}`).join('\n')),
      os,
      statfs,
      readFile,
    }).getStatus()
    expect(status.browsers.level).toBe('warning')
  })

  it.each([
    [25, 'normal'],
    [10, 'warning'],
    [9, 'critical'],
  ] as const)('falls back to available percent %s when PSI is missing', async (available, level) => {
    const read = async (path: string) => {
      if (path.includes('pressure')) throw new Error(secret)
      return `MemTotal: 100 kB\nMemAvailable: ${available} kB\nSwapTotal: 0 kB\nSwapFree: 0 kB`
    }
    const status = await new SystemStatusService({ platform: 'linux', run: runner(''), os, statfs, readFile: read }).getStatus()
    expect(status.memory.level).toBe(level)
    expect(status.memory.pressure).toBeNull()
    expect(status.errors).toEqual(expect.arrayContaining(['CPU_SAMPLE_FAILED', 'PROC_READ_FAILED: pressure']))
  })

  it('returns unknown memory when both proc reads fail', async () => {
    const status = await new SystemStatusService({
      platform: 'linux',
      run: runner(''),
      os,
      statfs,
      readFile: async () => {
        throw new Error(secret)
      },
    }).getStatus()
    expect(status.memory).toMatchObject({ level: 'unknown', totalBytes: null, freePercent: null, swapUsedBytes: null })
    expect(status.errors).toEqual(expect.arrayContaining(['PROC_READ_FAILED: meminfo', 'PROC_READ_FAILED: pressure']))
  })

  it('does not collect commands or files on unsupported platforms', async () => {
    const run = runner()
    const read = vi.fn(readFile)
    const stat = vi.fn(statfs)
    const status = await new SystemStatusService({
      platform: 'win32',
      run,
      os,
      statfs: stat,
      readFile: read,
    }).getStatus()
    expect(status).toMatchObject({
      platform: 'other',
      overall: 'unknown',
      cpu: { load1: null, ratio: null },
      memory: { level: 'unknown' },
      disk: { level: 'unknown', totalBytes: null, usedPercent: null },
      browsers: { level: 'unknown' },
      errors: ['UNSUPPORTED_PLATFORM'],
    })
    expect(run).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(stat).not.toHaveBeenCalled()
  })

  it.each([
    [0, 'normal'],
    [10, 'warning'],
    [40, 'critical'],
  ] as const)('applies linux PSI boundary %s', async (psi, level) => {
    const status = await new SystemStatusService({
      platform: 'linux',
      run: runner(''),
      os,
      statfs,
      readFile: async (path) => (path.includes('pressure') ? `some avg10=${psi} avg60=0` : readFile(path)),
    }).getStatus()
    expect(status.memory.pressure).toBe(level)
  })

  it.each([
    ['K', 1024],
    ['M', 1024 ** 2],
    ['G', 1024 ** 3],
    ['T', 1024 ** 4],
  ] as const)('parses swap unit %s', async (unit, bytes) => {
    const run = async (args: string[]) =>
      args[2] === 'vm.swapusage' ? `total = 2${unit} used = 1${unit}` : runner('')(args)
    const status = await new SystemStatusService({ platform: 'darwin', run, os, statfs, readFile }).getStatus()
    expect(status.memory.swapTotalBytes).toBe(2 * bytes)
    expect(status.memory.swapUsedBytes).toBe(bytes)
  })

  it('keeps unknown CPU out of overall and handles invalid sysctl output without leaking it', async () => {
    const status = await new SystemStatusService({
      platform: 'darwin',
      run: async (args) => (args[0] === 'ps' ? '' : secret),
      os: { ...os, cpus: () => [] },
      statfs,
      readFile,
    }).getStatus()
    expect(status.cpu).toMatchObject({ cores: null, ratio: null, level: 'unknown' })
    expect(status.memory).toMatchObject({ level: 'unknown', freePercent: null, pressure: null, swapUsedBytes: null })
    expect(status.overall).toBe('normal')
    expect(status.errors).toHaveLength(4)
    expect(JSON.stringify(status)).not.toMatch(/SECRET123|\/Users\//)
  })

  it('measures the root volume and excludes reserved blocks from free space', async () => {
    const stat = vi.fn(async () => ({ bsize: 1024, blocks: 1000, bfree: 300, bavail: 200 }))
    const status = await new SystemStatusService({ platform: 'linux', run: runner(''), os, statfs: stat, readFile }).getStatus()
    expect(stat).toHaveBeenCalledWith('/')
    expect(status.disk).toEqual({
      level: 'normal',
      totalBytes: 1000 * 1024,
      usedBytes: 700 * 1024,
      freeBytes: 200 * 1024,
      usedPercent: 78,
    })
  })

  it.each([
    [84, 'normal'],
    [85, 'warning'],
    [95, 'critical'],
  ] as const)('applies disk used boundary %s%%', async (used, level) => {
    const status = await new SystemStatusService({
      platform: 'darwin',
      run: runner(''),
      os,
      statfs: async () => ({ bsize: 4096, blocks: 100, bfree: 100 - used, bavail: 100 - used }),
      readFile,
    }).getStatus()
    expect(status.disk.level).toBe(level)
    if (level !== 'normal') expect(status.overall).toBe(level)
  })

  it.each([
    ['throws', async () => Promise.reject(new Error(secret))],
    ['reports more free than total blocks', async () => ({ bsize: 4096, blocks: 10, bfree: 20, bavail: 20 })],
    ['reports a zero block size', async () => ({ bsize: 0, blocks: 10, bfree: 5, bavail: 5 })],
  ] as const)('returns unknown disk when statfs %s', async (_case, stat) => {
    const status = await new SystemStatusService({ platform: 'darwin', run: runner(''), os, statfs: stat, readFile }).getStatus()
    expect(status.disk).toEqual({ level: 'unknown', totalBytes: null, usedBytes: null, freeBytes: null, usedPercent: null })
    expect(status.errors).toContain('STATFS_FAILED')
    expect(JSON.stringify(status)).not.toMatch(/SECRET123|\/Users\//)
  })
})
