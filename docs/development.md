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
3. 在 `cli/src/platforms.ts` 加一筆，命令會從該平台的 tools 自動產生。`sdk-tools` 不用改。
4. 更新根目錄 `tsconfig.json`、`tsconfig.test.json`、`vitest.config.ts`。

## 新增 agent SDK

在 `sdk-tools/<name>` 建套件，只依賴 `@agent-messenger-tools/core`，用 `executeTool` 包每個 tool。不要依賴任何平台套件。

## 發佈

用 GitHub Actions 加 npm Trusted Publishing（OIDC）自動發佈，不需要 npm token，發佈時會附上 provenance。

1. 所有套件一起升版（`version` 保持一致），commit 並推上 `main`。
2. 打 tag 並推上去，tag 要和版本一致，例如：`git tag v0.2.0 && git push origin v0.2.0`。
3. `.github/workflows/publish.yml` 會依序 build → test → `scripts/publish.sh`。

`scripts/publish.sh` 用 `pnpm pack` 把 `workspace:*` 換成實際版本號，再用 `npm publish` 發佈 tarball。已發佈過的版本會略過；tag 和套件版本不一致時會直接失敗。本機可以用 `DRY_RUN=1 bash scripts/publish.sh` 試跑。

### 一次性設定

npmjs.com 上每個套件（core、discord、pi、vercel、cli）都要到 Settings → Trusted Publisher 選 GitHub Actions，填：

- Organization or user：`Proladon`
- Repository：`agent-messenger-tools`
- Workflow filename：`publish.yml`

設定好之後，建議把套件的 Publishing access 改成「Require two-factor authentication and disallow tokens」。

### 手動發佈（備用）

`npm login` 後執行 `pnpm release`，每個套件都要通過一次 2FA 驗證。
