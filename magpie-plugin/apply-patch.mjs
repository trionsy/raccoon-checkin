/**
 * 给 Magpie 的 raccoon 插件打「自动领每日积分」补丁
 * =================================================
 * Magpie 的 @magpie-community/opencode-raccoon-auth 插件本身不处理阿里云
 * 滑块验证码，遇到每天需要手动领取的每日积分只返回 captcha。
 * 这个脚本会：
 *   1. 备份 index.mjs → index.mjs.bak-orig（只备份一次，保留原始版本）
 *   2. 在 index.mjs 里插入 localAutoClaim / performCheckInWithAutoClaim 两个函数
 *   3. 把 auth.checkin 里两处 performCheckIn(a, saveAuth) 调用改成走新包装
 * 之后 Magpie 的每日签到 / 「签到」/ 一键签到 就会先调本仓库的
 * lib/browser-claim.mjs（无头 Chrome + 阿里云验证码 SDK + 模拟拖滑块），
 * 把当日每日积分真正领到手；失败或不可用时自动回退到插件原本的逻辑。
 *
 * 用法：
 *   node magpie-plugin/apply-patch.mjs                    # 自动找默认路径并打补丁
 *   node magpie-plugin/apply-patch.mjs --planner-path <index.mjs 路径>
 *   node magpie-plugin/apply-patch.mjs --restore          # 从 .bak-orig 还原
 *   node magpie-plugin/apply-patch.mjs --check             # 只看有没有打补丁
 */
import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DEFAULT_INDEX = join(
  homedir(),
  ".config",
  "magpie",
  "plugins",
  "node_modules",
  "@magpie-community",
  "opencode-raccoon-auth",
  "index.mjs",
);

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const valueOf = (f) => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] || "" : "";
};

const index = valueOf("--plugin-path") || DEFAULT_INDEX;
const bak = `${index}.bak-orig`;

function patchSource() {
  // 和本地 Magpie 里实际运行的补丁保持一致的源码
  return `
// ===== LOCAL PATCH: 小浣熊每日积分自动领取 =====
// 由 raccoon-checkin 的 magpie-plugin/apply-patch.mjs 添加。
// Magpie 的 raccoon 插件原本只检查 setting_info，遇到需要验证码的每日积分
// 返回 captcha。这里在 checkin 时调用本地 lib/browser-claim.mjs（无头 Chrome +
// 阿里云验证码 SDK + 模拟拖滑块），把每日积分真正领到手。
// 可通过环境变量 RACCOON_CLAIM_SCRIPT 指定脚本路径；默认见
// DEFAULT_RACCOON_CLAIM_SCRIPT。脚本不存在或调用失败时回退到原有逻辑。
import { pathToFileURL } from "node:url"

const DEFAULT_RACCOON_CLAIM_SCRIPT = ${JSON.stringify(
    process.env.RACCOON_CLAIM_SCRIPT ||
      join(homedir(), "raccoon-checkin", "lib", "browser-claim.mjs"),
  )}

let localClaimModulePromise = null
let localClaimBusy = false
let localClaimLastAt = 0
let localClaimLastAcct = ""
const LOCAL_CLAIM_MIN_INTERVAL_MS = 60_000
const LOCAL_CLAIM_TIMEOUT_MS = 90_000

function localClaimScriptPath() {
  return process.env.RACCOON_CLAIM_SCRIPT || DEFAULT_RACCOON_CLAIM_SCRIPT
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(\`\${label} 超时（\${ms}ms）\`)), ms)),
  ])
}

async function localAutoClaim(a, context = {}) {
  const token = a?.access
  if (!token) return null
  if (localClaimBusy) return null
  const acct = usageAccount(a)
  if (acct && acct === localClaimLastAcct && Date.now() - localClaimLastAt < LOCAL_CLAIM_MIN_INTERVAL_MS) return null
  localClaimBusy = true
  try {
    const scriptPath = localClaimScriptPath()
    if (!localClaimModulePromise) {
      localClaimModulePromise = import(pathToFileURL(scriptPath).href).catch((e) => {
        localClaimModulePromise = null
        throw e
      })
    }
    const mod = await localClaimModulePromise
    if (typeof mod.claimInBrowser !== "function") return null
    const origin = mainOrigin()
    let preOpened = context.preOpened
    if (!preOpened && mod.__raccoonSharedBrowser) {
      try {
        preOpened = await withTimeout(mod.__raccoonSharedBrowser(), LOCAL_CLAIM_TIMEOUT_MS, "启动浏览器")
      } catch (e) {
        preOpened = null
      }
    }
    const r = await withTimeout(
      mod.claimInBrowser({
        token,
        origin,
        headless: process.env.RACCOON_CLAIM_HEADLESS !== "0",
        debugDir: process.env.RACCOON_CLAIM_DEBUG_DIR || "",
        preOpened: preOpened || null,
      }),
      LOCAL_CLAIM_TIMEOUT_MS,
      "浏览器领取",
    )
    if (!r) return null
    if (r.outcome === "claimed") return { outcome: "claimed", credit: Number(r.grantedPoints) || 300 }
    if (r.outcome === "already_claimed") return { outcome: "done" }
    return null
  } catch (e) {
    return null
  } finally {
    localClaimBusy = false
    localClaimLastAt = Date.now()
    localClaimLastAcct = acct
  }
}

async function performCheckInWithAutoClaim(a, save, context) {
  if (process.env.RACCOON_AUTO_CLAIM !== "0") {
    const auto = await localAutoClaim(a, context)
    if (auto) return auto
  }
  const r = await performCheckIn(a, save)
  if (r && r.outcome === "captcha") {
    try {
      const today = beijingTodayKey()
      const bills = await grantBillsToday(a.access, today)
      if (bills.some((x) => String(x?.biz_type ?? "") === "daily_grant")) {
        return { outcome: "done", message: "今日已签到" }
      }
    } catch {}
  }
  return r
}
// ===== END LOCAL PATCH =====

`;
}

function patched(src) {
  return src.includes("LOCAL PATCH") || src.includes("performCheckInWithAutoClaim");
}

function apply() {
  if (!existsSync(index)) {
    console.error(`找不到插件文件：${index}`);
    console.error("用 --plugin-path 指定 index.mjs 路径（或先在 Magpie 里安装 raccoon 插件）。");
    return 1;
  }
  let src = readFileSync(index, "utf8");
  if (patched(src)) {
    console.log(`已经打过补丁：${index}`);
    return 0;
  }
  if (!existsSync(bak)) copyFileSync(index, bak);
  const needle = "async function performCheckIn(a, save) {";
  const at = src.indexOf(needle);
  if (at < 0) {
    console.error("找不到 performCheckIn 定义，插件版本可能变了，需要手动适配。");
    return 1;
  }
  src = src.slice(0, at) + patchSource() + "\n" + src.slice(at);
  const before = (src.match(/performCheckIn\(a, saveAuth\)/g) || []).length;
  src = src.replace(/performCheckIn\(a, saveAuth\)/g, "performCheckInWithAutoClaim(a, saveAuth)");
  writeFileSync(index, src, "utf8");
  console.log(`补丁已应用：${index}`);
  console.log(`（替换了 ${before} 处调用；原文件备份在 ${bak}）`);
  return 0;
}

function restore() {
  if (!existsSync(bak)) {
    console.error(`没有备份文件：${bak}`);
    return 1;
  }
  copyFileSync(bak, index);
  console.log(`已还原：${index}`);
  return 0;
}

function check() {
  if (!existsSync(index)) {
    console.log(`插件未安装：${index}`);
    return 1;
  }
  const src = readFileSync(index, "utf8");
  const ok = patched(src);
  console.log(ok ? "已打补丁" : "未打补丁");
  console.log(`备份存在：${existsSync(bak)}`);
  return ok ? 0 : 2;
}

if (has("--help") || has("-h")) {
  console.log("用法：node magpie-plugin/apply-patch.mjs [--plugin-path index.mjs路径] [--check] [--restore]");
  process.exit(0);
}
process.exit(has("--check") ? check() : has("--restore") ? restore() : apply());
