#!/usr/bin/env node
/**
 * 小浣熊多账号登录助手
 *
 * 依次打开真实 Chrome 窗口，让用户登录多个小浣熊账号，每登录成功一个就
 * 把 xhx_token 保存到 tokens.json（项目根目录，已 gitignore）。
 *
 * 用法:
 *   node scripts/login-multi.mjs               依次登录，直到所有账号登录完
 *   node scripts/login-multi.mjs --count 6     目标账号数（默认 6）
 *   node scripts/login-multi.mjs --out tokens.json
 *   node scripts/login-multi.mjs --resume      从已有 tokens.json 继续追加
 *
 * 环境变量:
 *   XHX_ORIGIN                默认 https://xiaohuanxiong.com
 *   XHX_BROWSER_CHANNEL       默认 chrome
 *   XHX_LOGIN_TIMEOUT_MINUTES 每个账号等待登录的分钟数（默认 5）
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { chromium } from "playwright";
import { tokenInfo } from "../lib/token.mjs";

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const valueOf = (flag, fallback = "") => {
  const index = argv.indexOf(flag);
  return index >= 0 ? argv[index + 1] || fallback : fallback;
};

if (has("--help") || has("-h")) {
  console.log(`用法: node scripts/login-multi.mjs [--count 6] [--out tokens.json] [--resume]

依次打开 Chrome 窗口，用手机号/验证码或扫码登录小浣熊：
- 登录成功（检测到 xhx_token）后自动保存并关闭当前窗口；
- 接着自动打开下一个窗口，直到达到 --count 个账号；
- 想跳过某个账号直接关闭该窗口即可（最多等 timeout 分钟）。`);
  process.exit(0);
}

const origin = (process.env.XHX_ORIGIN || "https://xiaohuanxiong.com").replace(/\/+$/, "");
const channel = process.env.XHX_BROWSER_CHANNEL || "chrome";
const timeoutMinutes = Number(process.env.XHX_LOGIN_TIMEOUT_MINUTES || 5);
const outPath = valueOf("--out", "tokens.json");
const targetCount = Number(valueOf("--count", "6")) || 6;
const resume = has("--resume");

function readExisting() {
  if (!existsSync(outPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(outPath, "utf8"));
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed.accounts)) return parsed.accounts;
  } catch {
    // 忽略损坏的文件，从空开始
  }
  return [];
}

function save(list) {
  writeFileSync(
    outPath,
    `${JSON.stringify({ accounts: list }, null, 2)}\n`,
    "utf8",
  );
}

async function loginOnce() {
  const browser = await chromium.launch({
    channel,
    headless: false,
    args: ["--disable-blink-features=AutomationControlled", "--no-sandbox"],
  });
  try {
    const context = await browser.newContext({
      locale: "zh-CN",
      timezoneId: "Asia/Shanghai",
      viewport: { width: 1280, height: 860 },
    });
    const page = await context.newPage();
    await page.goto(`${origin}/login?product_code=work&lang=zh`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });

    const deadline = Date.now() + timeoutMinutes * 60_000;
    while (Date.now() < deadline) {
      if (browser.isConnected() === false) return "";
      try {
        const cookies = await context.cookies(origin);
        const found = cookies.find((cookie) => cookie.name === "xhx_token" && cookie.value);
        if (found) return found.value;
      } catch {
        // 浏览器被用户关闭
        return "";
      }
      await page.waitForTimeout(1_000).catch(() => {});
    }
    return "";
  } finally {
    await browser.close().catch(() => {});
  }
}

const accounts = resume ? readExisting() : [];
const seen = new Set(accounts.map((a) => a.token));
console.log(`已有 ${accounts.length} 个账号，目标 ${targetCount} 个。`);

let index = accounts.length;
while (accounts.length < targetCount) {
  index += 1;
  console.log(`\n===== 第 ${index} 个账号：请在 Chrome 窗口里登录（${timeoutMinutes} 分钟内）=====`);
  const token = await loginOnce();
  if (!token) {
    console.log(`第 ${index} 个账号未登录（超时或窗口被关闭），跳过。`);
    continue;
  }
  if (seen.has(token)) {
    console.log("这个账号已经登录过了，跳过。");
    continue;
  }
  const info = tokenInfo(token);
  const name = `账号${accounts.length + 1}`;
  accounts.push({
    name,
    token,
    expiresAt: info.expiresAt || null,
    daysLeft: info.daysLeft ?? null,
  });
  seen.add(token);
  save(accounts);
  console.log(`已保存 ${name}（token 到期：${info.expiresAt || "未知"}，约 ${info.daysLeft ?? "?"} 天）`);
}

console.log(`\n完成：共保存 ${accounts.length} 个账号到 ${outPath}`);
