import type { AnyTool, ConfirmHook, ConfirmSummary } from './tool.js'

export const TOOL_RESULT_MAX_CHARS = 12_000

export const DECLINED_MESSAGE =
  'The invoker declined or did not confirm in time. Nothing was changed. Do not retry unless they ask again.'

export type ToolEvent =
  | { type: 'declined'; tool: string; params: unknown; summary: string }
  | { type: 'executed'; tool: string; params: unknown }
  | { type: 'failed'; tool: string; params: unknown; error: unknown }

export type ExecuteOptions = {
  // Asked before calls that need confirmation. Without one, those calls are
  // declined: destructive actions never run unapproved by default.
  confirm?: ConfirmHook
  // The host already got approval elsewhere (AI SDK needsApproval, CLI --yes).
  skipConfirm?: boolean
  maxResultChars?: number
  onEvent?: (event: ToolEvent) => void
}

export type ExecuteResult =
  | { status: 'ok'; result: unknown; text: string }
  | { status: 'declined'; summary: string; text: string }

export const truncate = (value: string, max = TOOL_RESULT_MAX_CHARS) =>
  value.length > max ? `${value.slice(0, max)}… (truncated)` : value

export const serializeResult = (
  value: unknown,
  max = TOOL_RESULT_MAX_CHARS,
) => truncate(JSON.stringify(value ?? { ok: true }), max)

export const parseParams = <C>(tool: AnyTool<C>, raw: unknown) =>
  tool.params.parse(raw ?? {}) as Record<string, unknown>

// The approval summary for already-parsed params, or false.
export const confirmationFor = async <C>(
  tool: AnyTool<C>,
  params: Record<string, unknown>,
  ctx: C,
): Promise<ConfirmSummary> =>
  (tool.confirm ? await tool.confirm(params, ctx) : false) || false

// Parse → confirm → run → serialize. Errors from run are rethrown so each
// SDK can report them its own way.
export const executeTool = async <C>(
  tool: AnyTool<C>,
  rawParams: unknown,
  ctx: C,
  options: ExecuteOptions = {},
): Promise<ExecuteResult> => {
  const params = parseParams(tool, rawParams)

  if (!options.skipConfirm) {
    const summary = await confirmationFor(tool, params, ctx)
    if (summary) {
      const approved = options.confirm
        ? await options.confirm(summary, { tool: tool.name, params })
        : false
      if (!approved) {
        options.onEvent?.({ type: 'declined', tool: tool.name, params, summary })
        return { status: 'declined', summary, text: DECLINED_MESSAGE }
      }
    }
  }

  try {
    const result = await tool.run(params, ctx)
    options.onEvent?.({ type: 'executed', tool: tool.name, params })
    return {
      status: 'ok',
      result,
      text: serializeResult(result, options.maxResultChars),
    }
  } catch (error) {
    options.onEvent?.({ type: 'failed', tool: tool.name, params, error })
    throw error
  }
}
