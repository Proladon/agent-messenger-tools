import type { AnyTool } from '@agent-messenger-tools/core'
import {
  createRest,
  discordNameResolver,
  discordTools,
  resolveGuildId,
  type DiscordContext,
} from '@agent-messenger-tools/discord'
import { accountNames, currentAccount, findAccount, type CliConfig } from './config.js'

export type PlatformFlags = { account?: string; guild?: string; reason?: string }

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

// Throws unless the account has been saved.
export const assertAccount = (platform: string, account: string, config: CliConfig) => {
  const names = accountNames(config[platform])
  if (!names.includes(account)) {
    throw new Error(
      `No saved ${platform} account "${account}" (saved: ${names.join(', ') || 'none'}). Run "amt ${platform} login --account <name>" to add one.`,
    )
  }
}

// The saved account and environment to take credentials from. Naming an account
// shuts the environment out: its token would act as a different bot.
export const credentialScope = (
  platform: string,
  account: string | undefined,
  config: CliConfig,
  env: NodeJS.ProcessEnv,
) => {
  const saved = config[platform]
  if (account === undefined) return { saved: findAccount(saved, currentAccount(saved)), env }
  assertAccount(platform, account, config)
  return { saved: findAccount(saved, account), env: {} as NodeJS.ProcessEnv }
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
      'Account: --account <name> uses only what "amt discord login --account <name>" saved; without it:',
      'Token:  $DISCORD_TOKEN, or the default account (chosen with "amt discord use <name>")',
      'Server: --guild <id|name>, $DISCORD_GUILD_ID, or the server saved with that account',
    ].join('\n'),
    login: {
      tokenEnv: 'DISCORD_TOKEN',
      guildEnv: 'DISCORD_GUILD_ID',
      verify: verifyDiscord,
    },
    resolverFor: discordNameResolver,
    createContext: async (flags, config, env): Promise<DiscordContext> => {
      const scope = credentialScope('discord', flags.account, config, env)
      const names = accountNames(config.discord)
      const token = required(
        findCredential(scope.env, 'DISCORD_TOKEN', scope.saved?.token)?.value,
        `No Discord bot token: run "amt discord login" or set DISCORD_TOKEN${
          names.length ? `, or pass --account <${names.join('|')}>` : ''
        }`,
      )
      const guild = required(
        flags.guild ||
          findCredential(scope.env, 'DISCORD_GUILD_ID', scope.saved?.guildId)?.value,
        flags.account === undefined
          ? 'No server: pass --guild <id|name>, set DISCORD_GUILD_ID, or save one with "amt discord login"'
          : `No server: pass --guild <id|name>; account "${flags.account}" has no default server`,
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
