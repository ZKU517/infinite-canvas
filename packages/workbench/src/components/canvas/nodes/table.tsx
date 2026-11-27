import { useEffect, useMemo, useState } from "react";
import { Image as ImageIcon, LoaderCircle, Plus, Sparkles, Table2, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { nanoid } from "nanoid";

import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import type { CanvasDocumentOp } from "@infinite-canvas/shared/canvas/ops/apply";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "@infinite-canvas/shared/canvas/schema/canvas";
import type { CanvasNodeContext, CanvasNodeDefinition, CanvasNodePanelProps, ReadonlyCanvasNode } from "@infinite-canvas/plugin-sdk";
import { getPluginErrorMessage, PluginError } from "@infinite-canvas/shared/plugins";
import { getGroupResourceNodes } from "@workbench/lib/canvas/canvas-resource-references";
import { readNodeResource, registerNodeDefinitions } from "@workbench/lib/canvas/node-registry";
import { imageMetadata } from "@workbench/lib/canvas/canvas-node-factory";
import { fitNodeSize } from "@workbench/lib/canvas/canvas-node-size";
import { previewUrlFor } from "@workbench/services/image-storage";
import { useEffectiveConfig } from "@workbench/stores/use-config-store";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";

type TableRow = NonNullable<CanvasNodeMetadata["tableRows"]>[number];
type MediaEntry = { sourceNodeId: string; imageStorageKey?: string; imageUrl?: string };
type PromptEntry = { sourceNodeId: string; lineIndex: number; prompt: string };

function collectInputs(ctx: CanvasNodeContext) {
    const nodes = ctx.getNodes();
    const media: MediaEntry[] = [];
    const prompts: PromptEntry[] = [];
    const seen = new Set<string>();
    for (const source of ctx.getUpstream()) {
        const resources = source.type === CanvasNodeType.Group ? getGroupResourceNodes(source.id, nodes, "render", ctx.scope) : [source];
        for (const node of resources) {
            if (seen.has(node.id)) continue;
            if (node.type === CanvasNodeType.Image) {
                const resource = readNodeResource(node, "render", ctx.scope);
                if (resource?.kind !== "image" || (!resource.storageKey && !resource.url)) continue;
                seen.add(node.id);
                media.push({ sourceNodeId: node.id, imageStorageKey: resource.storageKey, imageUrl: resource.url });
            } else if (node.type === CanvasNodeType.Text) {
                const content = (node.metadata?.content || node.metadata?.prompt || "").trim();
                if (!content) continue;
                seen.add(node.id);
                content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).forEach((prompt, lineIndex) => prompts.push({ sourceNodeId: node.id, lineIndex, prompt }));
            }
        }
    }
    return { media, prompts };
}

function buildConnectionRows(media: MediaEntry[], prompts: PromptEntry[], previous: readonly TableRow[]) {
    const rows: TableRow[] = [];
    const count = Math.max(media.length, prompts.length);
    for (let index = 0; index < count; index += 1) {
        const image = media[index];
        const text = prompts[index];
        const base = (image && previous.find((row) => row.sourceNodeId === image.sourceNodeId)) ||
            (text && previous.find((row) => row.promptSourceNodeId === text.sourceNodeId && (row.promptLineIndex ?? 0) === text.lineIndex));
        rows.push({
            id: base?.id || nanoid(),
            prompt: text ? text.prompt : base?.prompt || "",
            imageStorageKey: image?.imageStorageKey ?? base?.imageStorageKey,
            imageUrl: image?.imageUrl ?? base?.imageUrl,
            sourceNodeId: image?.sourceNodeId,
            promptSourceNodeId: text?.sourceNodeId,
            promptLineIndex: text?.lineIndex,
        });
    }
    return rows;
}

async function readReference(ctx: CanvasNodeContext, row: TableRow) {
    if (!row.imageStorageKey && !row.imageUrl) return undefined;
    const blob = await ctx.images.read(row.imageStorageKey, row.imageUrl, ctx.scope.signal);
    return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

function useTableSync(ctx: CanvasNodeContext) {
    const { media, prompts } = useMemo(() => collectInputs(ctx), [ctx.node.id, ctx.getNodes(), ctx.getConnections()]);
    const signature = useMemo(() => JSON.stringify({ media, prompts }), [media, prompts]);
    useEffect(() => {
        const current = ctx.getNode(ctx.node.id)?.metadata?.tableRows ?? [];
        const manual = current.filter((row) => !row.sourceNodeId && !row.promptSourceNodeId);
        const next = [...buildConnectionRows(media, prompts, current), ...manual];
        if (JSON.stringify(next) === JSON.stringify(current)) return;
        void ctx.updateMetadata({ tableRows: next });
    }, [signature]);
}

export function TableContent({ ctx }: { ctx: CanvasNodeContext }) {
    useTableSync(ctx);
    const rows = ctx.node.metadata?.tableRows ?? [];
    return (
        <div className="flex h-full w-full flex-col overflow-hidden rounded-3xl" style={{ background: ctx.theme.node.fill, color: ctx.theme.node.text }}>
            <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5" style={{ borderColor: ctx.theme.node.stroke }}>
                <span className="flex items-center gap-1.5 text-sm font-medium"><Table2 className="size-4" />多维表格</span>
                <span className="text-xs" style={{ color: ctx.theme.node.muted }}>{rows.length} 行</span>
            </div>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
                {rows.length ? rows.map((row, index) => (
                    <div key={row.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-xs">
                        <span className="w-4 shrink-0 text-right tabular-nums" style={{ color: ctx.theme.node.muted }}>{index + 1}</span>
                        {row.imageStorageKey || row.imageUrl ? (
                            <img src={row.imageStorageKey ? previewUrlFor(row.imageStorageKey) || row.imageUrl : row.imageUrl} alt="" className="size-8 shrink-0 rounded object-cover" draggable={false} />
                        ) : (
                            <span className="grid size-8 shrink-0 place-items-center rounded" style={{ background: ctx.theme.toolbar.itemHover, color: ctx.theme.node.muted }}><ImageIcon className="size-3.5" /></span>
                        )}
                        <span className="min-w-0 flex-1 truncate">{row.prompt || "（未填写提示词）"}</span>
                    </div>
                )) : <div className="grid h-full place-items-center px-4 text-center text-xs" style={{ color: ctx.theme.node.placeholder }}>把图片和文本节点连接到表格，按行批量生成</div>}
            </div>
        </div>
    );
}

export function TablePanel({ ctx, onClose }: CanvasNodePanelProps) {
    const rows = ctx.node.metadata?.tableRows ?? [];
    const config = useEffectiveConfig();
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState({ done: 0, total: 0 });

    const commitRows = (next: TableRow[]) => { setDrafts({}); void ctx.updateMetadata({ tableRows: next }); };
    const promptOf = (row: TableRow) => drafts[row.id] ?? row.prompt;
    const commitPrompt = (row: TableRow) => {
        const value = drafts[row.id];
        if (value === undefined) return;
        setDrafts((current) => { const next = { ...current }; delete next[row.id]; return next; });
        if (value === row.prompt) return;
        commitRows(rows.map((item) => item.id === row.id ? { ...item, prompt: value } : item));
    };

    const runBatch = async () => {
        if (running) return;
        const merged = rows.map((row) => ({ ...row, prompt: drafts[row.id] ?? row.prompt }));
        const targets = merged.filter((row) => row.prompt.trim());
        if (!targets.length) { toast.error("请先至少填写一行提示词", workbenchMessageOptions.error); return; }
        setRunning(true);
        setProgress({ done: 0, total: targets.length });
        const produced: CanvasNodeData[] = [];
        let failed = 0;
        for (let index = 0; index < targets.length; index += 1) {
            const row = targets[index];
            try {
                const reference = await readReference(ctx, row);
                const result = await ctx.models.generateImage({ prompt: row.prompt.trim(), ...(reference ? { references: [reference] } : {}) });
                const dataUrl = result.images[0];
                if (!dataUrl) throw new PluginError("PLUGIN_OPERATION_FAILED");
                const blob = await (await fetch(dataUrl)).blob();
                const stored = await ctx.images.store(blob, ctx.scope.signal);
                const size = fitNodeSize(stored.width, stored.height, 340, 260);
                const column = index % 3;
                const line = Math.floor(index / 3);
                produced.push({
                    id: nanoid(), type: CanvasNodeType.Image, title: ctx.node.title + " " + (index + 1),
                    position: { x: ctx.node.position.x + column * 364, y: ctx.node.position.y + ctx.node.height + 96 + line * 284 },
                    ...size,
                    metadata: {
                        ...imageMetadata(stored), prompt: row.prompt.trim(), generationType: row.imageStorageKey || row.imageUrl ? "edit" : "generation",
                        model: config.imageModel || undefined, size: config.size || undefined, quality: config.quality || undefined,
                    },
                });
            } catch (error) {
                failed += 1;
                if (ctx.scope.signal.aborted) break;
                console.error("[table] row generation failed", error);
            }
            setProgress({ done: index + 1, total: targets.length });
        }
        if (produced.length) {
            const groupId = nanoid();
            const ops: CanvasDocumentOp[] = [
                ...produced.map((node) => ({ type: "add_node" as const, node })),
                { type: "group_nodes", ids: produced.map((node) => node.id), id: groupId, title: "批量生成" },
            ];
            try { await ctx.transact(ops, { selection: { nodeIds: [groupId], connectionId: null } }); }
            catch (error) { if (!ctx.scope.signal.aborted) toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error); }
        }
        if (failed) toast.error("有 " + failed + " 行生成失败", workbenchMessageOptions.error);
        else if (produced.length) toast.success("已生成 " + produced.length + " 张图片", workbenchMessageOptions.success);
        setRunning(false);
    };

    return (
        <div className="flex max-h-[460px] w-[560px] flex-col gap-3 rounded-2xl border p-4 shadow-xl" style={{ background: ctx.theme.node.fill, borderColor: ctx.theme.node.stroke, color: ctx.theme.node.text }}>
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold"><Table2 className="size-4" />多维表格 · {rows.length} 行</div>
                <Button type="button" variant="ghost" size="icon" aria-label="关闭" onClick={onClose}><X className="size-4" /></Button>
            </div>
            <div className="thin-scrollbar min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                {rows.map((row, index) => (
                    <div key={row.id} className="flex items-center gap-2">
                        <span className="w-4 shrink-0 text-right text-xs tabular-nums" style={{ color: ctx.theme.node.muted }}>{index + 1}</span>
                        {row.imageStorageKey || row.imageUrl ? (
                            <img src={row.imageStorageKey ? previewUrlFor(row.imageStorageKey) || row.imageUrl : row.imageUrl} alt="" className="size-10 shrink-0 rounded object-cover" draggable={false} />
                        ) : (
                            <span className="grid size-10 shrink-0 place-items-center rounded" style={{ background: ctx.theme.toolbar.itemHover, color: ctx.theme.node.muted }}><ImageIcon className="size-4" /></span>
                        )}
                        <Input value={promptOf(row)} placeholder="这一行的提示词" onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: event.target.value }))} onBlur={() => commitPrompt(row)} />
                        <Button type="button" variant="ghost" size="icon" aria-label="删除这一行" onClick={() => commitRows(rows.filter((item) => item.id !== row.id))}><Trash2 className="size-4" /></Button>
                    </div>
                ))}
                {!rows.length ? <p className="py-6 text-center text-xs" style={{ color: ctx.theme.node.muted }}>连接图片/文本后会自动按行填入，也可手动添加行。</p> : null}
            </div>
            <div className="flex items-center justify-between gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => commitRows([...rows, { id: nanoid(), prompt: "" }])}><Plus className="size-4" />添加行</Button>
                <div className="flex items-center gap-3">
                    {progress.total ? <span className="text-xs tabular-nums" style={{ color: ctx.theme.node.muted }}>已完成 {progress.done}/{progress.total}</span> : null}
                    <Button type="button" size="sm" disabled={running} onClick={() => void runBatch()}>
                        {running ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                        {running ? "生成中" : "批量生成"}
                    </Button>
                </div>
            </div>
            <p className="text-[11px] leading-4" style={{ color: ctx.theme.node.muted }}>使用设置中的默认生图模型和尺寸；有参考图的行按图生图提交，其余按文生图。</p>
        </div>
    );
}

const TABLE_DEFINITION: CanvasNodeDefinition = {
    type: "table",
    title: "多维表格",
    description: "按行批量生成图片",
    icon: <Table2 className="size-4" />,
    defaultSize: { width: 560, height: 380 },
    defaultMetadata: { status: "idle", tableRows: [] },
    minimapColor: "#0ea5e9",
    Content: TableContent,
    Panel: TablePanel,
    autoOpenPanel: true,
};

export function registerTableNode() {
    registerNodeDefinitions([TABLE_DEFINITION]);
}
