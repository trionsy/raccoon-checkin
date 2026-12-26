/*
 * 小浣熊多账号每日积分自动领取（Auto.js / AutoX.js 手机版）
 * ============================================================
 * 原理与 PC 版 Bring5/raccoon-checkin 相同：
 *   1. 用已登录的 xhx_token 打开小浣熊网页（WebView）；
 *   2. 注入阿里云验证码 SDK（SceneId 1pkmy0x3 / prefix hk1r5l）；
 *   3. 在页面里模拟真实手指轨迹拖动滑块（手势触摸，不是鼠标）；
 *   4. 在 captchaVerifyCallback 里立刻提交 daily-claim；
 *   5. 依次处理 tokens.json 里的所有账号。
 *
 * 运行环境：
 *   - 手机安装 Auto.js 4.1 / AutoX.js / AutoJs6 任意一个；
 *   - 首次运行授权：悬浮窗（看日志）；定时任务还需自启动/后台运行权限；
 *   - 手机能正常访问 xiaohuanxiong.com；
 *   - tokens.json 放在脚本同目录，格式见下方说明。
 *
 * 用法：
 *   1. 把本文件和 tokens.json 放到手机 Auto.js 脚本目录
 *      （如 /storage/emulated/0/脚本/，或 Auto.js 默认脚本文件夹）；
 *   2. 打开脚本运行，等日志输出「全部完成」即可；
 *   3. 每天自动跑：在 Auto.js 里给本脚本设置「定时任务」，
 *      时间 08:20 左右，每天一次。
 *
 * tokens.json 格式（与 PC 版 raccoon-checkin 的 tokens.json 完全一致）：
 * {
 *   "accounts": [
 *     { "name": "账号1", "token": "eyJhbGciOi..." },
 *     { "name": "账号2", "token": "eyJhbGciOi..." }
 *   ]
 * }
 * 获取 token：电脑上跑过 raccoon-checkin 直接拷贝 tokens.json；
 * 或在手机浏览器登录 xiaohuanxiong.com，复制 Cookie 里的 xhx_token。
 */

"ui";

var ORIGIN = "https://xiaohuanxiong.com";
var CAPTCHA_SCRIPT = "https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js";
var CAPTCHA_SCENE_ID = "1pkmy0x3";
var CAPTCHA_PREFIX = "hk1r5l";
var PAGE_WAIT_MS = 4500;        // 打开页面后等页面 JS 加载
var CAPTCHA_TIMEOUT_MS = 30000; // 等验证码弹窗/滑块出现
var DRAG_ATTEMPTS = 3;          // 每个账号最多拖几次滑块
var ACCOUNT_GAP_MS = 1500;      // 账号之间间隔，避免风控

var SCRIPT_DIR = files.cwd();
var TOKENS_FILE = files.join(SCRIPT_DIR, "tokens.json");

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------
function log(msg) {
    console.log(msg);
}

function sleep(ms) {
    java.lang.Thread.sleep(ms);
}

function readTokens() {
    if (!files.exists(TOKENS_FILE)) {
        toastLog("找不到 tokens.json：" + TOKENS_FILE);
        exit();
    }
    var parsed = JSON.parse(files.read(TOKENS_FILE));
    var list = parsed.accounts || parsed;
    if (!Array.isArray(list) || list.length === 0) {
        toastLog("tokens.json 里没有账号");
        exit();
    }
    return list;
}

// 在 WebView 里执行 JS，同步等待结果
function evalJs(webView, script, timeoutMs) {
    var done = false;
    var result = null;
    var err = null;
    try {
        webView.evaluateJavascript(script, new JavaAdapter(android.webkit.ValueCallback, {
            onReceiveValue: function (value) {
                result = value;
                done = true;
            }
        }));
    } catch (e) {
        err = e;
        done = true;
    }
    var deadline = Date.now() + (timeoutMs || 15000);
    while (!done && Date.now() < deadline) {
        sleep(100);
    }
    if (err) throw err;
    if (!done) throw new Error("WebView JS 执行超时");
    return result;
}

// 执行一段 JS 并读取它写进 window.__rcJson 的 JSON 结果
function runInPage(webView, jsBody, timeoutMs) {
    var script = "(function(){try{" + jsBody + "}catch(e){window.__rcJson=JSON.stringify({ok:false,error:String(e&&e.message||e)})}})()";
    evalJs(webView, script, timeoutMs || 15000);
    return readJson(webView);
}

function readJson(webView) {
    var raw = evalJs(webView, "window.__rcJson||''", 8000);
    if (!raw) return { ok: false, error: "no result" };
    try {
        var s = JSON.parse(raw);          // evaluateJavascript 返回值本身是 JSON 编码的字符串
        if (typeof s === "string") s = JSON.parse(s);
        return s;
    } catch (e) {
        return { ok: false, error: "bad result: " + String(raw).slice(0, 200) };
    }
}

// 与 PC 版 lib/browser-claim.mjs 的 humanTrajectory 相同的思路：
// 起步慢 → 中段加速 → 末端放缓 → 越过终点一点再拉回。
function humanTrajectory(startX, startY, endX) {
    var distance = endX - startX;
    var points = [];
    function jitter(min, max) { return min + Math.random() * (max - min); }
    function addPoint(ratio, x, y, delayMs) {
        points.push({
            x: startX + distance * ratio + x,
            y: startY + y,
            delayMs: Math.max(4, delayMs)
        });
    }
    function arcPhase(count, fromRatio, toRatio, yAmplitude, flip, paceMin, paceMax, drift) {
        for (var i = 1; i <= count; i++) {
            var progress = i / count;
            var eased = progress < 0.5 ? 2 * progress * progress : 1 - 2 * Math.pow(1 - progress, 2);
            var ratio = fromRatio + (toRatio - fromRatio) * eased;
            var variance = jitter(0.85, 1.35);
            var arc = flip * yAmplitude * variance * Math.sin(progress * Math.PI);
            var sway = flip * yAmplitude * 0.4 * variance * Math.sin(progress * Math.PI * 2);
            var driftY = drift ? (i % 2 ? 0.85 : -0.55) * jitter(0.5, 1.2) : 0;
            addPoint(ratio, jitter(-0.6, 0.6), arc + sway + driftY + jitter(-0.3, 0.3), jitter(paceMin, paceMax));
        }
    }
    for (var i = 0; i < 8; i++) {
        var p = (i + 1) / 8;
        addPoint(p * 0.035, jitter(-0.8, 0.8), Math.sin(p * Math.PI) * 0.9 + jitter(-0.3, 0.3), jitter(14, 30));
    }
    arcPhase(10, 0.035, 0.165, 2.4, -1, 10, 24, true);
    points.push({
        x: startX + distance * 0.165 + jitter(-0.8, 0.8),
        y: startY + jitter(-0.9, 0.9),
        delayMs: jitter(85, 165)
    });
    arcPhase(16, 0.165, 0.545, 2.8, 1, 6, 18, true);
    arcPhase(16, 0.545, 0.9, 2.2, -1, 8, 22, true);
    arcPhase(12, 0.9, 0.982, 1.4, 1, 13, 30, false);
    addPoint(0.992 + Math.random() * 0.012, jitter(-0.5, 0.5), jitter(-1.2, 1.2), jitter(12, 22));
    addPoint(1.028 + Math.random() * 0.012, jitter(-0.4, 0.4), jitter(-1.5, 1.5), jitter(16, 30));
    points.push({ x: endX + distance * 0.007, y: startY + jitter(-0.9, 0.9), delayMs: jitter(24, 46) });
    arcPhase(8, 1.04, 1.0, 0.7, 1, 14, 28, false);
    addPoint(1.0, jitter(-0.35, 0.35), jitter(-0.6, 0.6), jitter(18, 36));
    return points;
}

// ---------------------------------------------------------------------------
// 页面内操作
// ---------------------------------------------------------------------------
function pageReadStatus(webView, token) {
    return runInPage(webView,
        "fetch('/api/web/office/v3/setting_info',{headers:{Accept:'application/json',Authorization:'Bearer " + token + "','X-Raccoon-Language':'zh'},credentials:'include'})" +
        ".then(function(r){return r.json()}).then(function(p){var d=p&&p.data||{};var c=d.daily_point_claim||{};" +
        "window.__rcJson=JSON.stringify({ok:true,status:c.status||d.daily_point_claim_status||null,available:d.available_points||null})})" +
        ".catch(function(e){window.__rcJson=JSON.stringify({ok:false,error:String(e&&e.message||e)})});",
        15000);
}

function pagePrepare(webView, token) {
    return runInPage(webView,
        "fetch('/api/web/points/v2/daily-claim/prepare',{method:'POST',credentials:'include',headers:{Accept:'application/json',Authorization:'Bearer " + token + "','Content-Type':'application/json','X-Raccoon-Language':'zh'},body:'{}'})" +
        ".then(function(r){return r.text()}).then(function(t){var p;try{p=JSON.parse(t)}catch(e){p={message:t.slice(0,200)}};" +
        "window.__rcJson=JSON.stringify({ok:!!(p&&Number(p.code)===0),code:p&&Number(p.code),claimToken:(p&&p.data&&p.data.claim_token)||null,message:(p&&p.message)||''})})" +
        ".catch(function(e){window.__rcJson=JSON.stringify({ok:false,error:String(e&&e.message||e)})});",
        20000);
}

function pageInstallCaptcha(webView, token, claimToken) {
    // 1) 加载阿里云验证码 SDK（页面里已有就复用）
    evalJs(webView,
        "new Promise(function(resolve){if(typeof window.initAliyunCaptcha==='function'){resolve(true);return;}" +
        "window.AliyunCaptchaConfig={region:'cn',prefix:'" + CAPTCHA_PREFIX + "'};" +
        "var s=document.createElement('script');s.src='" + CAPTCHA_SCRIPT + "';s.onload=function(){resolve(true)};s.onerror=function(){resolve(false)};document.head.appendChild(s);" +
        "setTimeout(function(){resolve(typeof window.initAliyunCaptcha==='function')},12000)})" +
        ".then(function(ok){window.__rcJson=JSON.stringify({ok:!!ok,has:typeof window.initAliyunCaptcha})})", 20000);
    sleep(300);
    var loaded = readJson(webView);
    log("  SDK 加载: " + JSON.stringify(loaded));
    if (!loaded || !loaded.has) return false;

    // 2) 清理旧节点 + 初始化（与 PC 版同一套配置）
    var initJs =
        "window.__rc={ready:false,error:'',claim:null,events:[]};" +
        "document.querySelectorAll('#aliyunCaptcha-window-popup,#aliyunCaptcha-mask').forEach(function(e){e.remove()});" +
        "var old=document.getElementById('rc-captcha-host');if(old)old.remove();" +
        "var host=document.createElement('div');host.id='rc-captcha-host';" +
        "var btn=document.createElement('button');btn.id='rc-captcha-button';btn.type='button';btn.textContent='安全验证';" +
        "btn.style.cssText='position:fixed;left:12px;top:12px;z-index:2147483647;padding:8px 12px';" +
        "host.appendChild(btn);document.body.appendChild(host);" +
        "window.initAliyunCaptcha({" +
        "SceneId:'" + CAPTCHA_SCENE_ID + "',mode:'popup',element:'#rc-captcha-host',button:'#rc-captcha-button',language:'cn'," +
        "slideStyle:{width:320,height:40},rem:Math.min(1,(window.innerWidth-32)/320)," +
        "getInstance:function(inst){window.__rcCaptcha=inst;window.__rc.ready=true;window.__rc.events.push('getInstance')}," +
        "captchaVerifyCallback:function(param){window.__rc.events.push('callback');" +
        "return fetch('/api/web/points/v2/daily-claim',{method:'POST',credentials:'include',headers:{Accept:'application/json',Authorization:'Bearer " + token + "','Content-Type':'application/json','X-Raccoon-Language':'zh'},body:JSON.stringify({claim_token:'" + claimToken + "',captcha_param:param})})" +
        ".then(function(r){return r.json().then(function(p){window.__rc.claim={status:r.status,payload:p};var c=Number(p&&p.code);return {captchaResult:c===0||c===1000204||c===1000206,bizResult:c===0}})}" +
        ".catch(function(e){window.__rc.error=String(e&&e.message||e);return {captchaResult:false,bizResult:false}});}," +
        "onBizResultCallback:function(v){window.__rc.events.push('biz='+v)}," +
        "onError:function(v){window.__rc.error=String(v&&v.message||v);window.__rc.events.push('err')}," +
        "onClose:function(v){window.__rc.close=String(v||'closed')}" +
        "});";
    runInPage(webView, initJs, 20000);
    sleep(1200);
    var st = pageState(webView);
    log("  captcha init ready=" + st.ready + " error=" + (st.error || ""));
    return st.ready;
}

function pageState(webView) {
    var raw = evalJs(webView,
        "JSON.stringify({ready:!!(window.__rc&&window.__rc.ready),error:(window.__rc&&window.__rc.error)||''," +
        "claim:(window.__rc&&window.__rc.claim)||null," +
        "slider:!!(function(){var s=document.getElementById('aliyunCaptcha-sliding-slider');return s&&s.offsetWidth>0})()})", 8000);
    try {
        var s = JSON.parse(raw);
        if (typeof s === "string") s = JSON.parse(s);
        return s;
    } catch (e) {
        return { ready: false, error: "state parse fail", claim: null, slider: false };
    }
}

function pageClickButton(webView) {
    evalJs(webView, "(function(){var b=document.getElementById('rc-captcha-button');if(b)b.click()})()", 5000);
}

// 滑块几何信息（CSS 像素）
function pageSliderGeometry(webView) {
    var raw = evalJs(webView,
        "JSON.stringify((function(){var s=document.getElementById('aliyunCaptcha-sliding-slider');var t=document.getElementById('aliyunCaptcha-sliding-text-box');" +
        "if(!s||!t)return null;var a=s.getBoundingClientRect(),b=t.getBoundingClientRect();" +
        "return {sx:a.x+a.width/2,sy:a.y+a.height/2,tx:b.x+b.width,vw:window.innerWidth,vh:window.innerHeight}})())", 8000);
    try {
        var s = JSON.parse(raw);
        if (typeof s === "string") s = JSON.parse(s);
        return s;
    } catch (e) {
        return null;
    }
}

function pageResetClaim(webView) {
    evalJs(webView, "(function(){if(window.__rc)window.__rc.claim=null})()", 3000);
}

function pageClickRefresh(webView) {
    evalJs(webView, "(function(){var r=document.getElementById('aliyunCaptcha-sliding-refresh');if(r)r.click()})()", 3000);
}

// ---------------------------------------------------------------------------
// 主流程：处理一个账号
// ---------------------------------------------------------------------------
function claimOne(webView, account, index, total) {
    var token = account.token;
    var name = account.name || ("账号" + (index + 1));
    log("===== [" + (index + 1) + "/" + total + "] " + name + " =====");

    // 打开页面（先写 cookie 再导航，确保登录态）
    evalJs(webView, "(function(){document.cookie='xhx_token=" + token + ";path=/;domain=.xiaohuanxiong.com';document.cookie='raccoon_token=" + token + ";path=/;domain=.xiaohuanxiong.com'})()", 5000);
    webView.loadUrl(ORIGIN + "/work/home");
    sleep(PAGE_WAIT_MS);

    // 1) 读每日积分状态
    var status = pageReadStatus(webView, token);
    log("  setting_info: " + JSON.stringify(status).slice(0, 200));
    if (status && status.ok && status.status === "claimed") {
        log("  今日已领取，跳过");
        return { ok: true, status: "already_claimed" };
    }

    // 2) prepare
    var prep = pagePrepare(webView, token);
    log("  prepare: " + JSON.stringify(prep).slice(0, 200));
    if (!prep || !prep.ok || !prep.claimToken) {
        if (prep && prep.code === 1000204) return { ok: true, status: "already_claimed" };
        return { ok: false, status: "failed", error: "prepare 失败: " + JSON.stringify(prep).slice(0, 200) };
    }

    // 3) 装验证码并点按钮
    if (!pageInstallCaptcha(webView, token, prep.claimToken)) {
        return { ok: false, status: "failed", error: "验证码 SDK 初始化失败" };
    }
    sleep(600);
    pageClickButton(webView);

    // 4) 等滑块或结果
    var deadline = Date.now() + CAPTCHA_TIMEOUT_MS;
    var st = pageState(webView);
    while (Date.now() < deadline) {
        st = pageState(webView);
        if (st.claim || st.error || st.slider) break;
        sleep(300);
    }
    if (st.claim && st.claim.payload && Number(st.claim.payload.code) === 0) {
        log("  无滑块直接领取成功");
        return { ok: true, status: "claimed" };
    }
    if (!st.slider) {
        return { ok: false, status: "failed", error: "未出现滑块: " + JSON.stringify(st).slice(0, 200) };
    }

    sleep(800);
    pageResetClaim(webView);

    var density = device.getScreenDensity();
    for (var attempt = 1; attempt <= DRAG_ATTEMPTS; attempt++) {
        if (attempt > 1) {
            pageClickRefresh(webView);
            sleep(900);
        }
        var geo = pageSliderGeometry(webView);
        if (!geo) { log("  取不到滑块位置，重试"); sleep(500); continue; }
        var startX = geo.sx;
        var startY = geo.sy;
        var endX = Math.min(geo.tx + 8, geo.vw - 3);
        var points = humanTrajectory(startX, startY, endX);
        log("  第 " + attempt + " 次拖动: " + Math.round(startX) + "→" + Math.round(endX));

        // 触摸：先轻触滑块，再用手势按轨迹拖动（物理坐标 = CSS 像素 × density）
        touchDown(startX * density, startY * density);
        sleep(120);
        for (var p = 0; p < points.length; p++) {
            touchMove(points[p].x * density, points[p].y * density);
            sleep(points[p].delayMs);
        }
        sleep(200);
        touchUp();

        // 等结果
        var waitEnd = Date.now() + 15000;
        while (Date.now() < waitEnd) {
            st = pageState(webView);
            if (st.claim || st.error) break;
            sleep(400);
        }
        if (st.claim) {
            var payload = st.claim.payload || {};
            var code = Number(payload.code);
            log("  claim code=" + code + " msg=" + (payload.message || ""));
            if (code === 0) return { ok: true, status: "claimed", granted: payload.data && payload.data.granted_points };
            if (code === 1000204) return { ok: true, status: "already_claimed" };
            log("  领取失败 code=" + code + "，重试");
            pageResetClaim(webView);
            continue;
        }
        log("  滑块验证未通过，重试");
    }
    return { ok: false, status: "failed", error: "滑块验证未通过" };
}

// ---------------------------------------------------------------------------
// UI + 入口
// ---------------------------------------------------------------------------
// 用字符串写布局（不依赖 E4X，Auto.js 4.1 / AutoX.js / AutoJs6 都能解析）
ui.layout(
    "<vertical>" +
    "<text id=\"title\" text=\"小浣熊多账号签到\" textSize=\"18sp\" textStyle=\"bold\" padding=\"12 10 12 4\" />" +
    "<text id=\"subtitle\" text=\"运行中，请看控制台日志\" textSize=\"13sp\" padding=\"12 0 12 6\" />" +
    "<webview id=\"webView\" w=\"*\" h=\"0\" layout_weight=\"1\" />" +
    "</vertical>"
);

var accounts = readTokens();
log("共 " + accounts.length + " 个账号，开始小浣熊签到");
console.show();
console.setPosition(100, 100);

var webView = ui.webView;
try {
    webView.getSettings().setJavaScriptEnabled(true);
    webView.getSettings().setDomStorageEnabled(true);
    webView.getSettings().setUserAgentString("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36");
} catch (e) {
    log("webView settings 失败: " + e);
}

var results = [];
for (var i = 0; i < accounts.length; i++) {
    try {
        var r = claimOne(webView, accounts[i], i, accounts.length);
        r.name = accounts[i].name || ("账号" + (i + 1));
        results.push(r);
    } catch (e) {
        results.push({ name: accounts[i].name || ("账号" + (i + 1)), ok: false, status: "failed", error: String(e && e.message || e) });
    }
    sleep(ACCOUNT_GAP_MS);
}

var okCount = results.filter(function (r) { return r.ok; }).length;
log("========== 全部完成：成功 " + okCount + "/" + results.length + " ==========");
results.forEach(function (r) {
    log((r.ok ? "✔ " : "✘ ") + r.name + " → " + r.status + (r.error ? " (" + r.error + ")" : ""));
});
ui.subtitle.setText("完成：成功 " + okCount + "/" + results.length);

try {
    files.write(files.join(SCRIPT_DIR, "raccoon-result.json"), JSON.stringify(results, null, 2));
} catch (e) {}

toast("小浣熊签到完成：成功 " + okCount + "/" + results.length);
