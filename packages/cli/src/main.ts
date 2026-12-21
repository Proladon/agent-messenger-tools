import readline from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import {
  executeTool,
  toJsonSchema,
  type AnyTool,
  type ConfirmHook,
} from '@agent-messenger-tools/core'
import {
  fieldHelp,
  fieldsOf,
  parseArgsOptions,
  toKebab,
  toParams,
} from './args.js'
import { configPath, loadConfig } from './config.js'
import { platforms, type Platform } from './platforms.js'

export type CliIo = {
  stdout: (text: string) => void
  stderr: (text: string) => void
  env: NodeJS.ProcessEnv
  isTTY: boolean
  // Asks a yes/no question; only called when isTTY.
  ask: (question: string) => Promise<string>
  // Defaults to the built-in platforms; tests inject fakes.
  platforms?: Record<string, Platform>
}

const GLOBAL_OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  yes: { type: 'boolean', short: 'y' },
  guild: { type: 'string' },
  reason: { type: 'string' },
  json: { type: 'string' },
  config: { type: 'string' },
} as const

const GLOBAL_HELP = [
  'Global options:',
  '  --guild <id>     Server to act on',
  '  --reason <text>  Audit log reason',
  "  --json '<obj>'   Params as JSON (flags override it)",
  '  -y, --yes        Approve destructive actions without asking',
  '  --config <file>  Config file path',
  '  -h, --help       Show help',
].join('\n')

const findTool = (platform: Platform, command: string) =>
  platform.tools.find(
    (tool) => tool.name === command || toKebab(tool.name) === command,
  )

const rootHelp = (available: Record<string, Platform>) =>
  [
    'Usage: amt <platform> <command> [options]',
    '',
    'Platforms:',
    ...Object.entries(available).map(
      ([name, platform]) => `  ${name.padEnd(10)} ${platform.description}`,
    ),
    '',
    'Run "amt <platform> --help" to list its commands.',
  ].join('\n')

const platformHelp = (name: string, platform: Platform) =>
  [
    `Usage: amt ${name} <command> [options]`,
    '',
    'Commands:',
    ...platform.tools.map((tool) => {
      const mark = tool.confirm ? ' [confirm]' : ''
      return `  ${toKebab(tool.name).padEnd(26)} ${tool.description}${mark}`
    }),
    '',
    platform.credentialsHelp,
    `Config: ${configPath()}`,
    '',
    GLOBAL_HELP,
  ].join('\n')

const commandHelp = (name: string, tool: AnyTool) => {
  const fields = fieldsOf(toJsonSchema(tool.params))
  return [
    `Usage: amt ${name} ${toKebab(tool.name)} [options]`,
    '',
    tool.description,
    ...(tool.confirm
      ? ['', 'May ask for confirmation; pass --yes to approve up front.']
      : []),
    '',
    fields.length ? 'Options:' : 'No options.',
    ...fields.map(fieldHelp),
    '',
    GLOBAL_HELP,
  ].join('\n')
}

const ttyConfirm =
  (io: CliIo, yes: boolean): ConfirmHook =>
  async (summary) => {
    if (yes) return true
    if (!io.isTTY) {
      io.stderr(`Needs confirmation: ${summary}\nNot a terminal; re-run with --yes to approve.`)
      return false
    }
    const answer = await io.ask(`⚠️  ${summary}\nProceed? [y/N] `)
    return /^y(es)?$/i.test(answer.trim())
  }

const describeError = (error: unknown) => {
  if (error instanceof z.ZodError) return `Invalid options:\n${z.prettifyError(error)}`
  if (error instanceof Error) return error.message
  return String(error)
}

// Returns the process exit code: 0 ok, 1 error, 2 declined.
export const run = async (argv: string[], io: CliIo): Promise<number> => {
  const [platformName, command, ...rest] = argv
  const available = io.platforms ?? platforms

  if (!platformName || platformName === '--help' || platformName === '-h') {
    io.stdout(rootHelp(available))
    return platformName ? 0 : 1
  }
  const platform = available[platformName]
  if (!platform) {
    io.stderr(`Unknown platform "${platformName}".\n\n${rootHelp(available)}`)
    return 1
  }
  if (!command || command === '--help' || command === '-h') {
    io.stdout(platformHelp(platformName, platform))
    return command ? 0 : 1
  }
  const tool = findTool(platform, command)
  if (!tool) {
    io.stderr(`Unknown command "${command}". Run "amt ${platformName} --help".`)
    return 1
  }

  const fields = fieldsOf(toJsonSchema(tool.params))
  try {
    const { values } = parseArgs({
      args: rest,
      options: { ...GLOBAL_OPTIONS, ...parseArgsOptions(fields) },
      allowNegative: true,
      strict: true,
    })
    if (values.help) {
      io.stdout(commandHelp(platformName, tool))
      return 0
    }

    const fromJson = values.json ? (JSON.parse(values.json) as object) : {}
    const params = { ...fromJson, ...toParams(fields, values) }
    // Validate before touching credentials, so typos fail fast.
    tool.params.parse(params)

    const config = loadConfig(values.config ?? configPath(io.env))
    const ctx = platform.createContext(
      { guild: values.guild, reason: values.reason },
      config,
      io.env,
    )
    const outcome = await executeTool(tool, params, ctx, {
      confirm: ttyConfirm(io, values.yes ?? false),
    })
    if (outcome.status === 'declined') {
      io.stderr(`Cancelled: ${outcome.summary}`)
      return 2
    }
    io.stdout(JSON.stringify(outcome.result ?? { ok: true }, null, 2))
    return 0
  } catch (error) {
    io.stderr(`Error: ${describeError(error)}`)
    return 1
  }
}

export const processIo = (): CliIo => ({
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`),
  env: process.env,
  isTTY: !!process.stdin.isTTY && !!process.stderr.isTTY,
  ask: async (question) => {
    const prompt = readline.createInterface({
      input: process.stdin,
      // Prompts go to stderr so stdout stays pure JSON.
      output: process.stderr,
    })
    try {
      return await prompt.question(question)
    } finally {
      prompt.close()
    }
  },
})
