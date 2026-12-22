import { describe, expect, it, vi } from 'vitest'
import {
  discordNameResolver,
  discordTools,
  resolveGuildId,
  type DiscordContext,
  type DiscordRest,
} from '@agent-messenger-tools/discord'

const G = '/guilds/1'
const user = (id: string, username: string, global_name: string | null = null) => ({
  id,
  username,
  global_name,
})

const members = [
  { user: user('30', 'alice', 'Alice W'), nick: null },
  { user: user('31', 'alice2'), nick: 'Boss' },
  { user: user('32', 'mallory'), nick: 'alice2' },
]

const routes: Record<string, unknown> = {
  [`${G}/channels`]: [
    { id: '10', type: 0, name: 'general' },
    { id: '11', type: 2, name: 'General' },
    { id: '12', type: 0, name: 'dup' },
    { id: '13', type: 4, name: 'dup' },
  ],
  [`${G}/threads/active`]: { threads: [{ id: '14', type: 11, name: 'thread' }] },
  [`${G}/roles`]: [
    { id: '20', name: 'Mod' },
    { id: '21', name: 'alice' },
  ],
  [`${G}/bans`]: [{ user: user('40', 'spammer') }],
  [`${G}/emojis`]: [{ id: '50', name: 'party' }],
  [`${G}/scheduled-events`]: [{ id: '60', name: 'Game night' }],
}

const rest = {
  get: vi.fn(async (route: string, options?: { query?: URLSearchParams }) => {
    if (route === `${G}/members/search`) {
      // Like Discord: a prefix match on username and nickname only.
      const query = options!.query!.get('query')!
      return members.filter(({ user: { username }, nick }) =>
        [username, nick].some((value) => value?.startsWith(query)),
      )
    }
    if (route in routes) return routes[route]
    throw new Error(`unexpected route ${route}`)
  }),
} as unknown as DiscordRest
const ctx: DiscordContext = { rest, guildId: '1' }

const resolve = async (tool: string, param: string, name: string, params = {}) =>
  discordNameResolver(tool, param)!(ctx, name, params)

describe('discordNameResolver', () => {
  it.each([
    ['read_messages', 'channelId', 'general', '10'],
    ['read_messages', 'channelId', 'General', '11'],
    ['read_messages', 'channelId', 'thread', '14'],
    ['edit_channel', 'parentId', 'dup', '13'],
    ['edit_role', 'roleId', 'Mod', '20'],
    ['get_member', 'memberId', 'alice', '30'],
    ['ban_user', 'userId', 'Boss', '31'],
    ['unban_user', 'userId', 'spammer', '40'],
    ['delete_emoji', 'emojiId', 'party', '50'],
    ['delete_scheduled_event', 'eventId', 'Game night', '60'],
  ])('%s %s %s → %s', async (tool, param, name, id) => {
    expect(await resolve(tool, param, name)).toBe(id)
  })

  it('looks for permission targets by type', async () => {
    const target = (params?: object) =>
      resolve('set_channel_permissions', 'targetId', 'alice', params)
    expect(await target({ targetType: 'role' })).toBe('21')
    expect(await target({ targetType: 'member' })).toBe('30')
    await expect(target()).rejects.toThrow('2 matches')
  })

  it('lists the candidates of an ambiguous name', async () => {
    await expect(resolve('delete_channel', 'channelId', 'dup')).rejects.toThrow(
      /12 {2}dup \(GuildText\)\n {2}13 {2}dup \(GuildCategory\)/,
    )
    // Someone's nickname must not hijack another member's username.
    await expect(resolve('kick_member', 'memberId', 'alice2')).rejects.toThrow('2 matches')
  })

  it('rejects unknown and partial names', async () => {
    await expect(resolve('get_channel', 'channelId', 'gen')).rejects.toThrow('No channel')
  })

  it('pages through bans', async () => {
    const page = Array.from({ length: 1000 }, (_, i) => ({ user: user(`${i}`, `u${i}`) }))
    const get = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce(routes[`${G}/bans`])
    const paged = { rest: { get } as unknown as DiscordRest, guildId: '1' }
    expect(await discordNameResolver('unban_user', 'userId')!(paged, 'spammer', {})).toBe('40')
    expect(get.mock.calls[1]![1].query.get('after')).toBe('999')
  })

  it('covers every ID param except messages', () => {
    const missing = discordTools.flatMap((tool) =>
      Object.keys(tool.params.shape)
        .filter((key) => key.endsWith('Id') && !discordNameResolver(tool.name, key))
        .map((key) => key),
    )
    expect([...new Set(missing)].sort()).toEqual(['messageId', 'replyToMessageId'])
  })
})

describe('resolveGuildId', () => {
  it('passes IDs through and looks names up', async () => {
    const get = vi.fn(async () => [{ id: '7', name: 'My Server' }])
    const stub = { get } as unknown as DiscordRest
    expect(await resolveGuildId(stub, '100000000000000001')).toBe('100000000000000001')
    expect(get).not.toHaveBeenCalled()
    expect(await resolveGuildId(stub, 'My Server')).toBe('7')
    await expect(resolveGuildId(stub, 'nope')).rejects.toThrow('No server')
  })
})
