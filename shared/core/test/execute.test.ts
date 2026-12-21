import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  DECLINED_MESSAGE,
  defineTool,
  executeTool,
  serializeResult,
  toJsonSchema,
} from '@agent-messenger-tools/core'

const ctx = { who: 'test' }

describe('executeTool', () => {
  const run = vi.fn(async (params: { count: number }) => params)
  const danger = defineTool({
    name: 'danger',
    description: 'test',
    params: z.object({ count: z.number().default(3) }),
    confirm: async ({ count }) => `do it ${count} times`,
    run,
  })
  const safe = defineTool({
    name: 'safe',
    description: 'test',
    params: z.object({ ok: z.boolean().default(true) }),
    run: async () => undefined,
  })

  beforeEach(() => run.mockClear())

  it('declines confirmable calls when no hook is given', async () => {
    const outcome = await executeTool(danger, {}, ctx)
    expect(outcome).toMatchObject({ status: 'declined', text: DECLINED_MESSAGE })
    expect(run).not.toHaveBeenCalled()
  })

  it('does not run when the hook declines', async () => {
    const confirm = vi.fn(async () => false)
    const onEvent = vi.fn()
    const outcome = await executeTool(danger, {}, ctx, { confirm, onEvent })

    expect(confirm).toHaveBeenCalledWith('do it 3 times', {
      tool: 'danger',
      params: { count: 3 },
    })
    expect(run).not.toHaveBeenCalled()
    expect(outcome.text).toContain('declined')
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'declined', summary: 'do it 3 times' }),
    )
  })

  it('runs with defaults applied once confirmed', async () => {
    const outcome = await executeTool(danger, {}, ctx, { confirm: () => true })
    expect(run).toHaveBeenCalledWith({ count: 3 }, ctx)
    expect(outcome).toMatchObject({ status: 'ok', text: '{"count":3}' })
  })

  it('skips the hook when approval came from elsewhere', async () => {
    const confirm = vi.fn(() => false)
    await executeTool(danger, { count: 1 }, ctx, { confirm, skipConfirm: true })
    expect(confirm).not.toHaveBeenCalled()
    expect(run).toHaveBeenCalledWith({ count: 1 }, ctx)
  })

  it('runs tools without confirm directly and reports undefined as ok', async () => {
    const outcome = await executeTool(safe, undefined, ctx)
    expect(outcome.text).toBe('{"ok":true}')
  })

  it('rejects invalid params before confirming', async () => {
    const confirm = vi.fn(() => true)
    await expect(
      executeTool(danger, { count: 'x' }, ctx, { confirm }),
    ).rejects.toThrow()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('rethrows run errors and reports them', async () => {
    const onEvent = vi.fn()
    const failing = defineTool({
      name: 'failing',
      description: 'test',
      params: z.object({}),
      run: async () => {
        throw new Error('boom')
      },
    })
    await expect(executeTool(failing, {}, ctx, { onEvent })).rejects.toThrow('boom')
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'failed', tool: 'failing' }),
    )
  })
})

describe('helpers', () => {
  it('truncates long results', () => {
    const text = serializeResult('x'.repeat(50), 10)
    expect(text).toBe(`"${'x'.repeat(9)}… (truncated)`)
  })

  it('emits input JSON schema without $schema, defaults optional', () => {
    const schema = toJsonSchema(
      z.object({ id: z.string(), limit: z.number().default(5) }),
    )
    expect(schema).not.toHaveProperty('$schema')
    expect(schema).toMatchObject({ type: 'object', required: ['id'] })
  })
})
