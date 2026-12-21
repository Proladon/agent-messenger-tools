import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { defineTool, toJsonSchema } from '@agent-messenger-tools/core'
import { fieldsOf, run, toParams, type CliIo, type Platform } from '../src/index.js'

const params = z.object({
  channelId: z.string(),
  count: z.number().int().default(1),
  topic: z.string().nullable().optional(),
  allow: z.array(z.enum(['A', 'B'])).default([]),
  pinned: z.boolean().default(true),
})

describe('schema → flags', () => {
  const fields = fieldsOf(toJsonSchema(params))

  it('derives kebab flags and kinds', () => {
    expect(
      fields.map(({ flag, kind, required, nullable }) => ({ flag, kind, required, nullable })),
    ).toEqual([
      { flag: 'channel-id', kind: 'string', required: true, nullable: false },
      { flag: 'count', kind: 'number', required: false, nullable: false },
      { flag: 'topic', kind: 'string', required: false, nullable: true },
      { flag: 'allow', kind: 'array', required: false, nullable: false },
      { flag: 'pinned', kind: 'boolean', required: false, nullable: false },
    ])
  })

  it('coerces values back into params', () => {
    expect(
      toParams(fields, {
        'channel-id': '123',
        count: '5',
        topic: 'null',
        allow: ['A,B'],
        pinned: false,
      }),
    ).toEqual({ channelId: '123', count: 5, topic: null, allow: ['A', 'B'], pinned: false })
  })
})

const fakeIo = (overrides: Partial<CliIo> = {}) => {
  const out: string[] = []
  const err: string[] = []
  const runTool = vi.fn(async (input: unknown) => input)
  const platform: Platform = {
    description: 'fake',
    credentialsHelp: '',
    createContext: () => ({}),
    tools: [
      defineTool({
        name: 'delete_thing',
        description: 'Delete a thing',
        params: z.object({ id: z.string(), hard: z.boolean().default(false) }),
        confirm: ({ id }) => `delete ${id}`,
        run: runTool,
      }),
    ],
  }
  const io: CliIo = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    env: { AMT_CONFIG: 'does-not-exist.json' },
    isTTY: false,
    ask: vi.fn(async () => 'y'),
    platforms: { fake: platform },
    ...overrides,
  }
  return { io, out, err, runTool }
}

describe('run', () => {
  it('refuses destructive commands off a TTY without --yes', async () => {
    const { io, err, runTool } = fakeIo()
    expect(await run(['fake', 'delete-thing', '--id', 'x'], io)).toBe(2)
    expect(runTool).not.toHaveBeenCalled()
    expect(err.join('\n')).toContain('--yes')
  })

  it('runs with --yes and prints JSON', async () => {
    const { io, out, runTool } = fakeIo()
    expect(await run(['fake', 'delete-thing', '--id', 'x', '--yes'], io)).toBe(0)
    expect(runTool).toHaveBeenCalledWith({ id: 'x', hard: false }, {})
    expect(JSON.parse(out[0]!)).toEqual({ id: 'x', hard: false })
  })

  it('asks on a TTY', async () => {
    const { io, runTool } = fakeIo({ isTTY: true })
    expect(await run(['fake', 'delete_thing', '--id', 'x', '--hard'], io)).toBe(0)
    expect(io.ask).toHaveBeenCalledWith(expect.stringContaining('delete x'))
    expect(runTool).toHaveBeenCalledWith({ id: 'x', hard: true }, {})
  })

  it('reports invalid options without running', async () => {
    const { io, err, runTool } = fakeIo()
    expect(await run(['fake', 'delete-thing', '--yes'], io)).toBe(1)
    expect(err[0]).toContain('Invalid options')
    expect(runTool).not.toHaveBeenCalled()
  })

  it('rejects unknown flags', async () => {
    const { io } = fakeIo()
    expect(await run(['fake', 'delete-thing', '--nope'], io)).toBe(1)
  })

  it('prints per-command help from the schema', async () => {
    const { io, out } = fakeIo()
    expect(await run(['fake', 'delete-thing', '--help'], io)).toBe(0)
    expect(out[0]).toContain('--id <string>')
    expect(out[0]).toContain('--yes')
  })
})
