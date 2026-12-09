import "./polyfills";
import { startBrowser } from "@infinite-canvas/workbench/startup/browser";
import { startNas } from "@infinite-canvas/workbench/startup/nas";

const NAS_MODE = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_NAS_MODE === "1";

function renderLogin() {
    const root = document.getElementById("root");
    if (!root) return;
    root.innerHTML = "";
    let mode: "login" | "register" = "login";
    const shell = document.createElement("div");
    shell.style.cssText = "min-height:100vh;display:grid;place-items:center;background:#181715;color:#f5f5f4;font-family:'PingFang SC','Microsoft YaHei',sans-serif";
    const card = document.createElement("form");
    card.style.cssText = "width:320px;display:flex;flex-direction:column;gap:14px;padding:32px;border:1px solid #44403c;border-radius:18px;background:#232120";
    const title = document.createElement("h1");
    title.style.cssText = "margin:0 0 6px;font-size:20px;font-weight:600";
    const username = document.createElement("input");
    username.placeholder = "用户名";
    username.autocomplete = "username";
    const password = document.createElement("input");
    password.type = "password";
    password.placeholder = "密码";
    password.autocomplete = "current-password";
    const confirm = document.createElement("input");
    confirm.type = "password";
    confirm.placeholder = "确认密码";
    confirm.autocomplete = "new-password";
    const inputStyle = "height:38px;border-radius:10px;border:1px solid #44403c;background:#181715;color:#f5f5f4;padding:0 12px;font-size:14px;outline:none";
    username.style.cssText = inputStyle;
    password.style.cssText = inputStyle;
    confirm.style.cssText = inputStyle;
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.style.cssText = "height:38px;border:0;border-radius:10px;background:#f5f5f4;color:#181715;font-size:14px;font-weight:600;cursor:pointer";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.style.cssText = "border:0;background:transparent;color:#a8a29e;font-size:12px;cursor:pointer";
    const error = document.createElement("p");
    error.style.cssText = "margin:0;min-height:18px;font-size:12px;color:#f87171";
    card.append(title, username, password, confirm, submit, toggle, error);
    shell.append(card);
    root.append(shell);
    const syncMode = () => {
        title.textContent = mode === "login" ? "登录 Infinite Canvas" : "注册 Infinite Canvas";
        submit.textContent = mode === "login" ? "登录" : "注册";
        toggle.textContent = mode === "login" ? "还没有账号？注册一个" : "已有账号？返回登录";
        confirm.style.display = mode === "login" ? "none" : "block";
        password.autocomplete = mode === "login" ? "current-password" : "new-password";
        error.textContent = "";
    };
    toggle.onclick = () => { mode = mode === "login" ? "register" : "login"; syncMode(); };
    card.onsubmit = async (event) => {
        event.preventDefault();
        error.textContent = "";
        if (mode === "register" && password.value !== confirm.value) { error.textContent = "两次输入的密码不一致"; return; }
        if (mode === "register" && password.value.length < 8) { error.textContent = "密码至少 8 位"; return; }
        submit.disabled = true;
        try {
            const response = await fetch(mode === "login" ? "/api/auth/login" : "/api/auth/register", {
                method: "POST",
                headers: { "content-type": "application/json" },
                credentials: "same-origin",
                body: JSON.stringify({ username: username.value.trim(), password: password.value }),
            });
            if (response.ok) { location.reload(); return; }
            const body = await response.json().catch(() => ({})) as { error?: string };
            const messages: Record<string, string> = {
                invalid_credentials: "用户名或密码错误",
                username_taken: "用户名已被占用",
                invalid_username: "用户名只能包含字母、数字、下划线和短横线，3-32 位",
                invalid_password: "密码长度需要 8-128 位",
                registration_disabled: "服务器已关闭注册",
            };
            error.textContent = messages[body.error || ""] || "操作失败，请重试";
        } catch {
            error.textContent = "无法连接服务器";
        }
        submit.disabled = false;
    };
    syncMode();
    username.focus();
}

async function boot() {
    if (!NAS_MODE) {
        await startBrowser();
        await import("./bootstrap");
        return;
    }
    const me = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
    if (!me.ok) { renderLogin(); return; }
    await startNas();
    await import("./bootstrap");
}

void boot().catch((error) => {
    console.error("[web] startup failed", error);
    const root = document.getElementById("root")!;
    root.textContent = "暂时无法打开画布：" + (error instanceof Error ? error.message : String(error)) + "。请刷新重试。";
    const button = document.createElement("button");
    button.textContent = "重试";
    button.onclick = () => location.reload();
    root.append(button);
});
