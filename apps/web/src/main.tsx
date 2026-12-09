import "./polyfills";
import { startBrowser } from "@infinite-canvas/workbench/startup/browser";
import { startNas } from "@infinite-canvas/workbench/startup/nas";

const NAS_MODE = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_NAS_MODE === "1";

function renderLogin() {
    const root = document.getElementById("root");
    if (!root) return;
    root.innerHTML = "";
    const shell = document.createElement("div");
    shell.style.cssText = "min-height:100vh;display:grid;place-items:center;background:#181715;color:#f5f5f4;font-family:'PingFang SC','Microsoft YaHei',sans-serif";
    const card = document.createElement("form");
    card.style.cssText = "width:320px;display:flex;flex-direction:column;gap:14px;padding:32px;border:1px solid #44403c;border-radius:18px;background:#232120";
    const title = document.createElement("h1");
    title.textContent = "登录 Infinite Canvas";
    title.style.cssText = "margin:0 0 6px;font-size:20px;font-weight:600";
    const username = document.createElement("input");
    username.placeholder = "用户名";
    username.autocomplete = "username";
    const password = document.createElement("input");
    password.type = "password";
    password.placeholder = "密码";
    password.autocomplete = "current-password";
    const inputStyle = "height:38px;border-radius:10px;border:1px solid #44403c;background:#181715;color:#f5f5f4;padding:0 12px;font-size:14px;outline:none";
    username.style.cssText = inputStyle;
    password.style.cssText = inputStyle;
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = "登录";
    submit.style.cssText = "height:38px;border:0;border-radius:10px;background:#f5f5f4;color:#181715;font-size:14px;font-weight:600;cursor:pointer";
    const error = document.createElement("p");
    error.style.cssText = "margin:0;min-height:18px;font-size:12px;color:#f87171";
    card.append(title, username, password, submit, error);
    shell.append(card);
    root.append(shell);
    card.onsubmit = async (event) => {
        event.preventDefault();
        error.textContent = "";
        submit.disabled = true;
        try {
            const response = await fetch("/api/auth/login", {
                method: "POST",
                headers: { "content-type": "application/json" },
                credentials: "same-origin",
                body: JSON.stringify({ username: username.value.trim(), password: password.value }),
            });
            if (response.ok) { location.reload(); return; }
            const body = await response.json().catch(() => ({})) as { error?: string };
            error.textContent = body.error === "invalid_credentials" ? "用户名或密码错误" : "登录失败，请重试";
        } catch {
            error.textContent = "无法连接服务器";
        }
        submit.disabled = false;
    };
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
