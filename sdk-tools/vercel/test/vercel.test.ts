import type { ToolExecutionOptions } from 'ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { defineTool } from '@agent-messenger-tools/core'
import { discordTools, type DiscordContext } from '@agent-messenger-tools/discord'
import { approvalSummary, toAiTool, toAiTools } from '@agent-messenger-tools/vercel'

const ctx = { user: 'test' }
const options = {
  toolCallId: 'call',
  messages: [],
  context: {},
} as unknown as ToolExecutionOptions<unknown>

const run = vi.fn(async (params: { count: number }) => params)
const danger = defineTool({
  name: 'danger',
  description: 'test',
  params: z.object({ count: z.number().default(3) }),
  confirm: ({ count }) => count > 1 && `do it ${count} times`,
  run,
})
const safe = defineTool({
  name: 'safe',
  description: 'test',
  params: z.object({}),
  run: async () => ({ ok: 1 }),
})

describe('vercel adapter', () => {
  beforeEach(() => run.mockClear())

  it('builds a tool set keyed by name', () => {
    const tools = toAiTools(discordTools, {} as DiscordContext)
    expect(Object.keys(tools)).toHaveLength(discordTools.length)
    expect(tools.delete_channel?.needsApproval).toBeTypeOf('function')
    expect(tools.list_channels?.needsApproval).toBeUndefined()
  })

  it('maps confirm to needsApproval per call', async () => {
    const tool = toAiTool(danger, ctx)
    const needsApproval = tool.needsApproval as (
      input: unknown,
      options: unknown,
    ) => Promise<boolean>

    expect(await needsApproval({ count: 1 }, options)).toBe(false)
    expect(await needsApproval({}, options)).toBe(true)
    expect(await approvalSummary(danger, {}, ctx)).toBe('do it 3 times')
  })

  it('runs approved calls without asking again', async () => {
    const confirm = vi.fn(() => false)
    const tool = toAiTool(danger, ctx, { confirm })
    expect(await tool.execute?.({ count: 2 }, options)).toBe('{"count":2}')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks the hook in hook mode', async () => {
    const confirm = vi.fn(async () => false)
    const tool = toAiTool(danger, ctx, { approval: 'hook', confirm })

    expect(tool.needsApproval).toBeUndefined()
    expect(await tool.execute?.({}, options)).toContain('declined')
    expect(confirm).toHaveBeenCalledWith('do it 3 times', {
      tool: 'danger',
      params: { count: 3 },
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('leaves tools without confirm alone', async () => {
    const tool = toAiTool(safe, ctx)
    expect(tool.needsApproval).toBeUndefined()
    expect(await tool.execute?.({}, options)).toBe('{"ok":1}')
  })
})
