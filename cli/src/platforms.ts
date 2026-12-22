import type { AnyTool } from '@agent-messenger-tools/core'
import {
  createRest,
  discordNameResolver,
  discordTools,
  resolveGuildId,
  type DiscordContext,
} from '@agent-messenger-tools/discord'
import type { CliConfig } from './config.js'

export type PlatformFlags = { guild?: string; reason?: string }

export type PlatformLogin = {
  // Env vars that take precedence over the saved token and server.
  tokenEnv: string
  guildEnv: string
  // Checks the token (and access to the server, if given by ID or name)
  // against the platform; throws if either is rejected.
  verify: (
    token: string,
    guild?: string,
  ) => Promise<{ account: { id: string; username: string }; guildId?: string }>
}

// Looks up the ID behind a name; throws unless exactly one thing matches.
export type NameResolver = (
  ctx: any,
  name: string,
  params: Record<string, unknown>,
) => Promise<string>

export type Platform = {
  description: string
  tools: readonly AnyTool<any>[]
  // Explains where the platform looks for credentials, for --help.
  credentialsHelp: string
  // Enables "amt <platform> login".
  login?: PlatformLogin
  // Lets "--channel <name>" stand in for "--channel-id <id>"; undefined for
  // params that only take an ID.
  resolverFor?: (tool: string, param: string) => NameResolver | undefined
  createContext: (
    flags: PlatformFlags,
    config: CliConfig,
    env: NodeJS.ProcessEnv,
  ) => unknown
}

// Where a credential comes from: the environment first, then the config file.
export const findCredential = (
  env: NodeJS.ProcessEnv,
  name: string,
  saved: string | undefined,
): { value: string; source: string } | undefined => {
  const fromEnv = env[name]?.trim()
  if (fromEnv) return { value: fromEnv, source: name }
  return saved ? { value: saved, source: 'config' } : undefined
}

const required = (value: string | undefined, message: string) => {
  if (!value) throw new Error(message)
  return value
}

const verifyDiscord: PlatformLogin['verify'] = async (token, guild) => {
  const rest = createRest(token)
  const statusOf = (error: unknown) => (error as { status?: number }).status
  const me = (await rest.get('/users/@me').catch((error: unknown) => {
    if (statusOf(error) === 401) throw new Error('Discord rejected the bot token.')
    throw error
  })) as { id: string; username: string }
  const guildId = guild && (await resolveGuildId(rest, guild))
  if (guildId) {
    await rest.get(`/guilds/${guildId}`).catch((error: unknown) => {
      if ([403, 404].includes(statusOf(error) ?? 0)) {
        throw new Error(`Bot "${me.username}" is not in server ${guildId}.`)
      }
      throw error
    })
  }
  return { account: { id: me.id, username: me.username }, guildId }
}

// Adding a platform (e.g. Telegram) is one entry here: its commands come
// from its tools' schemas.
export const platforms: Record<string, Platform> = {
  discord: {
    description: 'Discord server management over the REST API',
    tools: discordTools,
    credentialsHelp: [
      'Token:  $DISCORD_TOKEN, or "discord.token" in the config file (saved by "amt discord login")',
      'Server: --guild <id|name>, $DISCORD_GUILD_ID, or "discord.guildId" in the config file',
    ].join('\n'),
    login: {
      tokenEnv: 'DISCORD_TOKEN',
      guildEnv: 'DISCORD_GUILD_ID',
      verify: verifyDiscord,
    },
    resolverFor: discordNameResolver,
    createContext: async (flags, config, env): Promise<DiscordContext> => {
      const token = required(
        findCredential(env, 'DISCORD_TOKEN', config.discord?.token)?.value,
        'No Discord bot token: run "amt discord login" or set DISCORD_TOKEN',
      )
      const guild = required(
        flags.guild ||
          findCredential(env, 'DISCORD_GUILD_ID', config.discord?.guildId)?.value,
        'No server: pass --guild <id|name>, set DISCORD_GUILD_ID, or "discord.guildId" in the config file',
      )
      const rest = createRest(token)
      return {
        rest,
        guildId: await resolveGuildId(rest, guild),
        reason: flags.reason ?? 'agent-messenger-tools CLI',
      }
    },
  },
}
