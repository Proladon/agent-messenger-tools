# 架構

## 目錄結構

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
skills/                         給 agent 安裝的 skill（`npx skills add`），不發布到 npm
  amt/                          教 agent 使用 `amt`
docs/                           給維護者／agent 看的文件
```

依賴方向：

- `shared/platforms/*` 只依賴 `shared/core`。
- `sdk-tools/*` 只依賴 `shared/core`，不知道有哪些平台。
- `cli` 依賴 `shared/core` 和各平台。
- `shared` 不知道有哪些使用端；`sdk-tools` 和 `cli` 彼此無關。

pnpm workspace 由 `pnpm-workspace.yaml` 的 glob 決定（`shared/core`、`shared/platforms/*`、`sdk-tools/*`、`cli`），新平台放在 `shared/platforms/` 底下就會被收進去。

## core

```ts
import { toolFactory } from '@agent-messenger-tools/core'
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
- 確認被拒絕時，`executeTool` 回傳 `DECLINED_MESSAGE`（告訴模型沒有任何變更，除非使用者再次要求否則不要重試）。
- `executeTool(tool, rawParams, ctx, { confirm, skipConfirm, maxResultChars, onEvent })`：parse（套用 default）→ confirm → run → JSON 序列化並截斷（預設 12,000 字）。`run` 丟出的錯誤原樣 rethrow，交給各 SDK 處理。
- `toJsonSchema(schema)`：`io: 'input'`（有 default 的欄位對模型是 optional），並移除 `$schema`。

## sdk-tools

- **pi**：`toAgentTools` 對每個 tool 呼叫 `executeTool`；被拒絕時回傳 core 的 `DECLINED_MESSAGE` 給模型。
- **vercel**：`inputSchema` 直接傳 zod 4 schema（ai 7 支援 Standard Schema），`execute` 回傳截斷後的 JSON 字串。`approval: 'needsApproval'` 時用 tool 的 `confirm` 判斷 `needsApproval`，核准後執行時 `skipConfirm`；`approval: 'hook'` 時在 `execute` 內呼叫注入的 `confirm`。

## cli

- 子命令與旗標由每個 tool 的 zod schema 經 `toJsonSchema` 產生（`cli/src/args.ts`）。
- `xxxId` 參數另有短旗標 `--xxx`，可填 ID 或名稱；和其他旗標撞名就不產生。值不符合該參數的 schema 時才當成名稱，用平台的 `resolverFor(tool, param)` 查出 ID，在確認提示之前完成。名稱解析只在 CLI，工具本身仍只收 ID，避免模型用名稱選錯目標。
- 參數在讀取 token 前先用 zod 驗證。
- 確認提示印在 stderr，stdout 保持純 JSON。
- 平台註冊在 `cli/src/platforms.ts`：每個平台提供 `tools`、`createContext`、`credentialsHelp`，以及選填的 `login`、`resolverFor`。
- `amt auth status`（`cli/src/auth.ts`）：對每個有 `login` 的平台檢查每個帳號的 token 與預設伺服器。`auth` 因此是保留字，不能當平台名稱。
- `amt <platform> login`（`cli/src/login.ts`）：平台的 `login.verify` 驗證 token 成功後才寫入設定檔。刻意不提供 `--token` 旗標，避免 token 留在 shell history。
- 多帳號：名為 `default` 的帳號存在設定檔的 `<platform>` 最上層（和舊格式相同），其他帳號存在 `<platform>.accounts.<name>`。`amt <platform> use`（`cli/src/use.ts`）把沒加 `--account` 時要用的名稱寫進 `<platform>.defaultAccount`，沒有這個欄位就是 `default`。`logout`（`cli/src/logout.ts`）刪掉目前的預設帳號時會保留 `defaultAccount`，讓指令報錯，而不是悄悄換成另一個 bot。平台的 `createContext` 用 `credentialScope` 取得憑證；指定 `--account` 時不看環境變數，避免用錯 bot。
