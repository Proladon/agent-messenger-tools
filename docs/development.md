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
3. 在 `cli/src/platforms.ts` 加一筆，命令會從該平台的 tools 自動產生；提供 `login` 就會有 `amt <platform> login`、`logout` 和 `use`，並自動列入 `amt auth status`；提供 `resolverFor` 短旗標就能填名稱。`sdk-tools` 不用改。
4. 更新根目錄 `tsconfig.json`、`tsconfig.test.json`、`vitest.config.ts`。
5. 更新 `skills/amt/SKILL.md`：`description` 加上新平台的觸發情境；平台專屬的內容變多時拆到 `skills/amt/references/<平台>.md`。

## 維護 agent skill

`skills/amt/SKILL.md` 用 `npx skills add` 直接從 GitHub 的 `main` 安裝，不跟著 npm 發版：push 後新安裝的人就會拿到，已安裝的要跑 `npx skills update`。依賴 CLI 新行為的修改，要和該版 CLI 一起推。

- 指令與旗標清單不寫進 skill，讓 agent 查 `--help`；只寫 help 看不出來的事（確認流程、權限、分頁、陷阱）。
- 改了以下行為要同步更新：exit code、`--yes` 與 `[confirm]`、名稱解析、`amt auth status`、登入流程、範例用到的旗標。
- 新增沒有 `confirm` 但有破壞性的工具時，加進 skill 的「Unguarded commands」。

## 新增 agent SDK

在 `sdk-tools/<name>` 建套件，只依賴 `@agent-messenger-tools/core`，用 `executeTool` 包每個 tool。不要依賴任何平台套件。

## 發佈

升版與發布流程見 [release.md](release.md)。
