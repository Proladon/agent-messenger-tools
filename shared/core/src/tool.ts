import type { z } from 'zod'

// What a human is asked to approve, or false when this call needs none.
export type ConfirmSummary = string | false

export type ToolDef<S extends z.ZodObject = z.ZodObject, C = any> = {
  name: string
  description: string
  params: S
  // Destructive tools always return a summary. May be async so platforms
  // without a local cache can look up human-readable names.
  confirm?: (
    params: z.output<S>,
    ctx: C,
  ) => ConfirmSummary | Promise<ConfirmSummary>
  run: (params: z.output<S>, ctx: C) => Promise<unknown>
}

// A tool whose params type has been erased, so tools of different shapes fit
// in one array.
export type AnyTool<C = any> = ToolDef<z.ZodObject, C>

export const defineTool = <S extends z.ZodObject, C = any>(
  tool: ToolDef<S, C>,
): AnyTool<C> => tool as unknown as AnyTool<C>

// Binds the context type once, so a platform's tools only infer their params.
export const toolFactory =
  <C>() =>
  <S extends z.ZodObject>(tool: ToolDef<S, C>): AnyTool<C> =>
    defineTool<S, C>(tool)

export type ConfirmCall = { tool: string; params: unknown }

// Injected by the host: Discord buttons, a TTY prompt, a web UI...
// Resolve true to let the call run.
export type ConfirmHook = (
  summary: string,
  call: ConfirmCall,
) => boolean | Promise<boolean>
