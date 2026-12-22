# 開發

```powershell
pnpm install
pnpm build      # tsc -b（project references）
pnpm test       # vitest，直接跑 src，不需先 build
pnpm typecheck  # 套件 + 測試檔
```

- 全部是 ESM、TypeScript 5.9、zod 4。
- 套件發佈在 npm 的 `@agent-messenger-tools/*` scope；根目錄 `package.json` 為 `private`，不發佈。
- 測試透過 `vitest.config.ts` 的 alias 直接指到各套件的 `src`；型別檢查用 `tsconfig.test.json` 的 `paths`。新增套件時兩邊都要加。
- 新增套件也要加進根目錄 `tsconfig.json` 的 `references`。

## 新增平台（例如 Telegram）

1. 建 `shared/platforms/telegram`，定義 context（例如 `{ api, chatId }`）與 `toolFactory<TelegramContext>()`。
2. 用 `tool({ name, description, params, confirm?, run })` 寫工具，匯出 `telegramTools`。
3. 在 `cli/src/platforms.ts` 加一筆，命令會從該平台的 tools 自動產生；提供 `login` 就會有 `amt <platform> login`，並自動列入 `amt auth status`；提供 `resolverFor` 短旗標就能填名稱。`sdk-tools` 不用改。
4. 更新根目錄 `tsconfig.json`、`tsconfig.test.json`、`vitest.config.ts`。

## 新增 agent SDK

在 `sdk-tools/<name>` 建套件，只依賴 `@agent-messenger-tools/core`，用 `executeTool` 包每個 tool。不要依賴任何平台套件。

## 發佈

升版與發布流程見 [release.md](release.md)。
