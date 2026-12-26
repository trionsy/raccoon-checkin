# Magpie 集成：让 Magpie 的每日签到自动领到小浣熊每日积分

Magpie 的 `@magpie-community/opencode-raccoon-auth` 插件本身不处理阿里云滑块验证码，
遇到「每日积分需要手动领取」时 `auth.checkin` 只返回 `captcha`（提示去网页/客户端手动点）。

本目录的 `apply-patch.mjs` 给那个插件打一个小补丁，让 `auth.checkin` 先调本仓库的
`lib/browser-claim.mjs`（无头 Chrome + 阿里云验证码 SDK + 模拟拖滑块），把积分真正领到手：

- 领到 → `claimed`（+300）
- 当天已领 → `done`
- 失败/脚本不可用 → 回退到插件原有逻辑（`captcha`）

## 用法

```powershell
# 给本机 Magpie 的 raccoon 插件打补丁（自动找默认路径）
node magpie-plugin/apply-patch.mjs
# 看有没有打
node magpie-plugin/apply-patch.mjs --check
# 还原成原版
node magpie-plugin/apply-patch.mjs --restore
# 指定插件路径（Magpie 装在其他位置时）
node magpie-plugin/apply-patch.mjs --plugin-path D:\magpie\plugins\node_modules\@magpie-community\opencode-raccoon-auth\index.mjs
```

注意：补丁里的默认脚本路径是 `~/raccoon-checkin/lib/browser-claim.mjs`
（本仓库放在用户主目录、名为 `raccoon-checkin` 时最省事）；
否则用环境变量 `RACCOON_CLAIM_SCRIPT` 指定 `browser-claim.mjs` 的绝对路径。

## 环境变量

| 变量 | 作用 |
|---|---|
| `RACCOON_CLAIM_SCRIPT` | 指定 `browser-claim.mjs` 路径（默认 `~/raccoon-checkin/lib/browser-claim.mjs`） |
| `RACCOON_AUTO_CLAIM=0` | 关闭自动领取，退回插件原逻辑 |
| `RACCOON_CLAIM_HEADLESS=0` | 有头 Chrome（能看到窗口，方便调试） |
| `RACCOON_CLAIM_DEBUG_DIR` | 失败时保存截图/HTML 的目录 |

## 行为保护

- 整个 Magpie 进程只启动一个无头 Chrome，多个账号依次复用
- 同一时间只跑一个账号；同一账号 60 秒内不重复启动；单次 90 秒超时
- 失败一律回退原逻辑，不会把异常抛给 Magpie

## 注意

- Magpie 自动更新该插件时会覆盖 `index.mjs`，补丁会失效——重新跑一次 `apply-patch.mjs` 即可。
- 原插件备份在 `index.mjs.bak-orig`（同目录）。
- 日志在 Magpie 的 bun 子进程日志里（`[browser] ...` / `[captcha] init ok ...`）。

## 发布方式

本仓库已打上 GitHub `magpie-plugin` topic，Magpie 插件页会在几分钟到半小时内列出。
仓库根目录的 `package.json` 不是 Magpie provider 插件（是签到脚本包），所以它只作为
「带 `magpie-plugin` topic 的仓库」被索引；真正改 Magpie 行为的是上面的
`apply-patch.mjs`（给官方 raccoon 插件打补丁）。