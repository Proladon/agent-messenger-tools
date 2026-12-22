import {
  ChannelType,
  Routes,
  type APIBan,
  type APIEmoji,
  type APIGuildMember,
  type APIGuildScheduledEvent,
  type RESTGetAPICurrentUserGuildsResult,
  type RESTGetAPIGuildThreadsResult,
} from 'discord-api-types/v10'
import type { DiscordContext, DiscordRest } from './context.js'
import { fetchRoles, type RawChannel } from './shared.js'

// Turns a human-typed name into an ID. Only for hosts with a person typing
// (the CLI): the tools themselves take IDs, so a model can't hit the wrong
// target through a name.
export type NameResolver = (
  ctx: DiscordContext,
  name: string,
  // The call's other params; some decide where to look.
  params: Record<string, unknown>,
) => Promise<string>

type Candidate = { id: string; names: (string | null | undefined)[]; label: string }

// Names are not unique on Discord, so anything but exactly one match is an
// error: never guess, the caller may be about to delete it.
const pick = (kind: string, name: string, candidates: Candidate[]) => {
  const matches = candidates.filter(({ names }) => names.includes(name))
  if (matches.length === 1) return matches[0]!.id
  if (!matches.length) {
    throw new Error(`No ${kind} named ${JSON.stringify(name)} (names are case-sensitive)`)
  }
  throw new Error(
    [
      `${matches.length} matches for ${kind} ${JSON.stringify(name)}; use an ID instead:`,
      ...matches.map(({ id, label }) => `  ${id}  ${label}`),
    ].join('\n'),
  )
}

const channelCandidate = (channel: RawChannel): Candidate => ({
  id: channel.id,
  names: [channel.name],
  label: `${channel.name} (${ChannelType[channel.type]})`,
})

const guildChannels = async ({ rest, guildId }: DiscordContext) =>
  (await rest.get(Routes.guildChannels(guildId))) as RawChannel[]

const channel: NameResolver = async (ctx, name) => {
  // The channel list leaves threads out.
  const [channels, { threads }] = await Promise.all([
    guildChannels(ctx),
    ctx.rest.get(
      Routes.guildActiveThreads(ctx.guildId),
    ) as Promise<RESTGetAPIGuildThreadsResult>,
  ])
  return pick(
    'channel',
    name,
    [...channels, ...(threads as RawChannel[])].map(channelCandidate),
  )
}

const category: NameResolver = async (ctx, name) =>
  pick(
    'category',
    name,
    (await guildChannels(ctx))
      .filter(({ type }) => type === ChannelType.GuildCategory)
      .map(channelCandidate),
  )

const roleCandidates = async (ctx: DiscordContext): Promise<Candidate[]> =>
  (await fetchRoles(ctx)).map((role) => ({
    id: role.id,
    names: [role.name],
    label: `${role.name} (role)`,
  }))

const memberCandidates = async (
  { rest, guildId }: DiscordContext,
  name: string,
): Promise<Candidate[]> => {
  // Prefix search; pick() narrows it down to exact matches.
  const members = (await rest.get(Routes.guildMembersSearch(guildId), {
    query: new URLSearchParams({ query: name, limit: '1000' }),
  })) as APIGuildMember[]
  return members.map(({ user, nick }) => ({
    id: user.id,
    names: [user.username, nick, user.global_name],
    label: `${user.username} (member, shown as ${nick ?? user.global_name ?? user.username})`,
  }))
}

const role: NameResolver = async (ctx, name) =>
  pick('role', name, await roleCandidates(ctx))

const member: NameResolver = async (ctx, name) =>
  pick('member', name, await memberCandidates(ctx, name))

const roleOrMember: NameResolver = async (ctx, name, { targetType }) => {
  if (targetType === 'role') return role(ctx, name, {})
  if (targetType === 'member') return member(ctx, name, {})
  const found = await Promise.all([roleCandidates(ctx), memberCandidates(ctx, name)])
  return pick('role or member', name, found.flat())
}

const PAGE = 1000

// Banned users are no longer members, so member search can't find them.
const bannedUser: NameResolver = async ({ rest, guildId }, name) => {
  const all: APIBan[] = []
  for (;;) {
    const query = new URLSearchParams({ limit: String(PAGE) })
    const last = all.at(-1)
    if (last) query.set('after', last.user.id)
    const page = (await rest.get(Routes.guildBans(guildId), { query })) as APIBan[]
    all.push(...page)
    if (page.length < PAGE) break
  }
  return pick(
    'banned user',
    name,
    all.map(({ user }) => ({
      id: user.id,
      names: [user.username, user.global_name],
      label: `${user.username} (banned)`,
    })),
  )
}

const emoji: NameResolver = async ({ rest, guildId }, name) =>
  pick(
    'emoji',
    name,
    ((await rest.get(Routes.guildEmojis(guildId))) as APIEmoji[]).map((entry) => ({
      id: entry.id!,
      names: [entry.name],
      label: `${entry.name} (${entry.animated ? 'animated ' : ''}emoji)`,
    })),
  )

const scheduledEvent: NameResolver = async ({ rest, guildId }, name) =>
  pick(
    'scheduled event',
    name,
    (
      (await rest.get(Routes.guildScheduledEvents(guildId))) as APIGuildScheduledEvent[]
    ).map((event) => ({
      id: event.id,
      names: [event.name],
      label: `${event.name} (starts ${event.scheduled_start_time})`,
    })),
  )

const resolvers: Record<string, NameResolver> = {
  channelId: channel,
  parentId: category,
  roleId: role,
  memberId: member,
  userId: member,
  authorId: member,
  targetId: roleOrMember,
  emojiId: emoji,
  eventId: scheduledEvent,
}

// The resolver for one tool param, or undefined when it has no name to look
// up (messages).
export const discordNameResolver = (
  tool: string,
  param: string,
): NameResolver | undefined =>
  tool === 'unban_user' && param === 'userId'
    ? bannedUser
    : Object.hasOwn(resolvers, param)
      ? resolvers[param]
      : undefined

const GUILD_PAGE = 200

// A server given by ID is returned as is; a name is looked up among the
// servers the bot is in.
export const resolveGuildId = async (rest: DiscordRest, idOrName: string) => {
  if (/^\d{17,20}$/.test(idOrName)) return idOrName
  const all: RESTGetAPICurrentUserGuildsResult = []
  for (;;) {
    const query = new URLSearchParams({ limit: String(GUILD_PAGE) })
    const last = all.at(-1)
    if (last) query.set('after', last.id)
    const page = (await rest.get(Routes.userGuilds(), {
      query,
    })) as RESTGetAPICurrentUserGuildsResult
    all.push(...page)
    if (page.length < GUILD_PAGE) break
  }
  return pick(
    'server',
    idOrName,
    all.map(({ id, name }) => ({ id, names: [name], label: name })),
  )
}
