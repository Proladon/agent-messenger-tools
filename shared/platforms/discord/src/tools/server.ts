import {
  AuditLogEvent,
  Routes,
  type APIAuditLog,
  type APIGuild,
} from 'discord-api-types/v10'
import { z } from 'zod'
import { discordTool } from '../context.js'
import { snowflake, snowflakeDate } from '../shared.js'

const auditLogEventName = z.enum(
  Object.keys(AuditLogEvent).filter((key) => Number.isNaN(Number(key))) as [
    string,
    ...string[],
  ],
)

export const serverTools = [
  discordTool({
    name: 'get_server_info',
    description:
      'Get basic information about this Discord server (name, owner, approximate member count, boosts, system channels, features).',
    params: z.object({}),
    run: async (_params, { rest, guildId }) => {
      const guild = (await rest.get(Routes.guild(guildId), {
        query: new URLSearchParams({ with_counts: 'true' }),
      })) as APIGuild
      return {
        id: guild.id,
        name: guild.name,
        description: guild.description,
        ownerId: guild.owner_id,
        memberCount: guild.approximate_member_count ?? null,
        onlineCount: guild.approximate_presence_count ?? null,
        createdAt: snowflakeDate(guild.id).toISOString(),
        premiumTier: guild.premium_tier,
        boostCount: guild.premium_subscription_count ?? 0,
        verificationLevel: guild.verification_level,
        systemChannelId: guild.system_channel_id,
        rulesChannelId: guild.rules_channel_id,
        afkChannelId: guild.afk_channel_id,
        features: guild.features,
      }
    },
  }),
  discordTool({
    name: 'edit_server',
    description: "Change the server's name or description.",
    params: z.object({
      name: z.string().min(2).max(100).optional(),
      description: z.string().max(120).nullable().optional(),
    }),
    run: async (params, { rest, guildId, reason }) => {
      const edited = (await rest.patch(Routes.guild(guildId), {
        body: params,
        reason,
      })) as APIGuild
      return { name: edited.name, description: edited.description }
    },
  }),
  discordTool({
    name: 'get_audit_log',
    description:
      "Read the server's audit log, newest first. Optionally filter by the user who performed the action or by action type.",
    params: z.object({
      limit: z.number().int().min(1).max(100).default(20),
      userId: snowflake('Acting user').optional(),
      type: auditLogEventName
        .optional()
        .describe('Audit log action type, e.g. MemberBanAdd, ChannelDelete'),
    }),
    run: async ({ limit, userId, type }, { rest, guildId }) => {
      const query = new URLSearchParams({ limit: String(limit) })
      if (userId) query.set('user_id', userId)
      if (type) {
        query.set(
          'action_type',
          String(AuditLogEvent[type as keyof typeof AuditLogEvent]),
        )
      }
      const log = (await rest.get(Routes.guildAuditLog(guildId), {
        query,
      })) as APIAuditLog
      return log.audit_log_entries.map((entry) => ({
        id: entry.id,
        action: AuditLogEvent[entry.action_type],
        executorId: entry.user_id,
        targetId: entry.target_id,
        reason: entry.reason ?? null,
        changes: entry.changes ?? [],
        createdAt: snowflakeDate(entry.id).toISOString(),
      }))
    },
  }),
]
