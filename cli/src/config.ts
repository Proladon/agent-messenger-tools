import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// { "discord": { "token": "...", "guildId": "..." } }
export type CliConfig = Record<string, Record<string, string | undefined> | undefined>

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

export const saveConfig = (config: CliConfig, file = configPath()) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  // `mode` only applies to new files; tighten an existing one too.
  fs.chmodSync(file, 0o600)
}
