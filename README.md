# agent-messenger-tools

讓 AI agent 管理通訊平台（目前支援 Discord）的工具集。同一組工具可以接到不同的 agent SDK（pi、Vercel AI SDK），也可以直接用 CLI 操作。

- 43 個 Discord 伺服器管理工具：頻道、身分組、成員、訊息、表情、邀請、活動。工具清單見 [shared/platforms/discord/README.md](shared/platforms/discord/README.md)。
- 刪除、踢人、封鎖等破壞性操作需要人確認；沒有提供確認方式時一律拒絕。

## 安裝

SDK（在你的 agent 專案裡）：

```powershell
pnpm add @agent-messenger-tools/discord @agent-messenger-tools/vercel ai
# 或 pi
pnpm add @agent-messenger-tools/discord @agent-messenger-tools/pi @earendil-works/pi-agent-core
```

CLI：

```powershell
npm install -g @agent-messenger-tools/cli
amt discord --help
# 不安裝直接跑
npx @agent-messenger-tools/cli discord --help
```

Agent skill（教 agent 正確使用 `amt`，支援 Claude Code、Codex 等）：

```powershell
npx skills add Proladon/agent-messenger-tools      # 裝到目前專案
npx skills add Proladon/agent-messenger-tools -g   # 裝到使用者層級
npx skills update amt                              # 更新
```

內容見 [skills/amt/SKILL.md](skills/amt/SKILL.md)。Token 由你自己用 `amt discord login` 設定，不要貼給 agent。

| 套件 | 用途 |
| --- | --- |
| `@agent-messenger-tools/discord` | Discord 工具 |
| `@agent-messenger-tools/pi` | 接到 `@earendil-works/pi-agent-core` |
| `@agent-messenger-tools/vercel` | 接到 Vercel AI SDK（ai 7.x） |
| `@agent-messenger-tools/cli` | `amt` 命令列工具 |

## 使用

### 建立 Discord context

```ts
import { createDiscordContext, discordTools } from '@agent-messenger-tools/discord'

const ctx = createDiscordContext({
  token: process.env.DISCORD_TOKEN!,
  guildId: '123456789012345678',
  reason: 'Agent request by alice', // 選填，寫進 audit log
})
```

已有 discord.js client 的話，可以直接傳 `{ rest: client.rest, guildId, reason }`。

### pi

```ts
import { Agent } from '@earendil-works/pi-agent-core'
import { toAgentTools } from '@agent-messenger-tools/pi'

const agent = new Agent({
  initialState: {
    tools: toAgentTools(discordTools, ctx, {
      confirm: (summary) => askUser(summary), // 回傳 true 才執行
    }),
    // ...
  },
  toolExecution: 'sequential', // 確認提示一次只出現一個
})
```

### Vercel AI SDK

```ts
import { streamText } from 'ai'
import { toAiTools, approvalSummary } from '@agent-messenger-tools/vercel'

const tools = toAiTools(discordTools, ctx)
const result = streamText({ model, tools, prompt })
```

| `approval` | 行為 |
| --- | --- |
| `'needsApproval'`（預設） | 需要確認的呼叫會產生 tool-approval-request，由你的 UI 回覆。用 `approvalSummary(tool, input, ctx)` 取得要顯示的摘要。 |
| `'hook'` | 在執行前呼叫你傳入的 `confirm`，和 pi 的用法相同。 |

### CLI

```powershell
amt discord login   # 貼上 bot token，驗證後存進設定檔
amt discord login --account work   # 再登入另一個 bot，取名 work
amt discord list-channels --account work
amt discord use work   # 把 work 設為 Discord 的預設帳號
amt discord logout --account work   # 登出 work，刪除存下的 token
amt auth status     # 所有渠道的授權狀況
amt discord --help
amt discord list-channels --guild 123456789012345678
amt discord read-messages --channel general --limit 50
amt discord read-messages --channel general --since 2026-12-20T09:00+08:00 --until 2026-12-20T18:00+08:00 --limit 1000
amt discord set-channel-permissions --channel general --target Mod --target-type role --allow ViewChannel,SendMessages
amt discord delete-channel --channel-id 1… --yes
```

- 每個工具一個子命令，參數用 kebab-case 旗標（`channelId` → `--channel-id`）。陣列可重複或用逗號分隔，布林可用 `--no-xxx`，nullable 欄位傳 `null` 清除，也可以用 `--json '{...}'` 一次給整包參數。
- 需要確認的操作：在終端機會詢問 `[y/N]`；非互動環境要加 `--yes`。
- 結果以 JSON 輸出到 stdout。Exit code：0 成功、1 錯誤、2 取消。
- 短旗標：`--xxx-id` 都有對應的 `--xxx`，可填 ID 或名稱，例如 `--channel general`、`--role Mod`、`--member alice`、`--parent 分類名`。`--xxx-id` 只收 ID，兩者不能同時給。
  - 名稱要完全相符（區分大小寫）。找不到就報錯；同名時報錯並列出候選 ID，不會自動挑一個，加 `--yes` 也一樣。
  - 使用者可用帳號名稱或伺服器暱稱，只找目前的成員，已離開的人要用 ID；`unban-user` 找的是封鎖名單。
  - PowerShell 裡 `@everyone` 要加引號：`--target "@everyone" --target-type role`。
  - 訊息沒有名稱，`--message` 只收 ID；已封存的討論串也只能用 ID。
- `read-messages` 的時間要帶時區，包含 `--since`、不含 `--until`，會自動翻頁到 `--limit`（預設 30，最多 1000）。回傳 `{ hasMore, messages }`；`hasMore` 為 `true` 表示範圍內還有更多，用 `--before <最舊一則的 ID>` 接著查。
- 登入：`amt discord login [--guild <id|name>]`，輸入時不會顯示 token；非互動環境從 stdin 讀取。token 以明文存在設定檔。
- 多帳號：`amt discord login --account <name>` 可同時保存多個 bot，各有自己的 token 與預設伺服器；之後每個指令用 `--account <name>` 選擇。沒加就用預設帳號。
  - 切換預設帳號：`amt discord use <name>`，每個渠道各自設定。沒取名的帳號叫 `default`，用 `amt discord use default` 切回去。設了 `DISCORD_TOKEN` 時仍以環境變數優先。
  - `amt discord login` 沒加 `--account` 時，更新的是目前的預設帳號。
  - 指定 `--account` 時只用該帳號存的 token 與伺服器，忽略 `DISCORD_TOKEN` 和 `DISCORD_GUILD_ID`；`--guild` 仍可覆蓋伺服器。名稱不存在就報錯。
  - 登出：`amt discord logout [--account <name>]` 從設定檔刪除該帳號的 token 與預設伺服器，沒加 `--account` 就是目前的預設帳號。會先詢問，非互動環境要加 `--yes`。登出預設帳號後不會自動改用其他帳號，要用 `use` 重新選。Token 本身仍然有效，要作廢請到 Discord Developer Portal 重設。
  - 用同一個名稱登入不同的 bot 時會先詢問是否取代；非互動環境要加 `--yes`，否則 exit 2、不做變更。
- 授權狀況：`amt auth status` 列出每個渠道的 token 來源（環境變數或設定檔）、是否有效、bot 帳號與預設伺服器，不會印出 token。最上層是沒加 `--account` 時使用的帳號，其他帳號列在 `accounts`，`defaultAccount` 是目前的預設帳號名稱。有設定的帳號全部正常時 exit 0；任一個失效，或完全沒設定時 exit 1。
- 沒加 `--account` 時，token 取自 `DISCORD_TOKEN`（優先）或預設帳號；伺服器（ID 或名稱）取自 `--guild`、`DISCORD_GUILD_ID` 或預設帳號。
- 設定檔路徑：`AMT_CONFIG`，預設 Windows 為 `%APPDATA%\agent-messenger-tools\config.json`，其他平台為 `~/.config/agent-messenger-tools/config.json`。

  ```json
  {
    "discord": {
      "token": "...",
      "guildId": "123456789012345678",
      "defaultAccount": "work",
      "accounts": { "work": { "token": "...", "guildId": "234567890123456789" } }
    }
  }
  ```

## 文件

- [docs/architecture.md](docs/architecture.md)：目錄結構、依賴方向、core API
- [docs/development.md](docs/development.md)：開發指令、新增平台或 SDK
- [docs/release.md](docs/release.md)：升版與發布到 npm 的流程
- [docs/platforms/discord.md](docs/platforms/discord.md)：Discord 工具的 REST 實作細節
