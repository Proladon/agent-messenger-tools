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

Bot 需要的權限同原版。`list_members` 需在 Developer Portal 開啟 **Server Members Intent**（REST 列成員也要）。

## 與 sz-backend discord.js 版本的差異

**Context**
- 原本是 `{ guild, invoker, message, reason }`，現在是 `{ rest, guildId, reason }`。工具不再碰觸發訊息或呼叫者；Discord 按鈕確認（原 `confirm.ts`）改由宿主透過 confirm hook 注入。
- `reason` 變成 optional；有給就以 `X-Audit-Log-Reason` 送出。`delete_message` 現在也帶 reason（原本沒有）。

**確認摘要**
- `confirm` 改為 async。原本從 discord.js 快取讀名稱，現在用 REST 查（頻道名、身分組名＋人數、成員名稱、表情名、活動名），查不到就退回顯示 ID，不會因查詢失敗而擋住確認。

**原本靠快取／gateway 的欄位**
- `get_server_info.memberCount`：改用 `?with_counts=true` 的 `approximate_member_count`（近似值），另外多了 `onlineCount`（`approximate_presence_count`）。
- `list_roles.memberCount`：改用 `GET /guilds/{id}/roles/member-counts`，不必再抓全部成員；該端點失敗時為 `null`。`create_role`／`edit_role`／`delete_role` 回傳的 role 不再附 `memberCount`。
- 成員的 `roles[].name`：REST 成員只有角色 ID，名稱由額外一次 `GET /roles` 對照，查不到為 `null`。
- `delete_role` 確認摘要的人數同樣來自 member-counts 端點。

**discord.js 原本代勞、現在自己做的事**
- `set_channel_permissions`：REST 的 PUT 會整個取代 overwrite，所以先讀現有 allow/deny，用 bitfield 合併 allow／deny／reset 後再寫回，行為與原本的 `permissionOverwrites.edit` 一致。
- `bulk_delete_messages`：自行濾掉超過 14 天（留 1 分鐘緩衝）的訊息；只剩 1 則時改用單則刪除；回傳的 `deletedCount` 是送出刪除的數量。
- `create_emoji`：伺服器端下載圖片轉成 data URI 再上傳，並檢查 content-type 是 image 與 256KB 上限。
- `edit_role` 的 `position`：改用 `PATCH /guilds/{id}/roles` 位置端點（role PATCH 不吃 position）。
- `edit_message`：用 `GET /users/@me` 取得 bot 自己的 ID 來檢查作者。
- `pin_message`：使用新的 `/channels/{id}/messages/pins/{id}` 路由。
- `add_reaction`：`<:name:id>`／`<a:name:id>` 轉成 `name:id` 並 URL encode。
- `list_members`：以 `limit=1000&after=` 分頁抓完再篩選。
- 訊息與邀請網址、活動網址由 ID 自行組出。
- `timeout_member` 回傳 PATCH 回應中的 `communication_disabled_until`。

**伺服器範圍檢查**
- `/channels/{id}` 是全域路由，所以每個帶 `channelId` 的工具都先確認頻道的 `guild_id` 等於 `ctx.guildId`，其他伺服器的頻道一律回報找不到。
- `delete_invite` 先查邀請所屬伺服器，不是本伺服器就拒絕（原本 discord.js 版本沒有檢查）。

**輸出格式**
- `get_audit_log.changes` 直接回傳 API 原始格式（`key`／`old_value`／`new_value`），不是 discord.js 的 `old`／`new`。
- 時間欄位（`createdAt`、`editedAt`、`start`、`end`…）為 API 的 ISO 字串；由 ID 推得的 `createdAt` 用 snowflake 時間戳。
- 錯誤：只有 404 被轉成「not found」訊息，其餘（401、403、429…）保留 `@discordjs/rest` 的原始錯誤。限流與重試交給 `@discordjs/rest`（timeout 30 秒、重試 3 次）。
