// Ported from sz-backend's bot-agent-tools.test.ts: the confirm hook is
// injected instead of mocking the Discord button module.
import { validateToolArguments } from '@earendil-works/pi-ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { defineTool } from '@agent-messenger-tools/core'
import { discordTools, type DiscordContext } from '@agent-messenger-tools/discord'
import { toAgentTool, toAgentTools } from '@agent-messenger-tools/pi'

const offline = async () => {
  throw Object.assign(new Error('offline'), { status: 404 })
}
const ctx: DiscordContext = {
  rest: { get: offline, post: offline, put: offline, patch: offline, delete: offline } as never,
  guildId: '100000000000000001',
  reason: 'test',
}

const CHANNEL_ID = '200000000000000002'

describe('pi adapter', () => {
  const confirm = vi.fn<(summary: string) => Promise<boolean>>()
  beforeEach(() => confirm.mockReset())

  it('has unique names and object schemas pi accepts', () => {
    const tools = toAgentTools(discordTools, ctx, { confirm })
    expect(new Set(tools.map((tool) => tool.name)).size).toBe(tools.length)

    for (const tool of tools) {
      expect(tool.parameters).toMatchObject({ type: 'object' })
      expect(tool.parameters).not.toHaveProperty('$schema')
    }
  })

  it('validates arguments through the generated JSON schema', () => {
    const deleteChannel = toAgentTool(
      discordTools.find((tool) => tool.name === 'delete_channel')!,
      ctx,
    )
    const call = (args: Record<string, string>) => ({
      type: 'toolCall' as const,
      id: 'call',
      name: 'delete_channel',
      arguments: args,
    })

    expect(
      validateToolArguments(deleteChannel, call({ channelId: CHANNEL_ID })),
    ).toEqual({ channelId: CHANNEL_ID })
    expect(() =>
      validateToolArguments(deleteChannel, call({ channelId: 'general' })),
    ).toThrow()
  })

  it('passes the summary of a destructive Discord tool to the hook', async () => {
    confirm.mockResolvedValue(false)
    const tool = toAgentTool(
      discordTools.find((entry) => entry.name === 'delete_channel')!,
      ctx,
      { confirm },
    )
    const result = await tool.execute('call', { channelId: CHANNEL_ID })

    expect(confirm).toHaveBeenCalledWith(
      `刪除頻道 ${CHANNEL_ID}（訊息無法復原）`,
      expect.objectContaining({ tool: 'delete_channel' }),
    )
    expect(result.content[0]).toMatchObject({
      text: expect.stringContaining('declined'),
    })
  })

  describe('execute', () => {
    const run = vi.fn(async (params: { count: number }) => params)
    const tool = defineTool({
      name: 'danger',
      description: 'test',
      params: z.object({ count: z.number().default(3) }),
      confirm: () => 'do it',
      run,
    })

    beforeEach(() => run.mockClear())

    it('does not run when the invoker declines', async () => {
      confirm.mockResolvedValue(false)
      const result = await toAgentTool(tool, ctx, { confirm }).execute('call', {})

      expect(run).not.toHaveBeenCalled()
      expect(result.content[0]).toMatchObject({
        text: expect.stringContaining('declined'),
      })
    })

    it('runs with defaults applied once confirmed', async () => {
      confirm.mockResolvedValue(true)
      const result = await toAgentTool(tool, ctx, { confirm }).execute('call', {})

      expect(run).toHaveBeenCalledWith({ count: 3 }, ctx)
      expect(result.content[0]).toMatchObject({ text: '{"count":3}' })
    })

    it('sets the execution mode only when asked', () => {
      expect(toAgentTool(tool, ctx)).not.toHaveProperty('executionMode')
      expect(
        toAgentTool(tool, ctx, { executionMode: 'sequential' }).executionMode,
      ).toBe('sequential')
    })
  })
})
