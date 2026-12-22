import type { AnyTool } from '@agent-messenger-tools/core'
import { createDiscordContext, createRest, discordTools } from '@agent-messenger-tools/discord'
import type { CliConfig } from './config.js'

export type PlatformFlags = { guild?: string; reason?: string }

export type PlatformLogin = {
  // Env var that takes precedence over the saved token.
  tokenEnv: string
  // Checks the token (and access to the server, if given) against the
  // platform; throws if either is rejected.
  verify: (token: string, guildId?: string) => Promise<{ id: string; username: string }>
}

export type Platform = {
  description: string
  tools: readonly AnyTool<any>[]
  // Explains where the platform looks for credentials, for --help.
  credentialsHelp: string
  // Enables "amt <platform> login".
  login?: PlatformLogin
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

const verifyDiscord: PlatformLogin['verify'] = async (token, guildId) => {
  if (guildId && !/^\d{17,20}$/.test(guildId)) {
    throw new Error(`Not a valid server ID: ${guildId}`)
  }
  const rest = createRest(token)
  const statusOf = (error: unknown) => (error as { status?: number }).status
  const me = (await rest.get('/users/@me').catch((error: unknown) => {
    if (statusOf(error) === 401) throw new Error('Discord rejected the bot token.')
    throw error
  })) as { id: string; username: string }
  if (guildId) {
    await rest.get(`/guilds/${guildId}`).catch((error: unknown) => {
      if ([403, 404].includes(statusOf(error) ?? 0)) {
        throw new Error(`Bot "${me.username}" is not in server ${guildId}.`)
      }
      throw error
    })
  }
  return { id: me.id, username: me.username }
}

// Adding a platform (e.g. Telegram) is one entry here: its commands come
// from its tools' schemas.
export const platforms: Record<string, Platform> = {
  discord: {
    description: 'Discord server management over the REST API',
    tools: discordTools,
    credentialsHelp: [
      'Token:  $DISCORD_TOKEN, or "discord.token" in the config file (saved by "amt discord login")',
      'Server: --guild <id>, $DISCORD_GUILD_ID, or "discord.guildId" in the config file',
    ].join('\n'),
    login: { tokenEnv: 'DISCORD_TOKEN', verify: verifyDiscord },
    createContext: (flags, config, env) =>
      createDiscordContext({
        token: required(
          env.DISCORD_TOKEN?.trim() || config.discord?.token,
          'No Discord bot token: run "amt discord login" or set DISCORD_TOKEN',
        ),
        guildId: required(
          flags.guild || env.DISCORD_GUILD_ID || config.discord?.guildId,
          'No server: pass --guild <id>, set DISCORD_GUILD_ID, or "discord.guildId" in the config file',
        ),
        reason: flags.reason ?? 'agent-messenger-tools CLI',
      }),
  },
}
