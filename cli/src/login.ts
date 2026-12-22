import { parseArgs } from 'node:util'
import { configPath, loadConfig, saveConfig } from './config.js'
import type { CliIo } from './main.js'
import type { PlatformLogin } from './platforms.js'

export const loginHelp = (name: string) =>
  [
    `Usage: amt ${name} login [options]`,
    '',
    'Verify a bot token and save it to the config file.',
    'Prompts for the token without echoing it; off a terminal, reads it from stdin.',
    '',
    'Options:',
    '  --guild <id|name>  Default server to save along with the token',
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
  const saved = config[name]

  const input = io.isTTY
    ? await io.askSecret(`${name} bot token (hidden): `)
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
  const next = { ...saved, token, ...(guildId ? { guildId } : {}) }
  saveConfig({ ...config, [name]: next }, file)

  if (io.env[login.tokenEnv]?.trim()) {
    io.stderr(`Warning: ${login.tokenEnv} is set and overrides the saved token.`)
  }
  io.stdout(
    JSON.stringify({ ok: true, account, guildId: next.guildId, config: file }, null, 2),
  )
  return 0
}
