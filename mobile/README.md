# 手机端：小浣熊多账号每日积分自动领取（Auto.js 版）

电脑端用无头 Chrome 拖阿里云滑块，手机端同理——用 **Auto.js / AutoX.js** 跑一个脚本：
内置 WebView 打开小浣熊网页 → 注入阿里云验证码 SDK → 用**手势**按真实轨迹拖滑块 → 在验证码回调里提交 `daily-claim`。

## 为什么是这个方案

- 安卓 App 类项目（如 SigninHub）源码里**没有小浣熊签到实现**，也没有任何验证码处理；
- 真正解决「阿里云滑块」的只有 Bring5/raccoon-checkin 的「浏览器 + 注入 SDK + 模拟轨迹」思路，手机端用 WebView 复刻同一套逻辑即可；
- Auto.js 系是安卓上最成熟的开源 JS 自动化工具，自带 WebView、手势、定时任务，**不用自己编 APK**。

## 文件

| 文件 | 作用 |
|---|---|
| `raccoon-checkin.js` | 主脚本（Auto.js 4.1 / AutoX.js / AutoJs6 均可） |
| `tokens.json` | 账号 token（从电脑端拷贝，或手机浏览器抓 `xhx_token`） |
| `AutoX-v6.6.8-arm64-v8a.apk` | AutoX.js 安装包（手机安装用；arm64 手机用这个） |

## 手机操作步骤

1. **装 AutoX.js**：把 `AutoX-v6.6.8-arm64-v8a.apk` 传到手机安装
   （若手机是 32 位老机型，用 `Autox-v6-armeabi-v7a-release-v6.6.8.apk`，见下方下载命令）。
   首次运行需授权：**悬浮窗**（看日志）、**自启动/后台运行**（定时任务需要）。
2. **放脚本**：把 `raccoon-checkin.js` 和 `tokens.json` 放到手机
   `/storage/emulated/0/脚本/`（AutoX 默认脚本目录），或用 AutoX 的「导入」。
3. **运行**：AutoX 里打开 `raccoon-checkin.js` 点运行。脚本会：
   - 弹出控制台日志，显示每个账号的进度；
   - 自动打开小浣熊页面、点「安全验证」、拖滑块、领取；
   - 全部跑完 toast 提示「成功 N/M」。
4. **定时**：AutoX 首页 → 定时任务 → 新建 → 选 `raccoon-checkin.js`，时间 08:20，每天一次。
   需要允许「自启动」和「后台弹出界面」，否则息屏后可能被杀。

## token 从哪来

- 电脑上跑过 raccoon-checkin 的话，直接拷 `tokens.json`（与 PC 版格式一致）；
- 或者手机浏览器登录 xiaohuanxiong.com → 复制 Cookie 里的 `xhx_token` 值 → 按 `tokens.json` 格式填入；
- token 约 30 天过期，过期后重新登录更新（PC 端 `node scripts/login-multi.mjs --resume` 或手机重新抓）。

## 已知限制

- 脚本用 `ui` 模式 + `evaluateJavascript`，需要 Auto.js 4.1+ / AutoX.js / AutoJs6 的 WebView 支持（都已具备）；
- 阿里云风控按设备指纹判分：如果连续失败，脚本会自动换刷新滑块重试 3 次；仍失败就跳过该账号，不影响其它账号；
- 手机锁屏后 WebView 可能被冻结，**建议把定时任务设成亮屏或充电时**，或让 AutoX 申请「后台弹出界面」权限；
- 这是非官方脚本，接口/风控变化可能失效，仅用于自己账号。

## 下载其它架构的 AutoX（可选）

```powershell
# 32 位（armeabi-v7a）
curl -L -o Autox-v6-armeabi-v7a-release-v6.6.8.apk https://github.com/autox-community/AutoX/releases/download/v6.6.8/Autox-v6-armeabi-v7a-release-v6.6.8.apk
# 通用（universal）
curl -L -o Autox-v6-universal-release-v6.6.8.apk https://github.com/autox-community/AutoX/releases/download/v6.6.8/Autox-v6-universal-release-v6.6.8.apk
```
