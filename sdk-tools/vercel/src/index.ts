import {
  confirmationFor,
  executeTool,
  parseParams,
  type AnyTool,
  type ExecuteOptions,
} from '@agent-messenger-tools/core'
import { tool as aiTool, type Tool, type ToolSet } from 'ai'

export type VercelToolOptions = Omit<ExecuteOptions, 'skipConfirm'> & {
  // 'needsApproval' (default): calls that need confirmation pause the AI SDK
  //   run with a tool-approval-request; your UI answers it, and approved calls
  //   run without asking again. Use approvalSummary() to show what is asked.
  // 'hook': the tool itself awaits options.confirm before running, like the
  //   pi adapter. Without a confirm hook those calls are declined.
  approval?: 'needsApproval' | 'hook'
}

// The human-readable approval text for a pending call, or false.
export const approvalSummary = <C>(tool: AnyTool<C>, input: unknown, ctx: C) =>
  confirmationFor(tool, parseParams(tool, input), ctx)

export const toAiTool = <C>(
  tool: AnyTool<C>,
  ctx: C,
  { approval = 'needsApproval', ...options }: VercelToolOptions = {},
): Tool =>
  aiTool({
    description: tool.description,
    // The AI SDK accepts zod 4 schemas directly and applies their defaults.
    inputSchema: tool.params,
    ...(approval === 'needsApproval' && tool.confirm
      ? {
          needsApproval: async (input: unknown) =>
            !!(await approvalSummary(tool, input, ctx)),
        }
      : {}),
    execute: async (input: unknown) => {
      const outcome = await executeTool(tool, input, ctx, {
        ...options,
        skipConfirm: approval === 'needsApproval',
      })
      return outcome.text
    },
  }) as Tool

export const toAiTools = <C>(
  tools: readonly AnyTool<C>[],
  ctx: C,
  options: VercelToolOptions = {},
): ToolSet =>
  Object.fromEntries(tools.map((tool) => [tool.name, toAiTool(tool, ctx, options)]))
