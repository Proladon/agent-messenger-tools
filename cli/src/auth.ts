import { parseArgs } from 'node:util'
import {
  accountNames,
  configPath,
  currentAccount,
  DEFAULT_ACCOUNT,
  findAccount,
  loadConfig,
  type PlatformConfig,
  type SavedAccount,
} from './config.js'
import { assertTokenShape } from './login.js'
import type { CliIo } from './main.js'
import { findCredential, type Platform, type PlatformLogin } from './platforms.js'

export const AUTH_HELP = [
  'Usage: amt auth status [options]',
  '',
  'Show, for every platform, where its token comes from and whether it works.',
  'The top level is what commands use by default; "accounts" lists the other',
  'saved ones, to pick with --account <name>.',
  'Exits 1 when nothing is set up or something that is set up does not work.',
  '',
  'Options:',
  '  --config <file>  Config file path',
  '  -h, --help       Show help',
].join('\n')

type AccountStatus = {
  status: 'ok' | 'error' | 'not_configured'
  // An environment variable name, or "config". Never the token itself.
  tokenSource?: string
  account?: { id: string; username: string }
  server?: { status: 'ok' | 'error'; value: string; id?: string; source: string; error?: string }
  error?: string
  hint?: string
}

type PlatformStatus = AccountStatus & {
  // Both only once accounts are named or a default was chosen.
  defaultAccount?: string
  accounts?: Record<string, AccountStatus>
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const accountStatus = async (
  login: PlatformLogin,
  saved: SavedAccount | undefined,
  env: NodeJS.ProcessEnv,
  hint: string,
): Promise<AccountStatus> => {
  const token = findCredential(env, login.tokenEnv, saved?.token)
  if (!token) return { status: 'not_configured', hint }

  const tokenSource = token.source
  let account: AccountStatus['account']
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

  const guild = findCredential(env, login.guildEnv, saved?.guildId)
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

const platformStatus = async (
  name: string,
  login: PlatformLogin,
  saved: PlatformConfig | undefined,
  env: NodeJS.ProcessEnv,
): Promise<PlatformStatus> => {
  const command = `amt ${name} login`
  const defaultAccount = currentAccount(saved)
  const several =
    defaultAccount !== DEFAULT_ACCOUNT || Object.keys(saved?.accounts ?? {}).length > 0
  // With a token in the environment, the top level isn't the default account,
  // so that one is listed too.
  const envToken = !!findCredential(env, login.tokenEnv, undefined)
  const listed = several
    ? accountNames(saved).filter((account) => envToken || account !== defaultAccount)
    : []
  const [current, ...others] = await Promise.all([
    accountStatus(
      login,
      findAccount(saved, defaultAccount),
      env,
      `Run "${command}"${
        listed.length ? `, pass --account <name>, or choose a default with "amt ${name} use <name>"` : ''
      }`,
    ),
    // The environment never applies to an account picked by name.
    ...listed.map((account) =>
      accountStatus(login, findAccount(saved, account), {}, `Run "${command} --account ${account}"`),
    ),
  ])
  if (!several) return current
  const accounts = Object.fromEntries(listed.map((account, i) => [account, others[i]!]))
  return { defaultAccount, ...current, accounts }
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
        ? [platformStatus(name, login, config[name], io.env).then((status) => [name, status] as const)]
        : [],
    ),
  )
  io.stdout(
    JSON.stringify({ config: file, platforms: Object.fromEntries(entries) }, null, 2),
  )
  const statuses = entries.flatMap(([, { status, accounts }]) => [
    status,
    ...Object.values(accounts ?? {}).map((account) => account.status),
  ])
  return statuses.includes('ok') && !statuses.includes('error') ? 0 : 1
}
