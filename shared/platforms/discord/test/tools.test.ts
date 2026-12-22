import { OverwriteType, PermissionFlagsBits } from 'discord-api-types/v10'
import { describe, expect, it, vi } from 'vitest'
import {
  bitsToPermissions,
  discordTools,
  type DiscordContext,
  type DiscordRest,
} from '@agent-messenger-tools/discord'
import { reactionEmoji } from '../src/tools/messages.js'

const GUILD_ID = '100000000000000001'
const CHANNEL_ID = '200000000000000002'
const ROLE_ID = '300000000000000003'

const stubRest = (routes: Record<string, unknown> = {}) => {
  const get = vi.fn(async (route: string) => {
    if (route in routes) return routes[route]
    throw Object.assign(new Error('Unknown'), { status: 404 })
  })
  return {
    get,
    post: vi.fn(async () => ({})),
    put: vi.fn(async () => ({})),
    patch: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } satisfies Record<keyof DiscordRest, unknown>
}

const contextWith = (rest: ReturnType<typeof stubRest>): DiscordContext => ({
  rest: rest as unknown as DiscordRest,
  guildId: GUILD_ID,
  reason: 'test',
})

const offline = contextWith(stubRest())

const find = (name: string) => {
  const tool = discordTools.find((entry) => entry.name === name)
  if (!tool) throw new Error(`no tool ${name}`)
  return tool
}

const textChannel = {
  id: CHANNEL_ID,
  type: 0,
  guild_id: GUILD_ID,
  name: 'general',
  permission_overwrites: [] as unknown[],
}

describe('discord tools', () => {
  it('ports all 43 tools with unique names', () => {
    const names = discordTools.map((tool) => tool.name)
    expect(names).toHaveLength(43)
    expect(new Set(names).size).toBe(names.length)
  })

  it.each([
    ['delete_channel', { channelId: CHANNEL_ID }],
    ['delete_role', { roleId: ROLE_ID }],
    ['kick_member', { memberId: CHANNEL_ID }],
    ['ban_user', { userId: CHANNEL_ID }],
    ['bulk_delete_messages', { channelId: CHANNEL_ID, count: 10 }],
    ['delete_emoji', { emojiId: CHANNEL_ID }],
    ['delete_scheduled_event', { eventId: CHANNEL_ID }],
  ])('%s asks for confirmation, falling back to IDs', async (name, params) => {
    const tool = find(name)
    const summary = await tool.confirm?.(tool.params.parse(params), offline)
    expect(summary).toEqual(expect.stringContaining(Object.values(params)[0] as string))
  })

  it('only asks to confirm messages that ping everyone', async () => {
    const send = find('send_message')
    const params = (mentions?: string) =>
      send.params.parse({ channelId: CHANNEL_ID, content: 'hi', mentions })

    expect(await send.confirm?.(params(), offline)).toBe(false)
    expect(await send.confirm?.(params('everyone'), offline)).toBeTruthy()
  })

  it('names things in confirmations when Discord knows them', async () => {
    const ctx = contextWith(
      stubRest({ [`/channels/${CHANNEL_ID}`]: textChannel }),
    )
    const tool = find('delete_channel')
    expect(await tool.confirm?.({ channelId: CHANNEL_ID }, ctx)).toBe(
      '刪除頻道 #general（訊息無法復原）',
    )
  })

  it('rejects channels from other servers', async () => {
    const ctx = contextWith(
      stubRest({
        [`/channels/${CHANNEL_ID}`]: { ...textChannel, guild_id: '999999999999999999' },
      }),
    )
    await expect(
      find('delete_channel').run({ channelId: CHANNEL_ID }, ctx),
    ).rejects.toThrow('not found')
    expect(ctx.rest.delete).not.toHaveBeenCalled()
  })

  it('merges permission overwrites instead of replacing them', async () => {
    const existing = {
      id: ROLE_ID,
      type: OverwriteType.Role,
      allow: String(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.AddReactions),
      deny: String(PermissionFlagsBits.SendMessages),
    }
    const rest = stubRest({
      [`/channels/${CHANNEL_ID}`]: { ...textChannel, permission_overwrites: [existing] },
    })
    const tool = find('set_channel_permissions')
    await tool.run(
      tool.params.parse({
        channelId: CHANNEL_ID,
        targetId: ROLE_ID,
        targetType: 'role',
        allow: ['SendMessages'],
        reset: ['AddReactions'],
      }),
      contextWith(rest),
    )

    const [route, options] = rest.put.mock.calls[0] as unknown as [
      string,
      { body: { allow: string; deny: string; type: number }; reason: string },
    ]
    expect(route).toBe(`/channels/${CHANNEL_ID}/permissions/${ROLE_ID}`)
    expect(options.reason).toBe('test')
    expect(bitsToPermissions(options.body.allow).sort()).toEqual(
      ['SendMessages', 'ViewChannel'].sort(),
    )
    expect(options.body.deny).toBe('0')
  })

  describe('read_messages', () => {
    const at = (time: string) => BigInt(Date.parse(time) - 1_420_070_400_000) << 22n
    const START = Date.parse('2026-12-20T00:00:00Z')
    // One message a minute, for 500 minutes.
    const history = Array.from({ length: 500 }, (_, i) => ({
      id: String(at(new Date(START + i * 60_000).toISOString()) + 5n),
      author: { id: '1', username: 'a' },
      content: String(i),
      attachments: [],
      embeds: [],
    }))
    // Behaves like Discord: one cursor, max 100, newest first.
    const read = async (params: object) => {
      const rest = stubRest()
      const pages: URLSearchParams[] = []
      rest.get.mockImplementation((async (route: string, options?: { query: URLSearchParams }) => {
        if (route === `/channels/${CHANNEL_ID}`) return textChannel
        const query = options!.query
        pages.push(query)
        const [before, after] = [query.get('before'), query.get('after')]
        const limit = Number(query.get('limit'))
        if (limit > 100 || (before && after)) throw new Error('bad request')
        if (after) {
          return history.filter(({ id }) => BigInt(id) > BigInt(after)).slice(0, limit).reverse()
        }
        return history
          .filter(({ id }) => !before || BigInt(id) < BigInt(before))
          .slice(-limit)
          .reverse()
      }) as never)
      const tool = find('read_messages')
      const result = (await tool.run(
        tool.params.parse({ channelId: CHANNEL_ID, ...params }),
        contextWith(rest),
      )) as { hasMore: boolean; messages: { content: string }[] }
      const contents = result.messages.map(({ content }) => Number(content))
      return {
        count: contents.length,
        newest: contents[0],
        oldest: contents.at(-1),
        hasMore: result.hasMore,
        requests: pages.length,
      }
    }

    it.each([
      ['the latest by default', {}, [30, 499, 470, true]],
      [
        'a whole range across pages, since inclusive and until exclusive',
        { since: '2026-12-20T08:10+08:00', until: '2026-12-20T04:10:00Z', limit: 1000 },
        [240, 249, 10, false],
      ],
      ['the newest part of a range over the limit', { since: '2026-12-20T01:00:00Z', limit: 100 }, [100, 499, 400, true]],
      ['up to a time', { until: '2026-12-20T00:05:00Z' }, [5, 4, 0, false]],
      ['everything when the limit equals the count', { limit: 500 }, [500, 499, 0, false]],
      ['forward from after alone', { after: history[9]!.id, limit: 150 }, [150, 159, 10, true]],
      [
        'the tighter of time and ID bounds',
        { since: '2026-12-20T00:00:00Z', after: history[9]!.id, before: history[20]!.id },
        [10, 19, 10, false],
      ],
      ['nothing in an empty range', { since: '2027-01-01T00:00:00Z' }, [0, undefined, undefined, false]],
      ['from before Discord existed', { since: '2000-01-01T00:00:00Z', limit: 1 }, [1, 499, 499, true]],
    ])('reads %s', async (_name, params, [count, newest, oldest, hasMore]) => {
      expect(await read(params)).toMatchObject({ count, newest, oldest, hasMore })
    })

    it('stops paging once past the start', async () => {
      expect((await read({ since: '2026-12-20T08:00:00Z', limit: 1000 })).requests).toBe(1)
    })

    it('rejects reversed ranges and malformed times', async () => {
      await expect(
        read({ since: '2026-12-21T00:00:00Z', until: '2026-12-20T00:00:00Z' }),
      ).rejects.toThrow('earlier')
      for (const since of ['2026-12-20T00:00:00', '2026-12-20', '2026-02-30T00:00Z']) {
        await expect(read({ since })).rejects.toThrow('ISO 8601')
      }
    })
  })

  it('bulk delete skips old messages and uses single delete for one', async () => {
    const fresh = String((BigInt(Date.now() - 1_420_070_400_000) << 22n))
    const rest = stubRest({
      [`/channels/${CHANNEL_ID}`]: textChannel,
      [`/channels/${CHANNEL_ID}/messages`]: [
        { id: fresh, author: { id: '1' } },
        // Discord's first day: far older than 14 days.
        { id: '4194304', author: { id: '1' } },
      ],
    })
    const tool = find('bulk_delete_messages')
    const result = await tool.run(
      tool.params.parse({ channelId: CHANNEL_ID, count: 2 }),
      contextWith(rest),
    )
    expect(result).toEqual({ deletedCount: 1 })
    expect(rest.post).not.toHaveBeenCalled()
    expect(rest.delete).toHaveBeenCalledWith(
      `/channels/${CHANNEL_ID}/messages/${fresh}`,
      { reason: 'test' },
    )
  })

  it('keeps role member counts from the REST endpoint', async () => {
    const role = {
      id: ROLE_ID,
      name: 'mod',
      color: 0xff8800,
      position: 1,
      hoist: false,
      mentionable: false,
      managed: false,
      permissions: String(PermissionFlagsBits.KickMembers),
    }
    const rest = stubRest({
      [`/guilds/${GUILD_ID}/roles`]: [role],
      [`/guilds/${GUILD_ID}/roles/member-counts`]: { [ROLE_ID]: 7 },
    })
    expect(await find('list_roles').run({}, contextWith(rest))).toEqual([
      expect.objectContaining({
        color: '#ff8800',
        memberCount: 7,
        permissions: ['KickMembers'],
      }),
    ])
  })

  it('encodes reaction emojis for the route', () => {
    expect(reactionEmoji('👍')).toBe(encodeURIComponent('👍'))
    expect(reactionEmoji('<:party:123456789012345678>')).toBe(
      encodeURIComponent('party:123456789012345678'),
    )
    expect(reactionEmoji('<a:spin:123456789012345678>')).toBe(
      encodeURIComponent('spin:123456789012345678'),
    )
  })
})
