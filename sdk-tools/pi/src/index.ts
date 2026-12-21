import {
  executeTool,
  toJsonSchema,
  type AnyTool,
  type ExecuteOptions,
} from '@agent-messenger-tools/core'
import type { AgentTool } from '@earendil-works/pi-agent-core'

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
  details: undefined,
})

export type PiToolOptions = ExecuteOptions & {
  // Per-tool override. To keep mutations in the order the model asked for
  // them and confirmation prompts one at a time, either set 'sequential'
  // here or pass toolExecution: 'sequential' to the Agent.
  executionMode?: AgentTool['executionMode']
}

// Errors from run are rethrown: pi reports a thrown error to the model as a
// failed tool call.
export const toAgentTool = <C>(
  tool: AnyTool<C>,
  ctx: C,
  { executionMode, ...options }: PiToolOptions = {},
): AgentTool<any> => ({
  name: tool.name,
  label: tool.name,
  description: tool.description,
  parameters: toJsonSchema(tool.params),
  ...(executionMode ? { executionMode } : {}),
  execute: async (_toolCallId, rawParams) => {
    const outcome = await executeTool(tool, rawParams, ctx, options)
    return text(outcome.text)
  },
})

export const toAgentTools = <C>(
  tools: readonly AnyTool<C>[],
  ctx: C,
  options: PiToolOptions = {},
): AgentTool<any>[] => tools.map((tool) => toAgentTool(tool, ctx, options))
