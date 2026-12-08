import { initializePlugins } from "../services/plugins/runtime";
import { initializeStorage } from "../services/storage/runtime";
import { createNasStorage } from "../services/storage/nas";
import { prepareBrowserStorage } from "../services/storage/browser-stores";
import { initializeChannels } from "../services/channels/runtime";
import { initializeModels } from "../services/api/models/runtime";
import { initializeNetwork } from "../services/network/runtime";
import { initializeWorkspaceConfig } from "../services/workspace-config/runtime";
import { createBrowserWorkspaceConfig } from "../services/workspace-config/browser";
import { loadWorkspaceConfig } from "../stores/use-workspace-config-store";
import { initializeStorageInspection } from "../services/storage-inspection/runtime";
import { createBrowserStorageInspection } from "../services/storage-inspection/browser";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";

type LegacyNode = { id: string; type: string; title: string; position: { x: number; y: number }; width: number; height: number; metadata?: Record<string, unknown> };
type LegacyProject = {
    id: string; title: string; createdAt: string; updatedAt: string;
    nodes: LegacyNode[]; connections: { id: string; fromNodeId: string; toNodeId: string }[];
    backgroundMode?: string; showImageInfo?: boolean; viewport?: { x: number; y: number; k: number };
};
type LegacyStore = { state?: { projects?: LegacyProject[] } };

const LEGACY_KEY = "infinite-canvas:canvas_store";
const MIGRATION_KEY = "legacy_canvas_migration_v1";
const SUPPORTED_TYPES = new Set(["image", "text", "video", "audio", "group", "table"]);

function mediaReferences(value: unknown) {
    if (!Array.isArray(value)) return value;
    return value.filter((item): item is string => typeof item === "string" && !item.startsWith("blob:")).map((url) => ({ kind: "image" as const, url }));
}

function convertMetadata(metadata: Record<string, unknown> | undefined) {
    if (!metadata) return undefined;
    const next: Record<string, unknown> = { ...metadata };
    // Old nodes may keep a session-scoped blob: URL in content; the storageKey is the durable source.
    if (typeof next.content === "string" && next.content.startsWith("blob:")) delete next.content;
    if (Array.isArray(metadata.references)) next.references = mediaReferences(metadata.references);
    if (Array.isArray(metadata.images)) {
        next.images = metadata.images.map((item) => {
            if (!item || typeof item !== "object") return item;
            const image = { ...(item as Record<string, unknown>) };
            if (typeof image.content === "string" && image.content.startsWith("blob:")) image.content = "";
            return image;
        });
    }
    return next;
}

function convertProject(project: LegacyProject) {
    const nodes = project.nodes
        .filter((node) => SUPPORTED_TYPES.has(node.type))
        .map((node) => ({ ...node, metadata: convertMetadata(node.metadata) }));
    const kept = new Set(nodes.map((node) => node.id));
    return {
        document: {
            schemaVersion: 1 as const, id: project.id, title: project.title, createdAt: project.createdAt, updatedAt: project.updatedAt,
            nodes, connections: project.connections.filter((connection) => kept.has(connection.fromNodeId) && kept.has(connection.toNodeId)),
        },
        preferences: {
            viewport: project.viewport ?? { x: 0, y: 0, k: 1 },
            backgroundMode: project.backgroundMode ?? "lines",
            showImageInfo: project.showImageInfo ?? false,
        },
    };
}

async function migrateLegacyCanvasStore(storage: StorageAdapter) {
    const done = await storage.state.getItem<string>(MIGRATION_KEY);
    if (done) return;
    const response = await fetch("/api/kv/app_state/" + encodeURIComponent(LEGACY_KEY), { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) { await storage.state.setItem(MIGRATION_KEY, "1"); return; }
    const payload = await response.json() as LegacyStore;
    const projects = payload.state?.projects ?? [];
    if (projects.length) {
        await storage.preferences.setItem("deletedProjects", []);
        for (const project of projects) {
            if (await storage.projects.getItem(project.id)) continue;
            const converted = convertProject(project);
            await storage.projects.setItem(project.id, converted.document);
            await storage.preferences.setItem(project.id, converted.preferences);
        }
    }
    await storage.state.setItem(MIGRATION_KEY, "1");
}

export async function startNas() {
    await prepareBrowserStorage();
    const storage = createNasStorage();
    initializeStorage(storage);
    initializeStorageInspection(createBrowserStorageInspection());
    initializeWorkspaceConfig(createBrowserWorkspaceConfig());
    await loadWorkspaceConfig();
    const { createBrowserNetwork } = await import("../services/network/browser");
    initializeNetwork(createBrowserNetwork());
    const { createBrowserModels } = await import("../services/api/models/browser");
    const { createBrowserChannels } = await import("../services/channels/browser");
    initializeChannels(createBrowserChannels());
    const { loadChannelConfig } = await import("../stores/use-config-store");
    await loadChannelConfig();
    initializeModels(createBrowserModels());
    const { createBrowserPlugins } = await import("../services/plugins/browser");
    initializePlugins(createBrowserPlugins());
    await migrateLegacyCanvasStore(storage);
}
