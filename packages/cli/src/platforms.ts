import type { AnyTool } from '@agent-messenger-tools/core'
import { createDiscordContext, discordTools } from '@agent-messenger-tools/discord'
import type { CliConfig } from './config.js'

export type PlatformFlags = { guild?: string; reason?: string }

export type Platform = {
  description: string
  tools: readonly AnyTool<any>[]
  // Explains where the platform looks for credentials, for --help.
  credentialsHelp: string
  createContext: (
    flags: PlatformFlags,
    config: CliConfig,
    env: NodeJS.ProcessEnv,
  ) => unknown
}

const required = (value: string | undefined, message: string) => {
  if (!value) throw new Error(message)
  return value
}

// Adding a platform (e.g. Telegram) is one entry here: its commands come
// from its tools' schemas.
export const platforms: Record<string, Platform> = {
  discord: {
    description: 'Discord server management over the REST API',
    tools: discordTools,
    credentialsHelp: [
      'Token:  $DISCORD_TOKEN, or "discord.token" in the config file',
      'Server: --guild <id>, $DISCORD_GUILD_ID, or "discord.guildId" in the config file',
    ].join('\n'),
    createContext: (flags, config, env) =>
      createDiscordContext({
        token: required(
          env.DISCORD_TOKEN?.trim() || config.discord?.token,
          'No Discord bot token: set DISCORD_TOKEN or "discord.token" in the config file',
        ),
        guildId: required(
          flags.guild || env.DISCORD_GUILD_ID || config.discord?.guildId,
          'No server: pass --guild <id>, set DISCORD_GUILD_ID, or "discord.guildId" in the config file',
        ),
        reason: flags.reason ?? 'agent-messenger-tools CLI',
      }),
  },
}
