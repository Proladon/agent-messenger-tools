import { Routes, type APIRole } from 'discord-api-types/v10'
import { z } from 'zod'
import { discordTool, type DiscordContext } from '../context.js'
import {
  fetchMember,
  fetchRole,
  fetchRoleMemberCounts,
  fetchRoles,
  hexToColor,
  labelOr,
  permissionName,
  permissionsToBits,
  roleSummary,
  snowflake,
} from '../shared.js'

const roleFields = {
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .describe('Hex color like #ff8800'),
  hoist: z.boolean().optional().describe('Show members separately'),
  mentionable: z.boolean().optional(),
  permissions: z
    .array(permissionName)
    .optional()
    .describe('Full permission list; replaces the current one'),
}

type RoleFields = {
  name?: string
  color?: string
  hoist?: boolean
  mentionable?: boolean
  permissions?: z.infer<typeof permissionName>[]
}

const roleBody = ({ name, color, hoist, mentionable, permissions }: RoleFields) => ({
  name,
  colors: color ? { primary_color: hexToColor(color) } : undefined,
  hoist,
  mentionable,
  permissions: permissions ? permissionsToBits(permissions).toString() : undefined,
})

const roleMemberCount = async (ctx: DiscordContext, roleId: string) =>
  (await fetchRoleMemberCounts(ctx))?.[roleId] ?? null

export const roleTools = [
  discordTool({
    name: 'list_roles',
    description:
      'List every role with ID, color, position (higher = more power), member count and permissions.',
    params: z.object({}),
    run: async (_params, ctx) => {
      const [roles, counts] = await Promise.all([
        fetchRoles(ctx),
        fetchRoleMemberCounts(ctx),
      ])
      return roles
        .sort((a, b) => b.position - a.position)
        .map((role) => roleSummary(role, counts?.[role.id] ?? null))
    },
  }),
  discordTool({
    name: 'create_role',
    description: 'Create a role.',
    params: z.object({ name: z.string().min(1).max(100), ...roleFields }),
    run: async (params, { rest, guildId, reason }) => {
      const role = (await rest.post(Routes.guildRoles(guildId), {
        body: roleBody(params),
        reason,
      })) as APIRole
      return roleSummary(role)
    },
  }),
  discordTool({
    name: 'edit_role',
    description:
      "Change a role's name, color, display, permissions or position.",
    params: z.object({
      roleId: snowflake('Role'),
      name: z.string().min(1).max(100).optional(),
      position: z.number().int().min(1).optional(),
      ...roleFields,
    }),
    run: async ({ roleId, position, ...fields }, ctx) => {
      await fetchRole(ctx, roleId)
      // Positions have their own endpoint; the role PATCH ignores them.
      if (position !== undefined) {
        await ctx.rest.patch(Routes.guildRoles(ctx.guildId), {
          body: [{ id: roleId, position }],
          reason: ctx.reason,
        })
      }
      const body = roleBody(fields)
      const edited = Object.values(body).some((value) => value !== undefined)
        ? ((await ctx.rest.patch(Routes.guildRole(ctx.guildId, roleId), {
            body,
            reason: ctx.reason,
          })) as APIRole)
        : await fetchRole(ctx, roleId)
      return roleSummary(edited)
    },
  }),
  discordTool({
    name: 'delete_role',
    description: 'Delete a role. Irreversible: every member loses it.',
    params: z.object({ roleId: snowflake('Role') }),
    confirm: async ({ roleId }, ctx) => {
      const label = await labelOr(async () => {
        const role = await fetchRole(ctx, roleId)
        const count = await roleMemberCount(ctx, roleId)
        return `@${role.name}${count === null ? '' : `（${count} 人）`}`
      }, roleId)
      return `刪除身分組 ${label}`
    },
    run: async ({ roleId }, ctx) => {
      const role = await fetchRole(ctx, roleId)
      const summary = roleSummary(role)
      await ctx.rest.delete(Routes.guildRole(ctx.guildId, roleId), {
        reason: ctx.reason,
      })
      return { deleted: summary }
    },
  }),
  discordTool({
    name: 'add_member_role',
    description: 'Give a role to a member.',
    params: z.object({
      memberId: snowflake('Member'),
      roleId: snowflake('Role'),
    }),
    run: async ({ memberId, roleId }, ctx) => {
      await fetchMember(ctx, memberId)
      await ctx.rest.put(Routes.guildMemberRole(ctx.guildId, memberId, roleId), {
        reason: ctx.reason,
      })
      return { memberId, added: roleId }
    },
  }),
  discordTool({
    name: 'remove_member_role',
    description: 'Take a role away from a member.',
    params: z.object({
      memberId: snowflake('Member'),
      roleId: snowflake('Role'),
    }),
    run: async ({ memberId, roleId }, ctx) => {
      await fetchMember(ctx, memberId)
      await ctx.rest.delete(
        Routes.guildMemberRole(ctx.guildId, memberId, roleId),
        { reason: ctx.reason },
      )
      return { memberId, removed: roleId }
    },
  }),
]
