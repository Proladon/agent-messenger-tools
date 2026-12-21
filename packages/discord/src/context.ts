import { REST } from '@discordjs/rest'
import { toolFactory } from '@agent-messenger-tools/core'

// Only the verbs the tools use, so tests and hosts can pass a stub or an
// existing REST instance (e.g. discord.js's client.rest).
export type DiscordRest = Pick<REST, 'get' | 'post' | 'put' | 'patch' | 'delete'>

export type DiscordContext = {
  rest: DiscordRest
  // Every tool is scoped to this server: IDs from elsewhere are rejected.
  guildId: string
  // Written to Discord's audit log on every mutation, so changes made through
  // an agent stay attributable to whoever asked for them.
  reason?: string
}

export const createRest = (token: string) =>
  new REST({ version: '10', timeout: 30_000, retries: 3 }).setToken(token)

export const createDiscordContext = ({
  token,
  guildId,
  reason,
}: {
  token: string
  guildId: string
  reason?: string
}): DiscordContext => ({ rest: createRest(token), guildId, reason })

export const discordTool = toolFactory<DiscordContext>()
