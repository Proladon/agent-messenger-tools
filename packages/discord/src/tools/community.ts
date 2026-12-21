import {
  ChannelType,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  GuildScheduledEventStatus,
  Routes,
  type APIEmoji,
  type APIExtendedInvite,
  type APIGuildScheduledEvent,
  type APIInvite,
} from 'discord-api-types/v10'
import { z } from 'zod'
import { discordTool } from '../context.js'
import { fetchChannel, labelOr, snowflake } from '../shared.js'

const EMOJI_MAX_BYTES = 256 * 1024

const emojiUsage = (emoji: APIEmoji) =>
  `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`

const inviteUrl = (code: string) => `https://discord.gg/${code}`

// The emoji endpoint takes a data URI, not a URL.
const imageDataUri = async (url: string) => {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Could not download image: HTTP ${response.status}`)
  }
  const type = response.headers.get('content-type')?.split(';')[0]?.trim()
  if (!type?.startsWith('image/')) {
    throw new Error(`URL is not an image (content-type: ${type ?? 'unknown'})`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > EMOJI_MAX_BYTES) {
    throw new Error(`Image is ${bytes.length} bytes; emojis are max 256KB`)
  }
  return `data:${type};base64,${bytes.toString('base64')}`
}

// Emojis, invites and scheduled events: the server's community features.
export const communityTools = [
  discordTool({
    name: 'list_emojis',
    description: 'List custom server emojis.',
    params: z.object({}),
    run: async (_params, { rest, guildId }) => {
      const emojis = (await rest.get(Routes.guildEmojis(guildId))) as APIEmoji[]
      return emojis.map((emoji) => ({
        id: emoji.id,
        name: emoji.name,
        animated: emoji.animated ?? false,
        usage: emojiUsage(emoji),
      }))
    },
  }),
  discordTool({
    name: 'create_emoji',
    description: 'Add a custom emoji from an image URL (PNG/GIF, max 256KB).',
    params: z.object({
      name: z.string().regex(/^\w{2,32}$/),
      imageUrl: z.string().url(),
    }),
    run: async ({ name, imageUrl }, { rest, guildId, reason }) => {
      const emoji = (await rest.post(Routes.guildEmojis(guildId), {
        body: { name, image: await imageDataUri(imageUrl) },
        reason,
      })) as APIEmoji
      return { id: emoji.id, name: emoji.name, usage: emojiUsage(emoji) }
    },
  }),
  discordTool({
    name: 'delete_emoji',
    description: 'Delete a custom emoji.',
    params: z.object({ emojiId: snowflake('Emoji') }),
    confirm: async ({ emojiId }, { rest, guildId }) =>
      `刪除表情 ${await labelOr(
        async () =>
          ((await rest.get(Routes.guildEmoji(guildId, emojiId))) as APIEmoji)
            .name ?? emojiId,
        emojiId,
      )}`,
    run: async ({ emojiId }, { rest, guildId, reason }) => {
      await rest.delete(Routes.guildEmoji(guildId, emojiId), { reason })
      return { deleted: emojiId }
    },
  }),
  discordTool({
    name: 'list_invites',
    description: 'List active invite links with creator, uses and expiry.',
    params: z.object({}),
    run: async (_params, { rest, guildId }) => {
      const invites = (await rest.get(
        Routes.guildInvites(guildId),
      )) as APIExtendedInvite[]
      return invites.map((invite) => ({
        code: invite.code,
        url: inviteUrl(invite.code),
        channelId: invite.channel?.id ?? null,
        inviterId: invite.inviter?.id ?? null,
        uses: invite.uses,
        maxUses: invite.max_uses,
        expiresAt: invite.expires_at ?? null,
        temporary: invite.temporary,
      }))
    },
  }),
  discordTool({
    name: 'create_invite',
    description:
      'Create an invite link to a channel. maxAgeHours 0 = never expires, maxUses 0 = unlimited.',
    params: z.object({
      channelId: snowflake('Channel'),
      maxAgeHours: z.number().min(0).max(168).default(24),
      maxUses: z.number().int().min(0).max(100).default(0),
      temporary: z
        .boolean()
        .default(false)
        .describe('Kick members who leave without getting a role'),
    }),
    run: async ({ channelId, maxAgeHours, maxUses, temporary }, ctx) => {
      await fetchChannel(ctx, channelId)
      const invite = (await ctx.rest.post(Routes.channelInvites(channelId), {
        body: {
          max_age: Math.round(maxAgeHours * 3600),
          max_uses: maxUses,
          temporary,
          unique: true,
        },
        reason: ctx.reason,
      })) as APIInvite
      return { code: invite.code, url: inviteUrl(invite.code) }
    },
  }),
  discordTool({
    name: 'delete_invite',
    description: 'Revoke an invite link by its code.',
    params: z.object({ code: z.string().min(1) }),
    run: async ({ code }, { rest, guildId, reason }) => {
      // /invites/{code} is global: only revoke invites to this server.
      const invite = (await rest.get(Routes.invite(code))) as APIInvite
      if (invite.guild?.id !== guildId) {
        throw new Error(`Invite ${code} is not for this server`)
      }
      await rest.delete(Routes.invite(code), { reason })
      return { deleted: code }
    },
  }),
  discordTool({
    name: 'list_scheduled_events',
    description: 'List scheduled server events.',
    params: z.object({}),
    run: async (_params, { rest, guildId }) => {
      const events = (await rest.get(Routes.guildScheduledEvents(guildId), {
        query: new URLSearchParams({ with_user_count: 'true' }),
      })) as APIGuildScheduledEvent[]
      return events.map((event) => ({
        id: event.id,
        name: event.name,
        description: event.description ?? null,
        status: GuildScheduledEventStatus[event.status],
        start: event.scheduled_start_time,
        end: event.scheduled_end_time ?? null,
        channelId: event.channel_id,
        location: event.entity_metadata?.location ?? null,
        interestedCount: event.user_count ?? null,
      }))
    },
  }),
  discordTool({
    name: 'create_scheduled_event',
    description:
      'Create a scheduled event, either in a voice/stage channel (channelId) or somewhere else (location, which needs an end time). Times are ISO 8601 with offset, e.g. 2026-12-31T20:00:00+08:00.',
    params: z.object({
      name: z.string().min(1).max(100),
      description: z.string().max(1000).optional(),
      start: z.string().datetime({ offset: true }),
      end: z.string().datetime({ offset: true }).optional(),
      channelId: snowflake('Voice or stage channel').optional(),
      location: z.string().max(100).optional(),
    }),
    run: async ({ name, description, start, end, channelId, location }, ctx) => {
      if (!channelId && !(location && end)) {
        throw new Error(
          'Give a channelId, or a location together with an end time',
        )
      }
      const channel = channelId ? await fetchChannel(ctx, channelId) : null
      const event = (await ctx.rest.post(
        Routes.guildScheduledEvents(ctx.guildId),
        {
          body: {
            name,
            description,
            scheduled_start_time: new Date(start).toISOString(),
            scheduled_end_time: end ? new Date(end).toISOString() : undefined,
            privacy_level: GuildScheduledEventPrivacyLevel.GuildOnly,
            entity_type: !channel
              ? GuildScheduledEventEntityType.External
              : channel.type === ChannelType.GuildStageVoice
                ? GuildScheduledEventEntityType.StageInstance
                : GuildScheduledEventEntityType.Voice,
            channel_id: channelId,
            entity_metadata: channel ? undefined : { location },
          },
          reason: ctx.reason,
        },
      )) as APIGuildScheduledEvent
      return {
        id: event.id,
        url: `https://discord.com/events/${ctx.guildId}/${event.id}`,
      }
    },
  }),
  discordTool({
    name: 'delete_scheduled_event',
    description: 'Cancel and delete a scheduled event.',
    params: z.object({ eventId: snowflake('Scheduled event') }),
    confirm: async ({ eventId }, { rest, guildId }) =>
      `刪除活動 ${await labelOr(
        async () =>
          (
            (await rest.get(
              Routes.guildScheduledEvent(guildId, eventId),
            )) as APIGuildScheduledEvent
          ).name,
        eventId,
      )}`,
    run: async ({ eventId }, { rest, guildId, reason }) => {
      await rest.delete(Routes.guildScheduledEvent(guildId, eventId), {
        reason,
      })
      return { deleted: eventId }
    },
  }),
]
