import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { text } from 'node:stream/consumers'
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
import { runAuth } from './auth.js'
import { configPath, loadConfig } from './config.js'
import { runLogin } from './login.js'
import { runLogout } from './logout.js'
import { platforms, type Platform } from './platforms.js'
import { runUse } from './use.js'

export type CliIo = {
  stdout: (text: string) => void
  stderr: (text: string) => void
  env: NodeJS.ProcessEnv
  isTTY: boolean
  // Asks a question; undefined when cancelled. Only called when isTTY.
  ask: (question: string) => Promise<string | undefined>
  // Like ask, without echoing the answer.
  askSecret: (question: string) => Promise<string | undefined>
  // Reads piped stdin to the end; only called when not isTTY.
  readStdin: () => Promise<string>
  // Defaults to the built-in platforms; tests inject fakes.
  platforms?: Record<string, Platform>
}

const GLOBAL_OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  yes: { type: 'boolean', short: 'y' },
  account: { type: 'string' },
  guild: { type: 'string' },
  reason: { type: 'string' },
  json: { type: 'string' },
  config: { type: 'string' },
} as const

const GLOBAL_HELP = [
  'Global options:',
  '  --account <name>   Saved account to act as (names: "amt auth status")',
  '  --guild <id|name>  Server to act on',
  '  --reason <text>    Audit log reason',
  "  --json '<obj>'     Params as JSON (flags override it)",
  '  -y, --yes          Approve destructive actions without asking',
  '  --config <file>    Config file path',
  '  -h, --help         Show help',
].join('\n')

const findTool = (platform: Platform, command: string) =>
  platform.tools.find(
    (tool) => tool.name === command || toKebab(tool.name) === command,
  )

const rootHelp = (available: Record<string, Platform>) =>
  [
    'Usage: amt <platform> <command> [options]',
    '       amt auth status',
    '',
    'Platforms:',
    ...Object.entries(available).map(
      ([name, platform]) => `  ${name.padEnd(10)} ${platform.description}`,
    ),
    '',
    'Run "amt <platform> --help" to list its commands,',
    'or "amt auth status" to check the credentials of every platform.',
  ].join('\n')

const platformHelp = (name: string, platform: Platform) =>
  [
    `Usage: amt ${name} <command> [options]`,
    '',
    'Commands:',
    ...(platform.login
      ? [
          `  ${'login'.padEnd(26)} Verify a bot token and save it to the config file`,
          `  ${'logout'.padEnd(26)} Delete a saved account from the config file [confirm]`,
          `  ${'use'.padEnd(26)} Choose the default account`,
        ]
      : []),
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

const toolFields = (tool: AnyTool) =>
  fieldsOf(toJsonSchema(tool.params), Object.keys(GLOBAL_OPTIONS))

const commandHelp = (name: string, platform: Platform, tool: AnyTool) => {
  const fields = toolFields(tool)
  return [
    `Usage: amt ${name} ${toKebab(tool.name)} [options]`,
    '',
    tool.description,
    ...(tool.confirm
      ? ['', 'May ask for confirmation; pass --yes to approve up front.']
      : []),
    '',
    fields.length ? 'Options:' : 'No options.',
    ...fields.map((field) =>
      fieldHelp(field, !!platform.resolverFor?.(tool.name, field.key)),
    ),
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
    return /^y(es)?$/i.test(answer?.trim() ?? '')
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
  if (platformName === 'auth') {
    try {
      return await runAuth(argv.slice(1), available, io)
    } catch (error) {
      io.stderr(`Error: ${describeError(error)}`)
      return 1
    }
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
  if (command === 'login' && platform.login) {
    try {
      return await runLogin(platformName, platform.login, rest, io)
    } catch (error) {
      io.stderr(`Error: ${describeError(error)}`)
      return 1
    }
  }
  if (command === 'logout' && platform.login) {
    try {
      return await runLogout(platformName, platform.login, rest, io)
    } catch (error) {
      io.stderr(`Error: ${describeError(error)}`)
      return 1
    }
  }
  if (command === 'use' && platform.login) {
    try {
      return runUse(platformName, platform.login, rest, io)
    } catch (error) {
      io.stderr(`Error: ${describeError(error)}`)
      return 1
    }
  }
  const tool = findTool(platform, command)
  if (!tool) {
    io.stderr(`Unknown command "${command}". Run "amt ${platformName} --help".`)
    return 1
  }

  const fields = toolFields(tool)
  try {
    const { values } = parseArgs({
      args: rest,
      options: { ...GLOBAL_OPTIONS, ...parseArgsOptions(fields) },
      allowNegative: true,
      strict: true,
    })
    if (values.help) {
      io.stdout(commandHelp(platformName, platform, tool))
      return 0
    }

    const fromJson = values.json ? (JSON.parse(values.json) as object) : {}
    const params: Record<string, unknown> = { ...fromJson, ...toParams(fields, values) }
    // Short flags whose value isn't a valid ID are names, looked up below.
    const given: Record<string, unknown> = values
    const names = fields.flatMap(({ key, alias }) => {
      if (!alias || given[alias] === undefined) return []
      if (tool.params.shape[key]!.safeParse(params[key]).success) return []
      const resolve = platform.resolverFor?.(tool.name, key)
      return resolve ? [{ key, name: String(params[key]), resolve }] : []
    })
    // Validate before touching credentials, so typos fail fast.
    const issues = tool.params
      .safeParse(params)
      .error?.issues.filter(({ path }) => !names.some(({ key }) => key === path[0]))
    if (issues?.length) throw new z.ZodError(issues)

    const config = loadConfig(values.config ?? configPath(io.env))
    const ctx = await platform.createContext(
      { account: values.account, guild: values.guild, reason: values.reason },
      config,
      io.env,
    )
    const ids = await Promise.all(
      names.map(async ({ key, name, resolve }) => [key, await resolve(ctx, name, params)]),
    )
    Object.assign(params, Object.fromEntries(ids))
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

// Resolves to undefined when the prompt closes unanswered (Ctrl+C, Ctrl+D).
const readAnswer = (question: string, output: Writable) =>
  new Promise<string | undefined>((resolve) => {
    const prompt = createInterface({ input: process.stdin, output, terminal: true })
    prompt.once('close', () => resolve(undefined))
    prompt.question(question, (answer) => {
      resolve(answer)
      prompt.close()
    })
  })

export const processIo = (): CliIo => ({
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`),
  env: process.env,
  isTTY: !!process.stdin.isTTY && !!process.stderr.isTTY,
  // Prompts go to stderr so stdout stays pure JSON.
  ask: (question) => readAnswer(question, process.stderr),
  askSecret: async (question) => {
    process.stderr.write(question)
    // Swallows readline's echo of the typed characters.
    const muted = new Writable({ write: (_chunk, _encoding, done) => done() })
    const answer = await readAnswer('', muted)
    process.stderr.write('\n')
    return answer
  },
  readStdin: async () => {
    // stdin is a terminal but stderr is not: typing here would echo the secret.
    if (process.stdin.isTTY) {
      throw new Error('Cannot prompt: stderr is not a terminal. Pipe the value to stdin.')
    }
    return text(process.stdin)
  },
})
