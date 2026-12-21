# 發版流程

照著下面的步驟升版並發布到 npm。發布由 GitHub Actions 透過 npm Trusted Publishing（OIDC）完成，不需要 npm token，也不需要在本機 `npm login`。

## 發布的套件

5 個套件一律同時發布、版本號保持一致：

| 套件 | 目錄 |
| --- | --- |
| `@agent-messenger-tools/core` | `shared/core` |
| `@agent-messenger-tools/discord` | `shared/platforms/discord` |
| `@agent-messenger-tools/pi` | `sdk-tools/pi` |
| `@agent-messenger-tools/vercel` | `sdk-tools/vercel` |
| `@agent-messenger-tools/cli` | `cli` |

根目錄的 `package.json` 是 `private`，不發布，版本號不用動。

## 流程概觀

```
升版（scripts/bump-version.mjs）→ build / test / dry-run → commit + push main
→ 打 tag vX.Y.Z 並 push → GitHub Actions「Publish」→ 確認 npm 上的版本
```

## 步驟

### 0. 前置檢查

```sh
git checkout main
git pull
git status            # 必須乾淨
npm view @agent-messenger-tools/core version   # 目前最新版本
git tag --list 'v*'   # 已用過的 tag
```

- 工作目錄不乾淨就先停下來問使用者。
- 要發布的變更必須已經在 `main` 上。

### 1. 決定版本號

依 semver 決定新版本，問不清楚就問使用者。目前是 0.x：

| 變更 | 0.x 時 | 1.0 之後 |
| --- | --- | --- |
| 破壞性變更（改名、刪工具、改參數或回傳格式） | minor：0.1.0 → 0.2.0 | major |
| 新增工具或功能，相容 | minor 或 patch | minor |
| 修 bug、文件、內部重構 | patch：0.1.0 → 0.1.1 | patch |

預發布版本用 `0.2.0-beta.0` 這種格式。注意：`scripts/publish.sh` 一律用 `latest` tag 發布，預發布版本也會變成 `latest`。要發預發布版先跟使用者確認。

已發布過的版本號不能重用，就算 unpublish 也一樣。

### 2. 升版

```sh
node scripts/bump-version.mjs 0.2.0
```

這會把 5 個套件的 `version` 都改成同一個值。套件之間的相依是 `workspace:*`，發布時會自動換成實際版本號，不用手動改。

### 3. 本機驗證

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
DRY_RUN=1 bash scripts/publish.sh
```

- 上面的指令要在 bash 執行，Windows 用 Git Bash。PowerShell 不支援 `DRY_RUN=1 cmd` 這種寫法。
- dry-run 應列出 5 行 `+ @agent-messenger-tools/<name>@<新版本>`，不會真的上傳。
- 任何一步失敗就修好再繼續，不要跳過。

### 4. Commit 並 push main

```sh
git add -A
git commit -m "chore: release v0.2.0"
git push origin main
```

### 5. 打 tag 觸發發布

tag 必須是 `v` 加上套件版本號，否則 workflow 會在發布前失敗。

```sh
git tag v0.2.0
git push origin v0.2.0
```

### 6. 等 workflow 跑完

```sh
gh run list --workflow publish.yml --limit 1
gh run watch <run-id> --exit-status
```

workflow：`.github/workflows/publish.yml`。步驟是 install → build → test → `scripts/publish.sh`。

### 7. 確認發布結果

```sh
npm view @agent-messenger-tools/core version
npm view @agent-messenger-tools/discord version
npm view @agent-messenger-tools/pi version
npm view @agent-messenger-tools/vercel version
npm view @agent-messenger-tools/cli version
```

剛發布完 registry 可能要幾分鐘才查得到，查不到就等一下再查。

如果使用者要求，可以再到 GitHub 建 release：

```sh
gh release create v0.2.0 --generate-notes
```

## 出錯時

| 狀況 | 處理 |
| --- | --- |
| `Version mismatch: ... tag is vX` | tag 和套件版本不一致。刪掉遠端與本機的 tag（`git push origin :refs/tags/vX` 再 `git tag -d vX`），修好版本後重新打 tag。 |
| build 或 test 失敗 | 同上刪 tag，在 `main` 修好、commit、push，再打同一個 tag。這時還沒有任何套件發布。 |
| 只發布了一部分套件 | 直接重跑 workflow：`gh run rerun <run-id>`。`publish.sh` 會略過已經發布的版本。 |
| `npm publish` 回 401、403、404 或 OIDC 錯誤 | 通常是該套件沒設定 Trusted Publisher。停下來請使用者檢查（見下方「一次性設定」），不要改用 token。 |
| 發布的內容有錯 | 不要 unpublish。修好後發一個新的 patch 版本。必要時請使用者執行 `npm deprecate`。 |

## 不要做的事

- 不要在本機執行 `npm publish`、`pnpm publish` 或 `pnpm release`。這些都需要使用者本人做 2FA，agent 不能代做。
- 不要建立或使用 npm token，也不要把 token 放進 GitHub secrets。
- 不要修改已經 push 的 tag 指向的 commit，除非它對應的版本還沒發布（見「出錯時」）。
- 不要只升部分套件的版本。

## 一次性設定（已完成，供參考）

- npm org：`agent-messenger-tools`
- 每個套件都已在 npmjs.com 設定 Trusted Publisher：GitHub Actions，repository `Proladon/agent-messenger-tools`，workflow `publish.yml`，可以 publish 和 stage publish。
- 新增套件時，要先由使用者手動發布第一版（`npm login` 後在該套件目錄執行 `pnpm publish`），然後：
  1. 為新套件設定 Trusted Publisher：`npm trust github <name> --file publish.yml --repo Proladon/agent-messenger-tools --allow-publish`。本機 npm 沒有 `trust` 指令就用 `npx npm@12 trust ...`，過程要使用者做 2FA。
  2. 把新套件加進 `scripts/publish.sh`、`scripts/bump-version.mjs` 的套件清單，以及本文件的套件表。

## 手動發布（備用，只能由使用者執行）

```sh
npm login
pnpm release   # clean → build → test → pnpm -r publish，每個套件都要做 2FA
```
