import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export type SavedAccount = { token?: string; guildId?: string }

// The account named "default" sits at the top level, others under "accounts".
// "defaultAccount" names the one used without --account, if not "default":
// { "discord": { "token": "...", "guildId": "...", "accounts": { "work": { "token": "..." } } } }
export type PlatformConfig = SavedAccount & {
  defaultAccount?: string
  accounts?: Record<string, SavedAccount>
}

export type CliConfig = Record<string, PlatformConfig | undefined>

export const DEFAULT_ACCOUNT = 'default'

// Kept in the user's config directory, never in a repo, so a token can't be
// committed by accident.
export const configPath = (env: NodeJS.ProcessEnv = process.env) => {
  if (env.AMT_CONFIG) return env.AMT_CONFIG
  const base =
    process.platform === 'win32'
      ? (env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'))
      : (env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'))
  return path.join(base, 'agent-messenger-tools', 'config.json')
}

export const loadConfig = (file = configPath()): CliConfig => {
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
  try {
    return JSON.parse(raw) as CliConfig
  } catch {
    throw new Error(`Config file is not valid JSON: ${file}`)
  }
}

// The account used when none is named.
export const currentAccount = (saved: PlatformConfig | undefined) =>
  saved?.defaultAccount ?? DEFAULT_ACCOUNT

// May lack a token: the server can be saved while the token comes from the
// environment. Use accountNames to tell which accounts are logged in.
export const findAccount = (
  saved: PlatformConfig | undefined,
  name: string,
): SavedAccount | undefined => {
  if (name === DEFAULT_ACCOUNT) return saved
  const accounts = saved?.accounts ?? {}
  return Object.hasOwn(accounts, name) ? accounts[name] : undefined
}

export const accountNames = (saved: PlatformConfig | undefined) => [
  ...(saved?.token ? [DEFAULT_ACCOUNT] : []),
  ...Object.keys(saved?.accounts ?? {}),
]

export const withAccount = (
  saved: PlatformConfig | undefined,
  name: string,
  account: SavedAccount,
): PlatformConfig =>
  name === DEFAULT_ACCOUNT
    ? { ...saved, ...account }
    : { ...saved, accounts: { ...saved?.accounts, [name]: account } }

// Undefined when nothing is left. While accounts remain, "defaultAccount" stays even if it
// named the removed one: commands should fail, not switch to another bot.
export const withoutAccount = (
  saved: PlatformConfig | undefined,
  name: string,
): PlatformConfig | undefined => {
  const { [name]: _removed, ...accounts } = saved?.accounts ?? {}
  const next: PlatformConfig = {
    ...saved,
    ...(name === DEFAULT_ACCOUNT ? { token: undefined, guildId: undefined } : {}),
    accounts: Object.keys(accounts).length ? accounts : undefined,
  }
  if (accountNames(next).length) return next
  // A server saved for use with a token from the environment.
  return next.guildId ? { guildId: next.guildId } : undefined
}

export const saveConfig = (config: CliConfig, file = configPath()) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  // `mode` only applies to new files; tighten an existing one too.
  fs.chmodSync(file, 0o600)
}
