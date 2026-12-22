import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { defineTool, toJsonSchema } from '@agent-messenger-tools/core'
import {
  credentialScope,
  fieldsOf,
  platforms,
  run,
  toParams,
  type CliIo,
  type Platform,
} from '../src/index.js'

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
    askSecret: vi.fn(async () => undefined),
    readStdin: vi.fn(async () => ''),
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

describe('login', () => {
  let dir: string
  let file: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amt-'))
    file = path.join(dir, 'nested', 'config.json')
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const setup = (overrides: Partial<CliIo> = {}) => {
    const verify = vi.fn(async (_token: string, _guild?: string) => ({
      account: { id: '1', username: 'bot' },
      guildId: _guild === 'My Server' ? '9' : _guild,
    }))
    const base = fakeIo({
      env: { AMT_CONFIG: file },
      readStdin: async () => 'secret\r\n',
      ...overrides,
    })
    base.io.platforms!.fake!.login = { tokenEnv: 'FAKE_TOKEN', guildEnv: 'FAKE_GUILD', verify }
    return { ...base, verify }
  }
  const seed = (content: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'))

  it('verifies and saves a piped token without printing it', async () => {
    const { io, out, err, verify } = setup()
    expect(await run(['fake', 'login', '--guild', '9'], io)).toBe(0)
    expect(verify).toHaveBeenCalledWith('secret', '9')
    expect(saved()).toEqual({ fake: { token: 'secret', guildId: '9' } })
    expect([...out, ...err].join()).not.toContain('secret')
  })

  it('saves the ID of a server given by name', async () => {
    const { io } = setup()
    expect(await run(['fake', 'login', '--guild', 'My Server'], io)).toBe(0)
    expect(saved().fake.guildId).toBe('9')
  })

  it('prompts on a TTY and keeps other settings', async () => {
    seed(JSON.stringify({ other: { token: 'o' }, fake: { token: 'old', guildId: '9' } }))
    const { io } = setup({ isTTY: true, askSecret: async () => 'new', ask: async () => '' })
    expect(await run(['fake', 'login'], io)).toBe(0)
    expect(saved()).toEqual({ other: { token: 'o' }, fake: { token: 'new', guildId: '9' } })
  })

  it('saves nothing when verification fails', async () => {
    const { io, err, verify } = setup()
    verify.mockRejectedValueOnce(new Error('rejected'))
    expect(await run(['fake', 'login'], io)).toBe(1)
    expect(err[0]).toContain('rejected')
    expect(fs.existsSync(file)).toBe(false)
  })

  it('rejects empty and malformed tokens', async () => {
    for (const token of [' \n', 'two words']) {
      const { io, err, verify } = setup({ readStdin: async () => token })
      expect(await run(['fake', 'login'], io)).toBe(1)
      expect(verify).not.toHaveBeenCalled()
      expect(err.join()).not.toContain('two words')
    }
  })

  it('returns 2 when cancelled', async () => {
    const { io, verify } = setup({ isTTY: true })
    expect(await run(['fake', 'login'], io)).toBe(2)
    expect(verify).not.toHaveBeenCalled()
  })

  it('saves nothing when cancelled at the server prompt', async () => {
    const { io, verify } = setup({
      isTTY: true,
      askSecret: async () => 'secret',
      ask: async () => undefined,
    })
    expect(await run(['fake', 'login'], io)).toBe(2)
    expect(verify).not.toHaveBeenCalled()
    expect(fs.existsSync(file)).toBe(false)
  })

  it('does not overwrite a broken config file', async () => {
    seed('{ nope')
    const { io } = setup()
    expect(await run(['fake', 'login'], io)).toBe(1)
    expect(fs.readFileSync(file, 'utf8')).toBe('{ nope')
  })

  it('warns when an env token overrides the saved one', async () => {
    const { io, err } = setup({ env: { AMT_CONFIG: file, FAKE_TOKEN: 'x' } })
    expect(await run(['fake', 'login'], io)).toBe(0)
    expect(err.join()).toContain('FAKE_TOKEN')
  })

  // Tokens "a…" and "b…" belong to two different bots; "revoked" to none.
  const twoBots = (overrides: Partial<CliIo> = {}) => {
    const base = setup(overrides)
    base.verify.mockImplementation(async (token, guild) => {
      if (token === 'revoked') throw new Error('rejected')
      return { account: { id: token[0]!, username: `bot-${token[0]}` }, guildId: guild }
    })
    return base
  }

  it('saves a named account next to the others', async () => {
    seed(JSON.stringify({ fake: { token: 'a1', guildId: '9', accounts: { x: { token: 'a2' } } } }))
    const { io, out } = twoBots({ readStdin: async () => 'b1' })
    expect(await run(['fake', 'login', '--account', 'work', '--guild', '7'], io)).toBe(0)
    expect(saved().fake).toEqual({
      token: 'a1',
      guildId: '9',
      accounts: { x: { token: 'a2' }, work: { token: 'b1', guildId: '7' } },
    })
    expect(JSON.parse(out[0]!)).toMatchObject({ savedAs: 'work', account: { username: 'bot-b' } })
  })

  it('keeps named accounts when the default logs in again', async () => {
    const accounts = { work: { token: 'b1' } }
    seed(JSON.stringify({ fake: { token: 'a1', guildId: '9', accounts } }))
    const { io } = twoBots({ readStdin: async () => 'a2' })
    expect(await run(['fake', 'login'], io)).toBe(0)
    expect(saved().fake).toEqual({ token: 'a2', guildId: '9', accounts })
  })

  it('does not replace a different working bot unasked', async () => {
    const before = { fake: { token: 'a1', accounts: { work: { token: 'a1' } } } }
    for (const args of [[], ['--account', 'work']]) {
      seed(JSON.stringify(before))
      const { io, err } = twoBots({ readStdin: async () => 'b1' })
      expect(await run(['fake', 'login', ...args], io)).toBe(2)
      expect(err.join()).toContain('bot-a')
      expect(err.join()).toContain('--account')
      expect(saved()).toEqual(before)
    }
    const tty = twoBots({
      isTTY: true,
      askSecret: async () => 'b1',
      ask: async (question) => (question.includes('Replace') ? 'n' : ''),
    })
    expect(await run(['fake', 'login'], tty.io)).toBe(2)
    expect(saved()).toEqual(before)
  })

  it('replaces a different bot with --yes, or a dead token right away', async () => {
    for (const [token, args] of [['a1', ['--yes']], ['revoked', []]] as const) {
      seed(JSON.stringify({ fake: { token } }))
      const { io } = twoBots({ readStdin: async () => 'b1' })
      expect(await run(['fake', 'login', ...args], io)).toBe(0)
      expect(saved().fake.token).toBe('b1')
    }
  })

  it('keeps a server saved without a token', async () => {
    seed(JSON.stringify({ fake: { guildId: '9' } }))
    const { io } = setup()
    expect(await run(['fake', 'login'], io)).toBe(0)
    expect(saved().fake).toEqual({ token: 'secret', guildId: '9' })
  })

  it('switches the default account and back', async () => {
    const before = { fake: { token: 'a1', guildId: '9', accounts: { work: { token: 'b1' } } } }
    seed(JSON.stringify({ ...before, other: { token: 'o' } }))
    const { io, out, verify } = setup()
    expect(await run(['fake', 'use', 'work'], io)).toBe(0)
    expect(JSON.parse(out[0]!)).toMatchObject({ ok: true, defaultAccount: 'work' })
    expect(saved()).toEqual({
      other: { token: 'o' },
      fake: { ...before.fake, defaultAccount: 'work' },
    })
    expect(await run(['fake', 'use', 'default'], io)).toBe(0)
    expect(saved()).toEqual({ ...before, other: { token: 'o' } })
    expect(verify).not.toHaveBeenCalled()
  })

  it('logs in to the default account that was chosen', async () => {
    const accounts = { work: { token: 'b1', guildId: '7' } }
    seed(JSON.stringify({ fake: { token: 'a1', defaultAccount: 'work', accounts } }))
    const { io } = twoBots({ readStdin: async () => 'b2' })
    expect(await run(['fake', 'login'], io)).toBe(0)
    expect(saved().fake).toEqual({
      token: 'a1',
      defaultAccount: 'work',
      accounts: { work: { token: 'b2', guildId: '7' } },
    })
  })

  it('refuses to switch to an unknown account', async () => {
    const before = { fake: { guildId: '9', accounts: { work: { token: 'b1' } } } }
    seed(JSON.stringify(before))
    for (const args of [['nope'], ['default'], ['constructor'], ['work', 'x'], []]) {
      const { io } = setup()
      expect(await run(['fake', 'use', ...args], io)).toBe(1)
      expect(saved()).toEqual(before)
    }
  })

  it('logs out of the default account, or a named one', async () => {
    const work = { token: 'b1', guildId: '7' }
    const fake = { token: 'a1', guildId: '9', accounts: { work } }
    const logout = async (config: object, ...args: string[]) => {
      seed(JSON.stringify({ other: { token: 'o' }, fake: config }))
      const { io, out, err, verify } = setup()
      expect(await run(['fake', 'logout', '--yes', ...args], io)).toBe(0)
      expect(verify).not.toHaveBeenCalled()
      const { other, ...rest } = saved()
      expect(other).toEqual({ token: 'o' })
      return { config: rest, result: JSON.parse(out[0]!), err: err.join() }
    }

    const named = await logout(fake, '--account', 'work')
    expect(named.config).toEqual({ fake: { token: 'a1', guildId: '9' } })
    expect(named.result).toMatchObject({ ok: true, loggedOut: 'work', remaining: ['default'] })
    expect(named.err).toBe('')

    const unnamed = await logout(fake)
    expect(unnamed.config).toEqual({ fake: { accounts: { work } } })
    expect(unnamed.err).toContain('amt fake use')

    // Must not fall back to the other bot.
    const chosen = await logout({ ...fake, defaultAccount: 'work' })
    expect(chosen.config).toEqual({ fake: { token: 'a1', guildId: '9', defaultAccount: 'work' } })
    expect(chosen.err).toContain('saved: default')

    const last = await logout({ defaultAccount: 'work', accounts: { work } })
    expect(last.config).toEqual({})
    expect(last.err).toBe('')

    // A server saved without a token isn't part of the named account.
    const server = await logout({ guildId: '9', defaultAccount: 'work', accounts: { work } })
    expect(server.config).toEqual({ fake: { guildId: '9' } })
  })

  it('asks before logging out', async () => {
    const before = { fake: { token: 'a1' } }
    seed(JSON.stringify(before))
    const piped = setup()
    expect(await run(['fake', 'logout'], piped.io)).toBe(2)
    expect(piped.err.join()).toContain('--yes')
    for (const answer of ['', 'n', undefined]) {
      expect(await run(['fake', 'logout'], setup({ isTTY: true, ask: async () => answer }).io)).toBe(2)
    }
    expect(saved()).toEqual(before)
    expect(await run(['fake', 'logout'], setup({ isTTY: true, ask: async () => 'y' }).io)).toBe(0)
    expect(saved()).toEqual({})
  })

  it('refuses to log out of an unknown account', async () => {
    const before = { fake: { guildId: '9', accounts: { work: { token: 'b1' } } } }
    seed(JSON.stringify(before))
    for (const args of [[], ['--account', 'nope'], ['--account', ''], ['work']]) {
      expect(await run(['fake', 'logout', '--yes', ...args], setup().io)).toBe(1)
      expect(saved()).toEqual(before)
    }
  })

  it('says when an env token outlives the logout', async () => {
    seed(JSON.stringify({ fake: { token: 'a1' } }))
    const { io, err } = setup({ env: { AMT_CONFIG: file, FAKE_TOKEN: 'x' } })
    expect(await run(['fake', 'logout', '--yes'], io)).toBe(0)
    expect(err.join()).toContain('FAKE_TOKEN')
  })

  it('warns when an env token overrides the chosen default', async () => {
    seed(JSON.stringify({ fake: { accounts: { work: { token: 'b1' } } } }))
    const { io, err } = setup({ env: { AMT_CONFIG: file, FAKE_TOKEN: 'x' } })
    expect(await run(['fake', 'use', 'work'], io)).toBe(0)
    expect(err.join()).toContain('FAKE_TOKEN')
  })

  it('rejects bad account names', async () => {
    for (const name of ['', 'two words', '__proto__', '--x']) {
      const { io, verify } = setup()
      expect(await run(['fake', 'login', `--account=${name}`], io)).toBe(1)
      expect(verify).not.toHaveBeenCalled()
    }
  })

  it('is unknown on platforms without login', async () => {
    const { io, err } = fakeIo()
    expect(await run(['fake', 'login'], io)).toBe(1)
    expect(err[0]).toContain('Unknown command')
  })
})

describe('--account', () => {
  const config = {
    discord: { token: 'main', guildId: '1', accounts: { work: { token: 'w', guildId: '2' } } },
  }
  const env = { DISCORD_TOKEN: 'env', DISCORD_GUILD_ID: '3' }
  const scope = (account?: string) => credentialScope('discord', account, config, env)

  it('uses the environment only when no account is named', () => {
    expect(scope()).toEqual({ saved: config.discord, env })
    expect(scope('work')).toEqual({ saved: { token: 'w', guildId: '2' }, env: {} })
    expect(scope('default')).toEqual({ saved: config.discord, env: {} })
  })

  it('follows the chosen default', () => {
    const chosen = { discord: { ...config.discord, defaultAccount: 'work' } }
    expect(credentialScope('discord', undefined, chosen, env)).toEqual({
      saved: { token: 'w', guildId: '2' },
      env,
    })
    expect(credentialScope('discord', 'default', chosen, env).saved?.token).toBe('main')
  })

  it('fails on unknown names instead of falling back', () => {
    for (const name of ['nope', '', 'constructor']) {
      expect(() => scope(name)).toThrow('saved: default, work')
    }
  })

  it('is passed to the platform', async () => {
    const { io } = fakeIo()
    const createContext = vi.fn(() => ({}))
    io.platforms!.fake!.createContext = createContext
    expect(await run(['fake', 'delete-thing', '--id', 'x', '--yes', '--account', 'work'], io)).toBe(0)
    expect(createContext).toHaveBeenCalledWith(
      expect.objectContaining({ account: 'work' }),
      {},
      io.env,
    )
  })

  it('points at saved accounts when there is no default', async () => {
    const { createContext } = platforms.discord!
    const named = { discord: { accounts: { work: { token: 'w' } } } }
    await expect(createContext({}, named, {})).rejects.toThrow('--account <work>')
    await expect(createContext({ account: 'work' }, named, env)).rejects.toThrow('No server')
  })
})

describe('short ID flags', () => {
  const setup = (resolve = vi.fn(async (_ctx: unknown, name: string) => `${name.length}`)) => {
    const base = fakeIo()
    const platform = base.io.platforms!.fake!
    const createContext = vi.fn(() => ({}))
    const id = z.string().regex(/^\d+$/)
    base.io.platforms!.fake = {
      ...platform,
      createContext,
      resolverFor: (_tool, param) => (param === 'messageId' ? undefined : resolve),
      tools: [
        defineTool({
          name: 'move_thing',
          description: 'Move a thing',
          params: z.object({
            thingId: id,
            parentId: id.nullable().optional(),
            messageId: id.optional(),
            // Its short form would collide with the global --guild.
            guildId: id.optional(),
            count: z.number().optional(),
          }),
          confirm: ({ thingId }) => `move ${thingId}`,
          run: base.runTool,
        }),
      ],
    }
    const move = (...args: string[]) => run(['fake', 'move-thing', '--yes', ...args], base.io)
    return { ...base, resolve, createContext, move }
  }

  it('turns names into IDs', async () => {
    const { move, runTool, resolve } = setup()
    expect(await move('--thing', 'abc', '--parent', 'null')).toBe(0)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(runTool).toHaveBeenCalledWith({ thingId: '3', parentId: null }, {})
  })

  it('confirms with the resolved ID', async () => {
    const { io, runTool } = setup()
    Object.assign(io, { isTTY: true, ask: vi.fn(async () => 'n') })
    expect(await run(['fake', 'move-thing', '--thing', 'abc'], io)).toBe(2)
    expect(io.ask).toHaveBeenCalledWith(expect.stringContaining('move 3'))
    expect(runTool).not.toHaveBeenCalled()
  })

  it('passes IDs through without a lookup', async () => {
    const { move, runTool, resolve } = setup()
    expect(await move('--thing', '42', '--message', '7')).toBe(0)
    expect(resolve).not.toHaveBeenCalled()
    expect(runTool).toHaveBeenCalledWith({ thingId: '42', messageId: '7' }, {})
  })

  it('takes names only where they are supported', async () => {
    for (const args of [
      ['--thing-id', 'abc'],
      ['--thing', '1', '--message', 'abc'],
      ['--thing', 'abc', '--count', 'x'],
      ['--thing', '1', '--thing-id', '1'],
    ]) {
      const { move, runTool, createContext } = setup()
      expect(await move(...args)).toBe(1)
      expect(createContext).not.toHaveBeenCalled()
      expect(runTool).not.toHaveBeenCalled()
    }
  })

  it('never runs when a name is ambiguous, even with --yes', async () => {
    const { move, runTool, err } = setup(
      vi.fn(async () => {
        throw new Error('2 matches')
      }),
    )
    expect(await move('--thing', 'abc')).toBe(1)
    expect(err[0]).toContain('2 matches')
    expect(runTool).not.toHaveBeenCalled()
  })

  it('leaves global flags alone and documents the rest', async () => {
    const { move, out } = setup()
    expect(await move('--help')).toBe(0)
    expect(out[0]).toContain('--thing <id|name>, --thing-id <id>')
    expect(out[0]).toContain('--message <id>, --message-id <id>')
    expect(out[0]).toContain('  --guild-id <string>')
  })
})

describe('auth status', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amt-'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  // Two platforms, a and b, that accept any token but "bad" and any server
  // but "elsewhere".
  const status = async (config: object, env: Record<string, string> = {}) => {
    const file = path.join(dir, 'config.json')
    fs.writeFileSync(file, JSON.stringify(config))
    const base = fakeIo({ env: { AMT_CONFIG: file, ...env } })
    const fake = base.io.platforms!.fake!
    const verify = vi.fn(async (token: string, guild?: string) => {
      if (token === 'bad') throw new Error('rejected')
      if (guild === 'elsewhere') throw new Error('not in server')
      return { account: { id: '1', username: 'bot' }, guildId: guild && '9' }
    })
    const login = (prefix: string) => ({
      tokenEnv: `${prefix}_TOKEN`,
      guildEnv: `${prefix}_GUILD`,
      verify,
    })
    base.io.platforms = {
      a: { ...fake, login: login('A') },
      b: { ...fake, login: login('B') },
      nologin: fake,
    }
    const code = await run(['auth', 'status'], base.io)
    return { code, text: base.out.join(), verify, ...JSON.parse(base.out[0]!) }
  }

  it('reports every platform and never prints tokens', async () => {
    const { code, platforms, text } = await status({ a: { token: 'sekret', guildId: 'Home' } })
    expect(code).toBe(0)
    expect(platforms).toEqual({
      a: {
        status: 'ok',
        tokenSource: 'config',
        account: { id: '1', username: 'bot' },
        server: { status: 'ok', value: 'Home', id: '9', source: 'config' },
      },
      b: { status: 'not_configured', hint: 'Run "amt b login"' },
    })
    expect(text).not.toContain('sekret')
  })

  it('prefers the environment and says so', async () => {
    const { platforms, verify } = await status(
      { a: { token: 'saved', guildId: '1' } },
      { A_TOKEN: 'env', A_GUILD: '2' },
    )
    expect(verify).toHaveBeenCalledWith('env', '2')
    expect(platforms.a).toMatchObject({ tokenSource: 'A_TOKEN', server: { source: 'A_GUILD' } })
  })

  it('exits 1 when any configured platform fails', async () => {
    const { code, platforms } = await status({ a: { token: 'x' }, b: { token: 'bad' } })
    expect(code).toBe(1)
    expect(platforms.a.status).toBe('ok')
    expect(platforms.b).toMatchObject({ status: 'error', error: 'rejected' })
  })

  it('points at the environment variable when that is the bad one', async () => {
    const { platforms } = await status({ a: { token: 'good' } }, { A_TOKEN: 'bad' })
    expect(platforms.a.hint).toContain('A_TOKEN')
  })

  it('tells a bad server from a bad token', async () => {
    const { code, platforms } = await status({ a: { token: 'x', guildId: 'elsewhere' } })
    expect(code).toBe(1)
    expect(platforms.a.account.username).toBe('bot')
    expect(platforms.a.server).toMatchObject({ status: 'error', error: 'not in server' })
  })

  it('checks named accounts without the environment', async () => {
    const accounts = { work: { token: 'w', guildId: '5' }, old: { token: 'bad' } }
    const { code, platforms, text } = await status({ a: { accounts } }, { A_TOKEN: 'env' })
    expect(code).toBe(1)
    expect(platforms.a).toMatchObject({
      status: 'ok',
      tokenSource: 'A_TOKEN',
      accounts: {
        work: { status: 'ok', tokenSource: 'config', server: { source: 'config' } },
        old: { status: 'error', hint: 'Run "amt a login --account old"' },
      },
    })
    expect(text).not.toContain('"bad"')
  })

  it('puts the chosen default on top and lists the rest', async () => {
    const a = { token: 'm', defaultAccount: 'work', accounts: { work: { token: 'w', guildId: '5' } } }
    const { platforms } = await status({ a })
    expect(platforms.a).toMatchObject({ defaultAccount: 'work', server: { value: '5' } })
    expect(Object.keys(platforms.a.accounts)).toEqual(['default'])

    const overridden = await status({ a }, { A_TOKEN: 'env' })
    expect(overridden.platforms.a.tokenSource).toBe('A_TOKEN')
    expect(Object.keys(overridden.platforms.a.accounts)).toEqual(['default', 'work'])
  })

  it('still lists what is left when the chosen default is gone', async () => {
    const { code, platforms } = await status({ a: { token: 'm', defaultAccount: 'work' } })
    expect(code).toBe(0)
    expect(platforms.a).toMatchObject({
      defaultAccount: 'work',
      status: 'not_configured',
      accounts: { default: { status: 'ok' } },
    })
  })

  it('is fine with named accounts only', async () => {
    const { code, platforms } = await status({ a: { accounts: { work: { token: 'w' } } } })
    expect(code).toBe(0)
    expect(platforms.a.status).toBe('not_configured')
    expect(platforms.a.hint).toContain('--account')
  })

  it('exits 1 when nothing is configured', async () => {
    expect((await status({})).code).toBe(1)
  })

  it('does not send or print a malformed token', async () => {
    const { platforms, text, verify } = await status({ a: { token: 'two words' } })
    expect(platforms.a.status).toBe('error')
    expect(verify).not.toHaveBeenCalled()
    expect(text).not.toContain('two words')
  })

  it('shows help and rejects unknown subcommands', async () => {
    const { io, out, err } = fakeIo()
    expect(await run(['auth', '--help'], io)).toBe(0)
    expect(out[0]).toContain('amt auth status')
    expect(await run(['auth', 'nope'], io)).toBe(1)
    expect(err[0]).toContain('auth nope')
  })
})
