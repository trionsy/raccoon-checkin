# 小浣熊多账号每日积分自动领取（本地 Windows 版）

基于 [Bring5/raccoon-checkin](https://github.com/Bring5/raccoon-checkin)（MIT）本地化：
- 用无头 Chrome 打开小浣熊网页，注入阿里云验证码 SDK，模拟真实鼠标轨迹拖滑块，在 `captchaVerifyCallback` 里立刻提交 `daily-claim`；
- 多账号一次跑完（`XHX_ACCOUNTS` JSON 数组），某个账号失败不影响其它账号；
- 已领取自动跳过（幂等）；
- 不需要 GitHub、不需要服务器，直接在 Windows 上跑。

## 目录

- `checkin.mjs` / `multi-checkin.mjs` —— 单号 / 多号签到入口（来自上游）
- `lib/browser-claim.mjs` —— 浏览器 + 滑块验证码实现（来自上游）
- `scripts/login.mjs` —— 登录一个号，抓 `xhx_token`
- `scripts/login-multi.mjs` —— 依次登录多个号，写入 `tokens.json`（本仓库新增）
- `run-checkin.ps1` —— 本地一键签到脚本（本仓库新增）
- `tokens.json` —— 账号 token（**不要提交、不要发给别人**，已 gitignore）
- `result.json` —— 最近一次签到结果

## 第一次使用

1. 安装依赖（已装过可跳过）：

   ```powershell
   cd <你的路径>\raccoon-checkin
   npm install
   ```

   需要本机有 Google Chrome（已检测到 `C:\Program Files\Google\Chrome\Application\chrome.exe`）。

2. 登录账号（每个号在弹窗里扫码/手机号登录一次）：

   ```powershell
   node scripts/login-multi.mjs --count 6
   ```

   每登录成功一个号自动保存 token 并关窗，然后自动弹下一个窗口，直到 6 个都登录完。
   也可以重复 `npm run login` 手动登录单号，再把 token 粘到 `tokens.json`。

3. 先只读巡检（不触发领取）：

   ```powershell
   node multi-checkin.mjs --status
   ```

4. 正式签到：

   ```powershell
   node multi-checkin.mjs
   ```

   或者直接跑 `run-checkin.ps1`（它自己读 `tokens.json`，把 `XHX_ACCOUNTS` 传给脚本）。

## 定时（每天自动跑）

在 Windows 任务计划程序里建一个任务，或者用 PowerShell 注册：

```powershell
schtasks /Create /TN "RaccoonCheckin" /TR "powershell -NoProfile -ExecutionPolicy Bypass -File <你的路径>\raccoon-checkin\run-checkin.ps1" /SC DAILY /ST 08:20 /F
```

时间按需改（例如 `08:20`）。也可以直接在任务计划程序图形界面里建。

## token 过期

`xhx_token` 约 30 天有效。到期前 `--status` 的输出会提示 `daysLeft`；过期后重新跑 `scripts/login-multi.mjs --resume` 登录失效的号即可（它会追加/更新 `tokens.json`）。

## 上游脚本说明

`XHX_ACCOUNTS` 格式（`tokens.json` 里的 `accounts` 数组）：

```json
[
  { "name": "账号1", "token": "eyJ..." },
  { "name": "账号2", "token": "eyJ..." }
]
```

`run-checkin.ps1` 会自动把 `tokens.json` 里的 `accounts` 转成 `XHX_ACCOUNTS` 环境变量。

## 与 Magpie 集成（自动签到并入 Magpie）

已在 Magpie 的 raccoon 插件（`%USERPROFILE%\.config\magpie\plugins\node_modules\@magpie-community\opencode-raccoon-auth\index.mjs`）里打了本地补丁：

- `auth.checkin` 钩子会先调本目录的 `lib/browser-claim.mjs`（无头 Chrome + 阿里云验证码 SDK + 模拟拖滑块），把当日每日积分真正领到手；
- 领到返回 `claimed`（+300），当天已领返回 `done`；本地脚本失败/不可用时回退到插件原有逻辑（返回 `captcha` 提示手动领）；
- 整个 Magpie 进程只启动一个无头 Chrome，多个账号依次复用；同一时间只跑一个账号，60 秒内不重复启动；单次超时 90 秒（Magpie 给每个账号 10 分钟预算）。

启用方式：Magpie 用量页点「签到」按钮 / 一键签到 / 每天的自动签到都会走这条路径。

相关文件：
- 原插件备份：`index.mjs.bak-orig`（同目录）
- 本地脚本备份：`lib\browser-claim.mjs.bak-orig`
- 环境变量：`RACCOON_AUTO_CLAIM=0` 关闭浏览器自动领取（回到原逻辑）；`RACCOON_CLAIM_SCRIPT` 可改脚本路径；`RACCOON_CLAIM_HEADLESS=0` 改成有头（看得到 Chrome 窗口，方便调试）

注意：
- Magpie 更新该插件时会覆盖 `index.mjs`，补丁会失效；届时重新打补丁即可（补丁代码在 `magpie-plugin/` 目录里，见其 README）。
- 插件日志会出现在 Magpie 的 bun 子进程日志里（`[browser] ...` / `[captcha] init ok ...`）。
- 如果 Magpie 日志里出现 `验证码初始化失败` 或 `浏览器领取超时`，说明阿里云风控变严或网络问题，会退回原逻辑并显示「需要验证码」。
