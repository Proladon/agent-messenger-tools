import {
  ChannelType,
  OverwriteType,
  Routes,
  type RESTGetAPIGuildThreadsResult,
} from 'discord-api-types/v10'
import { z } from 'zod'
import { discordTool } from '../context.js'
import {
  bitsToPermissions,
  channelSummary,
  fetchChannel,
  labelOr,
  permissionName,
  permissionsToBits,
  snowflake,
  type RawChannel,
} from '../shared.js'

const creatableTypes = {
  text: ChannelType.GuildText,
  voice: ChannelType.GuildVoice,
  category: ChannelType.GuildCategory,
  announcement: ChannelType.GuildAnnouncement,
  forum: ChannelType.GuildForum,
  stage: ChannelType.GuildStageVoice,
} as const

const channelFields = {
  topic: z.string().max(1024).optional(),
  nsfw: z.boolean().optional(),
  slowmodeSeconds: z.number().int().min(0).max(21600).optional(),
  position: z.number().int().min(0).optional(),
  bitrate: z.number().int().min(8000).optional().describe('Voice only'),
  userLimit: z.number().int().min(0).max(99).optional().describe('Voice only'),
}

type ChannelFields = {
  topic?: string
  nsfw?: boolean
  slowmodeSeconds?: number
  position?: number
  bitrate?: number
  userLimit?: number
}

const channelBody = ({
  topic,
  nsfw,
  slowmodeSeconds,
  position,
  bitrate,
  userLimit,
}: ChannelFields) => ({
  topic,
  nsfw,
  rate_limit_per_user: slowmodeSeconds,
  position,
  bitrate,
  user_limit: userLimit,
})

export const channelTools = [
  discordTool({
    name: 'list_channels',
    description:
      'List every channel and category in the server with IDs, types, parent category and position.',
    params: z.object({}),
    run: async (_params, { rest, guildId }) => {
      const channels = (await rest.get(
        Routes.guildChannels(guildId),
      )) as RawChannel[]
      return channels.map(channelSummary)
    },
  }),
  discordTool({
    name: 'get_channel',
    description:
      "Get one channel's details, including its permission overwrites.",
    params: z.object({ channelId: snowflake('Channel') }),
    run: async ({ channelId }, ctx) => {
      const channel = await fetchChannel(ctx, channelId)
      return {
        ...channelSummary(channel),
        nsfw: channel.nsfw,
        slowmodeSeconds: channel.rate_limit_per_user,
        permissionOverwrites: (channel.permission_overwrites ?? []).map(
          (overwrite) => ({
            id: overwrite.id,
            type: OverwriteType[overwrite.type],
            allow: bitsToPermissions(overwrite.allow),
            deny: bitsToPermissions(overwrite.deny),
          }),
        ),
      }
    },
  }),
  discordTool({
    name: 'create_channel',
    description: 'Create a channel or category.',
    params: z.object({
      name: z.string().min(1).max(100),
      type: z.enum(
        Object.keys(creatableTypes) as [keyof typeof creatableTypes],
      ),
      parentId: snowflake('Parent category').optional(),
      ...channelFields,
    }),
    run: async ({ name, type, parentId, ...fields }, { rest, guildId, reason }) => {
      const channel = (await rest.post(Routes.guildChannels(guildId), {
        body: {
          name,
          type: creatableTypes[type],
          parent_id: parentId,
          ...channelBody(fields),
        },
        reason,
      })) as RawChannel
      return channelSummary(channel)
    },
  }),
  discordTool({
    name: 'edit_channel',
    description:
      'Rename, move, or change settings of a channel, category or thread. parentId null removes it from its category.',
    params: z.object({
      channelId: snowflake('Channel'),
      name: z.string().min(1).max(100).optional(),
      parentId: snowflake('Parent category').nullable().optional(),
      archived: z.boolean().optional().describe('Threads only'),
      locked: z.boolean().optional().describe('Threads only'),
      ...channelFields,
    }),
    run: async (
      { channelId, name, parentId, archived, locked, ...fields },
      ctx,
    ) => {
      await fetchChannel(ctx, channelId)
      const edited = (await ctx.rest.patch(Routes.channel(channelId), {
        body: {
          name,
          parent_id: parentId,
          archived,
          locked,
          ...channelBody(fields),
        },
        reason: ctx.reason,
      })) as RawChannel
      return channelSummary(edited)
    },
  }),
  discordTool({
    name: 'delete_channel',
    description:
      'Delete a channel, category or thread. Irreversible: its messages are lost.',
    params: z.object({ channelId: snowflake('Channel') }),
    confirm: async ({ channelId }, ctx) => {
      const label = await labelOr(
        async () => `#${(await fetchChannel(ctx, channelId)).name}`,
        channelId,
      )
      return `刪除頻道 ${label}（訊息無法復原）`
    },
    run: async ({ channelId }, ctx) => {
      const channel = await fetchChannel(ctx, channelId)
      await ctx.rest.delete(Routes.channel(channelId), { reason: ctx.reason })
      return { deleted: channelSummary(channel) }
    },
  }),
  discordTool({
    name: 'set_channel_permissions',
    description:
      'Set permission overwrites for a role or member on a channel/category. Listed permissions become allowed or denied; permissions listed in reset go back to inherited. Unlisted permissions keep their current overwrite. Use the server ID as roleId for @everyone.',
    params: z.object({
      channelId: snowflake('Channel'),
      targetId: snowflake('Role or member'),
      targetType: z.enum(['role', 'member']),
      allow: z.array(permissionName).default([]),
      deny: z.array(permissionName).default([]),
      reset: z.array(permissionName).default([]),
    }),
    run: async (
      { channelId, targetId, targetType, allow, deny, reset },
      ctx,
    ) => {
      const channel = await fetchChannel(ctx, channelId)
      if (!channel.permission_overwrites) {
        throw new Error('This channel has no permission overwrites')
      }
      // PUT replaces the whole overwrite, so merge onto the current one.
      const current = channel.permission_overwrites.find(
        (overwrite) => overwrite.id === targetId,
      )
      let allowBits = BigInt(current?.allow ?? 0)
      let denyBits = BigInt(current?.deny ?? 0)
      const allowAdd = permissionsToBits(allow)
      const denyAdd = permissionsToBits(deny)
      const cleared = permissionsToBits(reset)
      allowBits = ((allowBits | allowAdd) & ~denyAdd & ~cleared)
      denyBits = ((denyBits | denyAdd) & ~allowAdd & ~cleared)

      await ctx.rest.put(Routes.channelPermission(channelId, targetId), {
        body: {
          type: targetType === 'role' ? OverwriteType.Role : OverwriteType.Member,
          allow: allowBits.toString(),
          deny: denyBits.toString(),
        },
        reason: ctx.reason,
      })
      return { channelId, targetId, allow, deny, reset }
    },
  }),
  discordTool({
    name: 'remove_channel_permissions',
    description:
      'Remove the whole permission overwrite of a role or member from a channel, so it inherits again.',
    params: z.object({
      channelId: snowflake('Channel'),
      targetId: snowflake('Role or member'),
    }),
    run: async ({ channelId, targetId }, ctx) => {
      const channel = await fetchChannel(ctx, channelId)
      if (!channel.permission_overwrites) {
        throw new Error('This channel has no permission overwrites')
      }
      await ctx.rest.delete(Routes.channelPermission(channelId, targetId), {
        reason: ctx.reason,
      })
      return { channelId, removed: targetId }
    },
  }),
  discordTool({
    name: 'list_active_threads',
    description: 'List all active (non-archived) threads in the server.',
    params: z.object({}),
    run: async (_params, { rest, guildId }) => {
      const { threads } = (await rest.get(
        Routes.guildActiveThreads(guildId),
      )) as RESTGetAPIGuildThreadsResult
      return (threads as RawChannel[]).map((thread) => ({
        ...channelSummary(thread),
        locked: thread.thread_metadata?.locked ?? false,
        messageCount: thread.message_count,
      }))
    },
  }),
  discordTool({
    name: 'create_thread',
    description:
      'Create a thread in a text/announcement channel, optionally attached to an existing message.',
    params: z.object({
      channelId: snowflake('Channel'),
      name: z.string().min(1).max(100),
      messageId: snowflake('Message to start the thread from').optional(),
      private: z.boolean().default(false),
    }),
    run: async ({ channelId, name, messageId, private: isPrivate }, ctx) => {
      const channel = await fetchChannel(ctx, channelId)
      if (
        channel.type !== ChannelType.GuildText &&
        channel.type !== ChannelType.GuildAnnouncement
      ) {
        throw new Error(
          'Threads can only be created in text or announcement channels',
        )
      }
      const thread = (await ctx.rest.post(
        Routes.threads(channelId, messageId),
        {
          body: messageId
            ? { name }
            : {
                name,
                type: isPrivate
                  ? ChannelType.PrivateThread
                  : ChannelType.PublicThread,
              },
          reason: ctx.reason,
        },
      )) as RawChannel
      return channelSummary(thread)
    },
  }),
]
