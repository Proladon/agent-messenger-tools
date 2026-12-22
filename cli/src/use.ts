import { parseArgs } from 'node:util'
import { configPath, DEFAULT_ACCOUNT, loadConfig, saveConfig } from './config.js'
import type { CliIo } from './main.js'
import { assertAccount, type PlatformLogin } from './platforms.js'

export const useHelp = (name: string) =>
  [
    `Usage: amt ${name} use <account> [options]`,
    '',
    `Choose which saved ${name} account commands use when --account is not given.`,
    'Account names: "amt auth status".',
    '',
    'Options:',
    '  --config <file>  Config file path',
    '  -h, --help       Show help',
  ].join('\n')

// Returns the process exit code. Throws on failure.
export const runUse = (
  name: string,
  login: PlatformLogin,
  args: string[],
  io: CliIo,
): number => {
  const { values, positionals } = parseArgs({
    args,
    options: {
      help: { type: 'boolean', short: 'h' },
      config: { type: 'string' },
    },
    allowPositionals: true,
    strict: true,
  })
  const [account] = positionals
  if (values.help || account === undefined) {
    io.stdout(useHelp(name))
    return values.help ? 0 : 1
  }
  if (positionals.length > 1) throw new Error('Give exactly one account name.')

  const file = values.config ?? configPath(io.env)
  const config = loadConfig(file)
  assertAccount(name, account, config)
  const defaultAccount = account === DEFAULT_ACCOUNT ? undefined : account
  saveConfig({ ...config, [name]: { ...config[name], defaultAccount } }, file)

  if (io.env[login.tokenEnv]?.trim()) {
    io.stderr(
      `Warning: ${login.tokenEnv} is set and still overrides the default account unless you pass --account.`,
    )
  }
  io.stdout(JSON.stringify({ ok: true, defaultAccount: account, config: file }, null, 2))
  return 0
}
