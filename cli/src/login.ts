import { parseArgs } from 'node:util'
import {
  configPath,
  currentAccount,
  findAccount,
  loadConfig,
  saveConfig,
  withAccount,
} from './config.js'
import type { CliIo } from './main.js'
import type { PlatformLogin } from './platforms.js'

export const loginHelp = (name: string) =>
  [
    `Usage: amt ${name} login [options]`,
    '',
    'Verify a bot token and save it to the config file.',
    'Prompts for the token without echoing it; off a terminal, reads it from stdin.',
    '',
    'To stay logged in to several bots, give each one its own --account name.',
    '',
    'Options:',
    '  --account <name>   Name to save it under (without it: the default account)',
    '  --guild <id|name>  Default server to save along with the token',
    '  -y, --yes          Replace a different bot saved under the same name',
    '  --config <file>    Config file path',
    '  -h, --help         Show help',
  ].join('\n')

// Call before sending a token: header errors quote the value, which would
// print it.
export const assertTokenShape = (token: string) => {
  if (/[^\x21-\x7e]/.test(token)) {
    throw new Error('Token contains whitespace or invalid characters.')
  }
}

const ACCOUNT_NAME = /^[A-Za-z0-9][\w.-]*$/

// The bot a saved token belongs to; undefined when the token no longer works.
const savedBot = async (login: PlatformLogin, token: string | undefined) => {
  if (!token) return undefined
  try {
    assertTokenShape(token)
    return (await login.verify(token)).account
  } catch {
    return undefined
  }
}

// Returns the process exit code: 0 ok, 2 cancelled. Throws on failure.
export const runLogin = async (
  name: string,
  login: PlatformLogin,
  args: string[],
  io: CliIo,
): Promise<number> => {
  // There is deliberately no --token flag: it would end up in shell history.
  const { values } = parseArgs({
    args,
    options: {
      help: { type: 'boolean', short: 'h' },
      yes: { type: 'boolean', short: 'y' },
      account: { type: 'string' },
      guild: { type: 'string' },
      config: { type: 'string' },
    },
    strict: true,
  })
  if (values.help) {
    io.stdout(loginHelp(name))
    return 0
  }

  const file = values.config ?? configPath(io.env)
  // Load first, so a broken config file fails here instead of being overwritten.
  const config = loadConfig(file)
  const accountName = values.account ?? currentAccount(config[name])
  if (!ACCOUNT_NAME.test(accountName)) {
    throw new Error(
      'Account names start with a letter or digit and contain only letters, digits, ".", "_" and "-".',
    )
  }
  const saved = findAccount(config[name], accountName)

  const input = io.isTTY
    ? await io.askSecret(`${name} bot token for account "${accountName}" (hidden): `)
    : await io.readStdin()
  if (input === undefined) {
    io.stderr('Cancelled.')
    return 2
  }
  const token = input.trim()
  if (!token) throw new Error('No token given.')
  assertTokenShape(token)

  let guild = values.guild?.trim()
  if (!guild && io.isTTY) {
    const hint = saved?.guildId ? `Enter to keep ${saved.guildId}` : 'Enter to skip'
    const answer = await io.ask(`Default server ID or name (${hint}): `)
    if (answer === undefined) {
      io.stderr('Cancelled.')
      return 2
    }
    guild = answer.trim()
  }

  const { account, guildId } = await login.verify(token, guild || undefined)

  // Discord shows a token only once, so don't drop another bot's by accident.
  const previous =
    saved?.token === token || values.yes ? undefined : await savedBot(login, saved?.token)
  if (previous && previous.id !== account.id) {
    const conflict = `Account "${accountName}" is already logged in as "${previous.username}".`
    const advice = `To keep both, use another name: amt ${name} login --account <name>`
    if (!io.isTTY) {
      io.stderr(`${conflict}\n${advice}\nTo replace it, re-run with --yes.`)
      return 2
    }
    const answer = await io.ask(
      `${conflict}\n${advice}\nReplace it with "${account.username}"? [y/N] `,
    )
    if (!/^y(es)?$/i.test(answer?.trim() ?? '')) {
      io.stderr('Cancelled.')
      return 2
    }
  }

  const next = {
    token,
    guildId: guildId ?? saved?.guildId,
  }
  saveConfig({ ...config, [name]: withAccount(config[name], accountName, next) }, file)

  if (accountName === currentAccount(config[name]) && io.env[login.tokenEnv]?.trim()) {
    io.stderr(
      `Warning: ${login.tokenEnv} is set and overrides the saved token unless you pass --account ${accountName}.`,
    )
  }
  io.stdout(
    JSON.stringify(
      { ok: true, savedAs: accountName, account, guildId: next.guildId, config: file },
      null,
      2,
    ),
  )
  return 0
}
