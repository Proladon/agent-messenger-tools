import {
  ChannelType,
  PermissionFlagsBits,
  Routes,
  type APIGuildMember,
  type APIMessage,
  type APIOverwrite,
  type APIRole,
} from 'discord-api-types/v10'
import { z } from 'zod'
import type { DiscordContext } from './context.js'

export const snowflake = (what: string) =>
  z
    .string()
    .regex(/^\d{17,20}$/)
    .describe(`${what} ID (Discord snowflake)`)

// 404 means "no such thing here"; anything else (auth, rate limit) is real.
export const orNull = <T>(request: Promise<unknown>) =>
  request.then(
    (value) => value as T,
    (error: unknown) => {
      if ((error as { status?: number } | null)?.status === 404) return null
      throw error
    },
  )

const DISCORD_EPOCH = 1_420_070_400_000n

export const snowflakeDate = (id: string) =>
  new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH))

// The lowest ID anything created at that moment can have.
export const dateSnowflake = (date: Date) => {
  const ms = BigInt(date.getTime()) - DISCORD_EPOCH
  return ms > 0n ? ms << 22n : 0n
}

// --- permissions ---------------------------------------------------------

type PermissionName = keyof typeof PermissionFlagsBits

const permissionNames = Object.keys(PermissionFlagsBits) as [
  PermissionName,
  ...PermissionName[],
]

export const permissionName = z.enum(permissionNames)

export const permissionsToBits = (names: readonly PermissionName[]) =>
  names.reduce((bits, name) => bits | PermissionFlagsBits[name], 0n)

// Deprecated aliases share a bit with their new name; list each bit once.
export const bitsToPermissions = (bitfield: string | bigint) => {
  const bits = BigInt(bitfield)
  const seen = new Set<bigint>()
  const names: PermissionName[] = []
  for (const name of permissionNames) {
    const flag = PermissionFlagsBits[name]
    if ((bits & flag) === flag && !seen.has(flag)) {
      seen.add(flag)
      names.push(name)
    }
  }
  return names
}

// --- channels ------------------------------------------------------------

// The fields the tools read, across every guild channel and thread shape.
export type RawChannel = {
  id: string
  type: ChannelType
  guild_id?: string
  name?: string | null
  parent_id?: string | null
  position?: number
  topic?: string | null
  nsfw?: boolean
  rate_limit_per_user?: number
  permission_overwrites?: APIOverwrite[]
  message_count?: number
  thread_metadata?: { archived?: boolean; locked?: boolean }
}

const TEXT_BASED = new Set<ChannelType>([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.AnnouncementThread,
])

export const fetchChannel = async ({ rest, guildId }: DiscordContext, id: string) => {
  const channel = await orNull<RawChannel>(rest.get(Routes.channel(id)))
  // Channels of other servers look the same as missing ones.
  if (!channel || channel.guild_id !== guildId) {
    throw new Error(`Channel ${id} not found`)
  }
  return channel
}

export const fetchTextChannel = async (ctx: DiscordContext, id: string) => {
  const channel = await fetchChannel(ctx, id)
  if (!TEXT_BASED.has(channel.type)) {
    throw new Error(`Channel ${id} is not a text-based channel`)
  }
  return channel
}

export const channelSummary = (channel: RawChannel) => ({
  id: channel.id,
  name: channel.name ?? null,
  type: ChannelType[channel.type],
  parentId: channel.parent_id ?? null,
  position: channel.position,
  topic: channel.topic ?? undefined,
})

// --- roles ---------------------------------------------------------------

export const fetchRoles = async ({ rest, guildId }: DiscordContext) =>
  (await rest.get(Routes.guildRoles(guildId))) as APIRole[]

export const fetchRole = async ({ rest, guildId }: DiscordContext, id: string) => {
  const role = await orNull<APIRole>(rest.get(Routes.guildRole(guildId, id)))
  if (!role) throw new Error(`Role ${id} not found`)
  return role
}

// Per-role member counts straight from Discord; null when unavailable.
export const fetchRoleMemberCounts = async ({ rest, guildId }: DiscordContext) =>
  ((await rest.get(Routes.guildRoleMemberCounts(guildId)).catch(() => null)) as Record<string, number> | null)

const hexColor = (value: number) => `#${value.toString(16).padStart(6, '0')}`

export const hexToColor = (hex: string) => Number.parseInt(hex.slice(1), 16)

export const roleSummary = (role: APIRole, memberCount?: number | null) => ({
  id: role.id,
  name: role.name,
  color: hexColor(role.colors?.primary_color ?? role.color),
  position: role.position,
  hoist: role.hoist,
  mentionable: role.mentionable,
  managed: role.managed,
  ...(memberCount === undefined ? {} : { memberCount }),
  permissions: bitsToPermissions(role.permissions),
})

// --- members -------------------------------------------------------------

export const fetchMember = async ({ rest, guildId }: DiscordContext, id: string) => {
  const member = await orNull<APIGuildMember>(rest.get(Routes.guildMember(guildId, id)))
  if (!member) throw new Error(`Member ${id} not found in this server`)
  return member
}

export type RoleNames = Map<string, string>

export const roleNames = async (ctx: DiscordContext): Promise<RoleNames> =>
  new Map((await fetchRoles(ctx).catch(() => [])).map((role) => [role.id, role.name]))

export const memberSummary = (member: APIGuildMember, names: RoleNames) => ({
  id: member.user.id,
  username: member.user.username,
  displayName: member.nick ?? member.user.global_name ?? member.user.username,
  nickname: member.nick ?? null,
  bot: member.user.bot ?? false,
  joinedAt: member.joined_at ?? null,
  timeoutUntil: member.communication_disabled_until ?? null,
  roles: member.roles.map((id) => ({ id, name: names.get(id) ?? null })),
})

// --- messages ------------------------------------------------------------

export const messageUrl = (guildId: string, channelId: string, messageId: string) =>
  `https://discord.com/channels/${guildId}/${channelId}/${messageId}`

export const messageSummary = (message: APIMessage) => ({
  id: message.id,
  author: {
    id: message.author.id,
    username: message.author.username,
    bot: message.author.bot ?? false,
  },
  content: message.content,
  createdAt: message.timestamp,
  editedAt: message.edited_timestamp,
  replyToId: message.message_reference?.message_id ?? null,
  pinned: message.pinned,
  attachments: message.attachments.map((file) => file.url),
  embeds: message.embeds.length,
})

// --- confirmation labels -------------------------------------------------

// Confirmation summaries prefer names, but a failed lookup must never block
// the prompt: fall back to the raw ID.
export const labelOr = async (lookup: () => Promise<string>, fallback: string) => {
  try {
    return await lookup()
  } catch {
    return fallback
  }
}
