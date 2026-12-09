import { useCallback, useEffect, useState } from "react";
import { Dialog, DropdownMenu } from "radix-ui";
import { Camera, DatabaseBackup, KeyRound, LoaderCircle, LogOut, RotateCcw, User, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { getPluginErrorMessage } from "@infinite-canvas/shared/plugins";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";

type UserInfo = { id: string; username: string; admin: boolean };
type SnapshotConfig = { enabled: boolean; intervalMinutes: number; keep: number };
type SnapshotItem = { name: string; kind: string; createdAt: string; files: number; bytes: number };

const NAS_MODE = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_NAS_MODE === "1";
const kindLabels: Record<string, string> = { auto: "自动", manual: "手动", "pre-restore": "恢复前", unknown: "其它" };

function formatBytes(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "-";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " MB";
    return (bytes / 1024 / 1024 / 1024).toFixed(2) + " GB";
}

function formatTime(value: string) {
    if (!value) return "-";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}

function DialogShell({ open, onClose, title, children, width = 520 }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; width?: number }) {
    return <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
        <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/50 backdrop-blur-sm" />
            <Dialog.Content className="workbench-dialog fixed left-1/2 top-1/2 z-[1001] max-h-[86vh] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl border border-border bg-background p-6 shadow-2xl" style={{ width }}>
                <div className="mb-4 flex items-center justify-between gap-4">
                    <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
                    <Dialog.Close asChild><Button type="button" variant="ghost" size="icon" aria-label="关闭"><X className="size-4" /></Button></Dialog.Close>
                </div>
                {children}
            </Dialog.Content>
        </Dialog.Portal>
    </Dialog.Root>;
}

function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirm, setConfirm] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (newPassword !== confirm) { toast.error("两次输入的新密码不一致", workbenchMessageOptions.error); return; }
        if (newPassword.length < 8) { toast.error("新密码至少 8 位", workbenchMessageOptions.error); return; }
        setSubmitting(true);
        try {
            const response = await fetch("/api/auth/change-password", {
                method: "POST", credentials: "same-origin",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ currentPassword, newPassword }),
            });
            if (!response.ok) {
                const body = await response.json().catch(() => ({})) as { error?: string };
                throw new Error(body.error === "invalid_credentials" ? "当前密码不正确" : body.error === "invalid_password" ? "新密码不符合要求" : "修改失败");
            }
            toast.success("密码已修改", workbenchMessageOptions.success);
            setCurrentPassword(""); setNewPassword(""); setConfirm("");
            onClose();
        } catch (error) { toast.error(error instanceof Error ? error.message : String(error), workbenchMessageOptions.error); }
        finally { setSubmitting(false); }
    };
    return <DialogShell open={open} onClose={onClose} title="修改密码">
        <form className="space-y-4" onSubmit={submit}>
            <div className="space-y-1.5"><Label htmlFor="current-password">当前密码</Label><Input id="current-password" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></div>
            <div className="space-y-1.5"><Label htmlFor="new-password">新密码</Label><Input id="new-password" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></div>
            <div className="space-y-1.5"><Label htmlFor="confirm-password">确认新密码</Label><Input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} required /></div>
            <Button type="submit" className="w-full" disabled={submitting}>{submitting ? <LoaderCircle className="size-4 animate-spin" /> : null}确认修改</Button>
        </form>
    </DialogShell>;
}

function SnapshotsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [loading, setLoading] = useState(false);
    const [config, setConfig] = useState<SnapshotConfig>({ enabled: true, intervalMinutes: 60, keep: 24 });
    const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    const load = useCallback(async () => {
        setLoading(true);
        try {
            const response = await fetch("/api/admin/snapshots", { credentials: "same-origin", cache: "no-store" });
            if (!response.ok) throw new Error(response.status === 403 ? "当前账号不是管理员" : "读取失败：" + response.status);
            const data = await response.json() as { config: SnapshotConfig; snapshots: SnapshotItem[] };
            setConfig(data.config);
            setSnapshots(data.snapshots ?? []);
        } catch (error) { toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error); }
        finally { setLoading(false); }
    }, []);
    useEffect(() => { if (open) void load(); }, [open, load]);
    const save = async () => {
        setBusy("save");
        try {
            const response = await fetch("/api/admin/snapshots/config", { method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(config) });
            if (!response.ok) throw new Error("保存失败：" + response.status);
            toast.success("快照设置已保存", workbenchMessageOptions.success);
        } catch (error) { toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error); }
        finally { setBusy(null); }
    };
    const create = async () => {
        setBusy("create");
        try {
            const response = await fetch("/api/admin/snapshots", { method: "POST", credentials: "same-origin" });
            if (!response.ok) throw new Error("创建失败：" + response.status);
            const data = await response.json() as { snapshots: SnapshotItem[] };
            setSnapshots(data.snapshots ?? []);
            toast.success("已创建快照", workbenchMessageOptions.success);
        } catch (error) { toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error); }
        finally { setBusy(null); }
    };
    const restore = async (item: SnapshotItem) => {
        if (!window.confirm("恢复到 " + formatTime(item.createdAt) + " 的快照？恢复会覆盖当前数据，恢复前会自动备份当前数据。")) return;
        setBusy(item.name);
        try {
            const response = await fetch("/api/admin/snapshots/restore", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: item.name }) });
            if (!response.ok) throw new Error("恢复失败：" + response.status);
            const data = await response.json() as { snapshots: SnapshotItem[] };
            setSnapshots(data.snapshots ?? []);
            toast.success("已恢复，页面即将刷新", workbenchMessageOptions.success);
            setTimeout(() => window.location.reload(), 900);
        } catch (error) { toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error); }
        finally { setBusy(null); }
    };
    return <DialogShell open={open} onClose={onClose} title="备份与快照" width={640}>
        <div className="space-y-4">
            <p className="text-xs leading-5 text-muted-foreground">快照保存整个数据目录（画布、素材、配置、账号）。自动快照在服务端按间隔运行，恢复前会自动备份当前数据。</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 text-sm">
                <label className="flex items-center gap-2"><Switch checked={config.enabled} onCheckedChange={(enabled) => setConfig((current) => ({ ...current, enabled }))} />启用自动快照</label>
                <label className="flex items-center gap-2">间隔<Input type="number" min={1} max={10080} className="h-8 w-20" value={config.intervalMinutes} onChange={(event) => setConfig((current) => ({ ...current, intervalMinutes: Number(event.target.value) || 60 }))} />分钟</label>
                <label className="flex items-center gap-2">保留<Input type="number" min={1} max={200} className="h-8 w-20" value={config.keep} onChange={(event) => setConfig((current) => ({ ...current, keep: Number(event.target.value) || 24 }))} />份</label>
                <Button type="button" size="sm" disabled={busy !== null} onClick={() => void save()}>保存设置</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void create()}><Camera className="size-4" />立即快照</Button>
            </div>
            <div className="max-h-72 overflow-auto rounded-xl border border-border">
                {loading ? <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />读取中…</div> : snapshots.length ? snapshots.map((item) => (
                    <div key={item.name} className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-sm last:border-b-0">
                        <div className="flex min-w-0 items-center gap-2">
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{kindLabels[item.kind] ?? item.kind}</span>
                            <span className="truncate font-medium">{formatTime(item.createdAt)}</span>
                            <span className="text-xs text-muted-foreground">{item.files} 个文件 · {formatBytes(item.bytes)}</span>
                        </div>
                        <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void restore(item)}><RotateCcw className="size-4" />恢复</Button>
                    </div>
                )) : <div className="p-6 text-center text-sm text-muted-foreground">暂无快照</div>}
            </div>
        </div>
    </DialogShell>;
}

export function NasAccountMenu() {
    const [user, setUser] = useState<UserInfo | null>(null);
    const [passwordOpen, setPasswordOpen] = useState(false);
    const [snapshotsOpen, setSnapshotsOpen] = useState(false);
    useEffect(() => {
        if (!NAS_MODE) return;
        let active = true;
        void fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" })
            .then(async (response) => response.ok ? await response.json() as { user: UserInfo } : null)
            .then((data) => { if (active && data) setUser(data.user); })
            .catch(() => undefined);
        return () => { active = false; };
    }, []);
    if (!NAS_MODE || !user) return null;
    const logout = async () => {
        try { await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }); }
        finally { window.location.reload(); }
    };
    return <>
        <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
                <Button type="button" variant="ghost" size="sm" className="max-w-40 gap-1.5 px-2" aria-label="账号菜单"><User className="size-4" /><span className="truncate">{user.username}</span></Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={6} className="workbench-dialog z-[1000] min-w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
                    <DropdownMenu.Item className="flex cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-accent" onSelect={() => setPasswordOpen(true)}><KeyRound className="size-4" />修改密码</DropdownMenu.Item>
                    {user.admin ? <DropdownMenu.Item className="flex cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-accent" onSelect={() => setSnapshotsOpen(true)}><DatabaseBackup className="size-4" />备份与快照</DropdownMenu.Item> : null}
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Item className="flex cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-sm text-destructive outline-none data-highlighted:bg-accent" onSelect={() => void logout()}><LogOut className="size-4" />退出登录</DropdownMenu.Item>
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <ChangePasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
        <SnapshotsDialog open={snapshotsOpen} onClose={() => setSnapshotsOpen(false)} />
    </>;
}
