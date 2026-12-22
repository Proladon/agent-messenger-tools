import { parseArgs } from 'node:util'
import { configPath, loadConfig, type CliConfig } from './config.js'
import { assertTokenShape } from './login.js'
import type { CliIo } from './main.js'
import { findCredential, type Platform, type PlatformLogin } from './platforms.js'

export const AUTH_HELP = [
  'Usage: amt auth status [options]',
  '',
  'Show, for every platform, where its token comes from and whether it works.',
  'Exits 1 when nothing is set up or something that is set up does not work.',
  '',
  'Options:',
  '  --config <file>  Config file path',
  '  -h, --help       Show help',
].join('\n')

type PlatformStatus = {
  status: 'ok' | 'error' | 'not_configured'
  // An environment variable name, or "config". Never the token itself.
  tokenSource?: string
  account?: { id: string; username: string }
  server?: { status: 'ok' | 'error'; value: string; id?: string; source: string; error?: string }
  error?: string
  hint?: string
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const statusOf = async (
  name: string,
  login: PlatformLogin,
  config: CliConfig,
  env: NodeJS.ProcessEnv,
): Promise<PlatformStatus> => {
  const hint = `Run "amt ${name} login"`
  const token = findCredential(env, login.tokenEnv, config[name]?.token)
  if (!token) return { status: 'not_configured', hint }

  const tokenSource = token.source
  let account: PlatformStatus['account']
  try {
    assertTokenShape(token.value)
    account = (await login.verify(token.value)).account
  } catch (error) {
    return {
      status: 'error',
      tokenSource,
      error: messageOf(error),
      // Logging in again wouldn't help: the variable overrides the saved token.
      hint: tokenSource === login.tokenEnv ? `Fix or unset ${login.tokenEnv}` : hint,
    }
  }

  const guild = findCredential(env, login.guildEnv, config[name]?.guildId)
  // Optional: every command also takes --guild.
  if (!guild) return { status: 'ok', tokenSource, account }
  try {
    const { guildId } = await login.verify(token.value, guild.value)
    const server = { status: 'ok' as const, value: guild.value, id: guildId, source: guild.source }
    return { status: 'ok', tokenSource, account, server }
  } catch (error) {
    const server = {
      status: 'error' as const,
      value: guild.value,
      source: guild.source,
      error: messageOf(error),
    }
    return { status: 'error', tokenSource, account, server }
  }
}

// Returns the process exit code. Throws on bad options or a broken config.
export const runAuth = async (
  args: string[],
  available: Record<string, Platform>,
  io: CliIo,
): Promise<number> => {
  const { values, positionals } = parseArgs({
    args,
    options: {
      help: { type: 'boolean', short: 'h' },
      config: { type: 'string' },
    },
    allowPositionals: true,
    strict: true,
  })
  if (values.help || !positionals.length) {
    io.stdout(AUTH_HELP)
    return values.help ? 0 : 1
  }
  if (positionals.join(' ') !== 'status') {
    throw new Error(`Unknown command "auth ${positionals.join(' ')}". Run "amt auth --help".`)
  }

  const file = values.config ?? configPath(io.env)
  const config = loadConfig(file)
  const entries = await Promise.all(
    Object.entries(available).flatMap(([name, { login }]) =>
      login
        ? [statusOf(name, login, config, io.env).then((status) => [name, status] as const)]
        : [],
    ),
  )
  io.stdout(
    JSON.stringify({ config: file, platforms: Object.fromEntries(entries) }, null, 2),
  )
  const statuses = entries.map(([, { status }]) => status)
  return statuses.includes('ok') && !statuses.includes('error') ? 0 : 1
}
