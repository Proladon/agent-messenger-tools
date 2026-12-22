import { parseArgs } from 'node:util'
import {
  accountNames,
  configPath,
  currentAccount,
  loadConfig,
  saveConfig,
  withoutAccount,
} from './config.js'
import type { CliIo } from './main.js'
import { assertAccount, type PlatformLogin } from './platforms.js'

export const logoutHelp = (name: string) =>
  [
    `Usage: amt ${name} logout [options]`,
    '',
    'Delete a saved account (its token and default server) from the config file.',
    'The token itself stays valid; reset it on the platform to revoke it.',
    '',
    'Options:',
    '  --account <name>  Account to log out of (without it: the default account)',
    '  -y, --yes         Log out without asking',
    '  --config <file>   Config file path',
    '  -h, --help        Show help',
  ].join('\n')

// Returns the process exit code: 0 ok, 2 cancelled. Throws on failure.
export const runLogout = async (
  name: string,
  login: PlatformLogin,
  args: string[],
  io: CliIo,
): Promise<number> => {
  const { values } = parseArgs({
    args,
    options: {
      help: { type: 'boolean', short: 'h' },
      yes: { type: 'boolean', short: 'y' },
      account: { type: 'string' },
      config: { type: 'string' },
    },
    strict: true,
  })
  if (values.help) {
    io.stdout(logoutHelp(name))
    return 0
  }

  const file = values.config ?? configPath(io.env)
  const config = loadConfig(file)
  const current = currentAccount(config[name])
  const account = values.account ?? current
  assertAccount(name, account, config)

  if (!values.yes) {
    const summary = `Log out of ${name} account "${account}" and delete its saved token.`
    if (!io.isTTY) {
      io.stderr(`Needs confirmation: ${summary}\nNot a terminal; re-run with --yes to approve.`)
      return 2
    }
    const answer = await io.ask(`⚠️  ${summary}\nProceed? [y/N] `)
    if (!/^y(es)?$/i.test(answer?.trim() ?? '')) {
      io.stderr('Cancelled.')
      return 2
    }
  }

  const next = withoutAccount(config[name], account)
  saveConfig({ ...config, [name]: next }, file)

  const remaining = accountNames(next)
  if (io.env[login.tokenEnv]?.trim()) {
    io.stderr(`Warning: ${login.tokenEnv} is still set, so commands keep using that token.`)
  } else if (account === current && remaining.length) {
    io.stderr(
      `No default account now. Choose one with "amt ${name} use <name>" (saved: ${remaining.join(', ')}).`,
    )
  }
  io.stdout(JSON.stringify({ ok: true, loggedOut: account, remaining, config: file }, null, 2))
  return 0
}
