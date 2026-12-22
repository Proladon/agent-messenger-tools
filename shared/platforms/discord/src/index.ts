import type { AnyTool } from '@agent-messenger-tools/core'
import type { DiscordContext } from './context.js'
import { channelTools } from './tools/channels.js'
import { communityTools } from './tools/community.js'
import { memberTools } from './tools/members.js'
import { messageTools } from './tools/messages.js'
import { roleTools } from './tools/roles.js'
import { serverTools } from './tools/server.js'

export * from './context.js'
export * from './resolve.js'
export {
  bitsToPermissions,
  permissionName,
  permissionsToBits,
  snowflake,
  snowflakeDate,
} from './shared.js'
export {
  channelTools,
  communityTools,
  memberTools,
  messageTools,
  roleTools,
  serverTools,
}

export const discordTools: AnyTool<DiscordContext>[] = [
  ...serverTools,
  ...channelTools,
  ...roleTools,
  ...memberTools,
  ...messageTools,
  ...communityTools,
]
