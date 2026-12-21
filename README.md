# agent-messenger-tools

讓 AI agent 管理通訊平台（目前是 Discord）的工具集。工具只寫一次，透過 adapter 接到不同的 agent SDK，另外附一個從 schema 自動產生的 CLI。

最初從 ShelterZone 的 Discord AI 管理助手（`sz-backend/apps/server/src/bot/agent`）抽出，核心改寫成 REST，不再依賴 discord.js gateway。

## 結構

`shared/` 是 tools 本體（共用），`sdk-tools/` 和 `cli/` 是兩種使用端：前者把 tools 接到 agent SDK，後者把 tools 轉成命令列。N 個平台加 M 個 SDK 只要寫 N+M 份程式，而不是 N×M 份。

```
shared/                         tools 本體
  core/                         @agent-messenger-tools/core     defineTool、ToolDef、confirm hook、zod→JSON Schema、執行流程與結果截斷
  platforms/
    discord/                    @agent-messenger-tools/discord  43 個 Discord tools（@discordjs/rest + discord-api-types）
    telegram/                   （預留，尚未建立）
sdk-tools/                      tools → agent SDK
  pi/                           @agent-messenger-tools/pi       → @earendil-works/pi-agent-core 1.10.0 的 AgentTool
  vercel/                       @agent-messenger-tools/vercel   → Vercel AI SDK（ai 7.x）的 tool()
cli/                            @agent-messenger-tools/cli      `amt`：每個 tool 一個子命令，由 zod schema 產生
```

依賴方向：`sdk-tools/*` 和 `cli` 只依賴 `shared`，彼此無關；`shared` 不知道有哪些使用端。`platforms/*` 只依賴 `core`，`pi` / `vercel` 只依賴 `core`，`cli` 依賴 `core` + 各平台。

## core

```ts
import { defineTool, toolFactory, executeTool } from '@agent-messenger-tools/core'
import { z } from 'zod'

type Ctx = { api: MyApi }
const tool = toolFactory<Ctx>() // 綁定 context 型別

export const deleteThing = tool({
  name: 'delete_thing',
  description: 'Delete a thing.',
  params: z.object({ id: z.string() }),
  // 回傳要讓人確認的摘要，或 false 表示這次不用確認；可以是 async
  confirm: ({ id }) => `刪除 ${id}`,
  run: async ({ id }, { api }) => api.delete(id),
})
```

- `ConfirmHook`：`(summary, { tool, params }) => boolean | Promise<boolean>`，由宿主注入（Discord 按鈕、TTY、Web UI…）。
- **沒有注入 hook 時，需要確認的呼叫一律拒絕**，破壞性操作不會在沒人同意下執行。
- `executeTool(tool, rawParams, ctx, { confirm, skipConfirm, maxResultChars, onEvent })`：parse（套用 default）→ confirm → run → JSON 序列化並截斷（預設 12,000 字）。`run` 丟出的錯誤原樣 rethrow，交給各 SDK 處理。
- `toJsonSchema(schema)`：`io: 'input'`（有 default 的欄位對模型是 optional），並移除 `$schema`。

## discord

```ts
import { createDiscordContext, discordTools } from '@agent-messenger-tools/discord'

const ctx = createDiscordContext({
  token: process.env.DISCORD_TOKEN!,
  guildId: '123456789012345678',
  reason: 'Agent request by alice (1234…)', // 寫進 audit log
})
```

Context 只有 `{ rest, guildId, reason }`。`rest` 可以傳任何有 `get/post/put/patch/delete` 的物件，例如既有 discord.js client 的 `client.rest`。所有工具都限定在 `guildId` 這個伺服器，傳入其他伺服器的頻道或邀請會被當作找不到。

工具清單、與 discord.js 版本的差異見 [shared/platforms/discord/README.md](shared/platforms/discord/README.md)。

## pi adapter

```ts
import { Agent } from '@earendil-works/pi-agent-core'
import { toAgentTools } from '@agent-messenger-tools/pi'

const agent = new Agent({
  initialState: {
    tools: toAgentTools(discordTools, ctx, {
      confirm: (summary) => askWithButtons(message, summary),
      onEvent: (event) => log(event),
    }),
    // ...
  },
  // 讓變更依模型要求的順序執行，確認提示一次只出現一個
  toolExecution: 'sequential',
})
```

被拒絕時回傳給模型的文字是 `DECLINED_MESSAGE`（「沒有變更，除非再次要求否則不要重試」）。也可以用 `executionMode: 'sequential'` 只對這些工具設定。

## Vercel AI SDK adapter

```ts
import { streamText } from 'ai'
import { toAiTools, approvalSummary } from '@agent-messenger-tools/vercel'

const tools = toAiTools(discordTools, ctx) // 預設 approval: 'needsApproval'
const result = streamText({ model, tools, prompt })
```

兩種確認模式：

| `approval` | 行為 |
| --- | --- |
| `'needsApproval'`（預設） | 需要確認的呼叫設 `needsApproval`（依參數判斷，例如 `send_message` 只有 `mentions: 'everyone'` 才需要）。SDK 會停下來產生 tool-approval-request，由你的 UI 回覆；核准後執行時不會再問一次。`approvalSummary(tool, input, ctx)` 取得要顯示給使用者的摘要。 |
| `'hook'` | 不用 SDK 的 approval 流程，`execute` 內呼叫注入的 `confirm` hook，行為和 pi adapter 相同。 |

`inputSchema` 直接傳 zod 4 schema（ai 7 支援 Standard Schema），`execute` 回傳截斷後的 JSON 字串。

## CLI

```powershell
pnpm build
$env:DISCORD_TOKEN = '<bot token>'
node cli/dist/bin.js discord --help
node cli/dist/bin.js discord list-channels --guild 123456789012345678
node cli/dist/bin.js discord set-channel-permissions --channel-id 1… --target-id 2… --target-type role --allow ViewChannel,SendMessages
node cli/dist/bin.js discord delete-channel --channel-id 1… --yes
```

- 子命令與旗標由每個 tool 的 zod schema（經 JSON Schema）自動產生：`channelId` → `--channel-id`，數字自動轉型，布林可用 `--no-xxx`，陣列可重複或用逗號分隔，nullable 欄位傳 `null` 清除。也可用 `--json '{...}'` 一次給整包參數。
- 參數在讀取 token 前先用 zod 驗證。
- 需要確認的操作：TTY 下詢問 `[y/N]`（提示印在 stderr，stdout 保持純 JSON）；非 TTY 必須加 `--yes`，否則以 exit code 2 取消。
- Token：`DISCORD_TOKEN`，或設定檔的 `discord.token`。伺服器：`--guild`、`DISCORD_GUILD_ID` 或 `discord.guildId`。
- 設定檔：`AMT_CONFIG`，預設 Windows `%APPDATA%\agent-messenger-tools\config.json`，其他平台 `~/.config/agent-messenger-tools/config.json`：

  ```json
  { "discord": { "token": "...", "guildId": "123456789012345678" } }
  ```

- Exit code：0 成功、1 錯誤、2 使用者取消。

新增平台只要在 `cli/src/platforms.ts` 加一筆，命令會從該平台的 tools 自動產生。

## 開發

```powershell
pnpm install
pnpm build      # tsc -b（project references）
pnpm test       # vitest，直接跑 src，不需先 build
pnpm typecheck  # 套件 + 測試檔
```

全部是 ESM、TypeScript 5.9、zod 4。套件版本 0.1.0、`private: true`，npm scope 暫定 `@agent-messenger-tools/*`，尚未發佈。

## 新增平台（例如 Telegram）

1. 建 `shared/platforms/telegram`，定義 context（例如 `{ api, chatId }`）與 `toolFactory<TelegramContext>()`。
2. 用 `tool({ name, description, params, confirm?, run })` 寫工具，匯出 `telegramTools`。
3. 在 CLI 的 `platforms.ts` 加一筆。pi／Vercel adapter 不用改。
