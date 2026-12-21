# @agent-messenger-tools/discord

43 個 Discord 伺服器管理工具，只用 REST（`@discordjs/rest` + `discord-api-types`），不連 gateway。

```ts
import { createDiscordContext, discordTools } from '@agent-messenger-tools/discord'

const ctx = createDiscordContext({ token, guildId, reason })
// 或沿用既有的 discord.js client：{ rest: client.rest, guildId, reason }
```

## 工具

標 ⚠️ 的有 `confirm`，會回傳摘要交給注入的 confirm hook。

| 分類 | 工具 |
| --- | --- |
| server (3) | `get_server_info`、`edit_server`、`get_audit_log` |
| channels (9) | `list_channels`、`get_channel`、`create_channel`、`edit_channel`、⚠️`delete_channel`、`set_channel_permissions`、`remove_channel_permissions`、`list_active_threads`、`create_thread` |
| roles (6) | `list_roles`、`create_role`、`edit_role`、⚠️`delete_role`、`add_member_role`、`remove_member_role` |
| members (9) | `search_members`、`list_members`、`get_member`、`set_nickname`、`timeout_member`、⚠️`kick_member`、⚠️`ban_user`、`unban_user`、`list_bans` |
| messages (7) | `read_messages`、⚠️`send_message`（只有 `mentions: 'everyone'` 時）、`edit_message`、`delete_message`、⚠️`bulk_delete_messages`、`pin_message`、`add_reaction` |
| community (9) | `list_emojis`、`create_emoji`、⚠️`delete_emoji`、`list_invites`、`create_invite`、`delete_invite`、`list_scheduled_events`、`create_scheduled_event`、⚠️`delete_scheduled_event` |

- Bot 需要各工具對應的 Discord 權限（例如 Manage Channels、Manage Roles、Ban Members）。
- `list_members` 需在 Developer Portal 開啟 **Server Members Intent**（REST 列成員也要）。
- 所有工具都限定在 `guildId` 這個伺服器，傳入其他伺服器的頻道或邀請會被當作找不到。

實作細節見 [docs/platforms/discord.md](../../../docs/platforms/discord.md)。
