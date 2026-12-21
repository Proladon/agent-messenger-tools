import {
  Routes,
  type APIBan,
  type APIGuildMember,
  type APIUser,
} from 'discord-api-types/v10'
import { z } from 'zod'
import { discordTool, type DiscordContext } from '../context.js'
import {
  fetchMember,
  labelOr,
  memberSummary,
  roleNames,
  snowflake,
} from '../shared.js'

const MAX_TIMEOUT_MINUTES = 28 * 24 * 60
const MEMBERS_PAGE = 1000

const memberLabel = (ctx: DiscordContext, userId: string) =>
  labelOr(async () => {
    const member = await fetchMember(ctx, userId).catch(async () => ({
      user: (await ctx.rest.get(Routes.user(userId))) as APIUser,
    }))
    return `${member.user.username}（${userId}）`
  }, userId)

// Requires the Server Members privileged intent in the Developer Portal.
const fetchAllMembers = async ({ rest, guildId }: DiscordContext) => {
  const all: APIGuildMember[] = []
  let after = '0'
  for (;;) {
    const page = (await rest.get(Routes.guildMembers(guildId), {
      query: new URLSearchParams({ limit: String(MEMBERS_PAGE), after }),
    })) as APIGuildMember[]
    all.push(...page)
    if (page.length < MEMBERS_PAGE) return all
    after = page.at(-1)!.user.id
  }
}

export const memberTools = [
  discordTool({
    name: 'search_members',
    description:
      'Find members whose username or nickname starts with the query.',
    params: z.object({
      query: z.string().min(1),
      limit: z.number().int().min(1).max(100).default(20),
    }),
    run: async ({ query, limit }, ctx) => {
      const [members, names] = await Promise.all([
        ctx.rest.get(Routes.guildMembersSearch(ctx.guildId), {
          query: new URLSearchParams({ query, limit: String(limit) }),
        }) as Promise<APIGuildMember[]>,
        roleNames(ctx),
      ])
      return members.map((member) => memberSummary(member, names))
    },
  }),
  discordTool({
    name: 'list_members',
    description:
      'List server members, optionally only those with a given role. Returns at most `limit` members plus the total count.',
    params: z.object({
      roleId: snowflake('Role to filter by').optional(),
      includeBots: z.boolean().default(true),
      limit: z.number().int().min(1).max(200).default(50),
    }),
    run: async ({ roleId, includeBots, limit }, ctx) => {
      const [all, names] = await Promise.all([
        fetchAllMembers(ctx),
        roleNames(ctx),
      ])
      const matched = all.filter(
        (member) =>
          (includeBots || !member.user.bot) &&
          (!roleId || member.roles.includes(roleId)),
      )
      return {
        total: matched.length,
        members: matched
          .slice(0, limit)
          .map((member) => memberSummary(member, names)),
      }
    },
  }),
  discordTool({
    name: 'get_member',
    description: "Get one member's roles, nickname, join date and timeout.",
    params: z.object({ memberId: snowflake('Member') }),
    run: async ({ memberId }, ctx) => {
      const [member, names] = await Promise.all([
        fetchMember(ctx, memberId),
        roleNames(ctx),
      ])
      return memberSummary(member, names)
    },
  }),
  discordTool({
    name: 'set_nickname',
    description: "Set a member's server nickname. null clears it.",
    params: z.object({
      memberId: snowflake('Member'),
      nickname: z.string().max(32).nullable(),
    }),
    run: async ({ memberId, nickname }, ctx) => {
      await ctx.rest.patch(Routes.guildMember(ctx.guildId, memberId), {
        body: { nick: nickname },
        reason: ctx.reason,
      })
      return { memberId, nickname }
    },
  }),
  discordTool({
    name: 'timeout_member',
    description:
      'Time out a member (they cannot talk or react) for some minutes, max 28 days. minutes 0 removes the timeout.',
    params: z.object({
      memberId: snowflake('Member'),
      minutes: z.number().int().min(0).max(MAX_TIMEOUT_MINUTES),
    }),
    run: async ({ memberId, minutes }, ctx) => {
      const until = minutes
        ? new Date(Date.now() + minutes * 60_000).toISOString()
        : null
      const member = (await ctx.rest.patch(
        Routes.guildMember(ctx.guildId, memberId),
        { body: { communication_disabled_until: until }, reason: ctx.reason },
      )) as APIGuildMember
      return {
        memberId,
        timeoutUntil: member.communication_disabled_until ?? null,
      }
    },
  }),
  discordTool({
    name: 'kick_member',
    description:
      'Kick a member from the server. They can rejoin with an invite.',
    params: z.object({ memberId: snowflake('Member') }),
    confirm: async ({ memberId }, ctx) =>
      `踢出成員 ${await memberLabel(ctx, memberId)}`,
    run: async ({ memberId }, ctx) => {
      await fetchMember(ctx, memberId)
      await ctx.rest.delete(Routes.guildMember(ctx.guildId, memberId), {
        reason: ctx.reason,
      })
      return { kicked: memberId }
    },
  }),
  discordTool({
    name: 'ban_user',
    description:
      'Ban a user (member or not) from the server, optionally deleting their recent messages.',
    params: z.object({
      userId: snowflake('User'),
      deleteMessageHours: z.number().int().min(0).max(168).default(0),
    }),
    confirm: async ({ userId, deleteMessageHours }, ctx) =>
      `封鎖使用者 ${await memberLabel(ctx, userId)}` +
      (deleteMessageHours ? `，並刪除其近 ${deleteMessageHours} 小時訊息` : ''),
    run: async ({ userId, deleteMessageHours }, ctx) => {
      await ctx.rest.put(Routes.guildBan(ctx.guildId, userId), {
        body: { delete_message_seconds: deleteMessageHours * 3600 },
        reason: ctx.reason,
      })
      return { banned: userId }
    },
  }),
  discordTool({
    name: 'unban_user',
    description: 'Lift a ban.',
    params: z.object({ userId: snowflake('User') }),
    run: async ({ userId }, ctx) => {
      await ctx.rest.delete(Routes.guildBan(ctx.guildId, userId), {
        reason: ctx.reason,
      })
      return { unbanned: userId }
    },
  }),
  discordTool({
    name: 'list_bans',
    description: 'List banned users and the ban reason.',
    params: z.object({
      limit: z.number().int().min(1).max(1000).default(100),
    }),
    run: async ({ limit }, { rest, guildId }) => {
      const bans = (await rest.get(Routes.guildBans(guildId), {
        query: new URLSearchParams({ limit: String(limit) }),
      })) as APIBan[]
      return bans.map((ban) => ({
        userId: ban.user.id,
        username: ban.user.username,
        reason: ban.reason,
      }))
    },
  }),
]
