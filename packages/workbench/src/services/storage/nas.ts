import type { StorageAdapter, StorageCollection } from "@infinite-canvas/shared/storage";
import type { CanvasDocument, PluginStandaloneWork } from "@infinite-canvas/shared/canvas/schema/canvas";
import { StorageError, serializeStandaloneWork, storedChatSyncRecord, storedWorkSyncRecord, type ChatSyncRecord, type StorageRecord, type WorkSyncRecord } from "@infinite-canvas/shared/storage-data";
import { applyAssetEdits, assetLibraryEditsSchema, assetLibraryKey } from "@infinite-canvas/shared/sync-records";

type Json = unknown;

async function request(path: string, init?: RequestInit) {
    const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...init });
    if (!response.ok) throw new StorageError(response.status === 401 ? "STORAGE_UNAVAILABLE" : "STORAGE_UNAVAILABLE");
    return response;
}

function collection(name: string): string {
    return name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 60);
}

function jsonCollection(namespace: string): StorageCollection {
    const ns = collection(namespace);
    const base = "/api/kv/" + encodeURIComponent(ns);
    const url = (key: string) => base + "/" + encodeURIComponent(key);
    const notify = (key: string | null) => { try { new BroadcastChannel("infinite-canvas-nas-storage").postMessage({ ns, key }); } catch { /* ignore */ } };
    async function keys() {
        const response = await request(base);
        const body = await response.json() as { keys?: string[] };
        return body.keys ?? [];
    }
    const result: StorageCollection = {
        async getItem<T>(key: string) {
            const response = await fetch(url(key), { credentials: "same-origin", cache: "no-store" });
            if (response.status === 404) return null;
            if (!response.ok) throw new StorageError("STORAGE_UNAVAILABLE");
            const text = await response.text();
            if (!text) return null;
            return JSON.parse(text) as T;
        },
        async setItem<T>(key: string, value: T) {
            await request(url(key), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
            notify(key);
            return value;
        },
        async removeItem(key) {
            await request(url(key), { method: "DELETE" });
            notify(key);
        },
        async clear() {
            const list = await keys();
            for (const key of list) await fetch(url(key), { method: "DELETE", credentials: "same-origin" });
            notify(null);
        },
        async iterate<T, R>(iterator: (value: T, key: string, index: number) => R) {
            const list = await keys();
            let index = 0;
            for (const key of list) {
                const value = await result.getItem<T>(key);
                if (value === null) continue;
                const returned = iterator(value, key, ++index);
                if (returned !== undefined) return returned;
            }
        },
        async tombstones() { return []; },
        subscribe(listener) {
            let channel: BroadcastChannel | null = null;
            try {
                channel = new BroadcastChannel("infinite-canvas-nas-storage");
                channel.onmessage = (event) => { if (event.data?.ns === ns) listener(event.data.key ?? null); };
            } catch { return () => {}; }
            return () => channel?.close();
        },
    };
    return result;
}

function blobCollection(namespace: string): StorageCollection {
    const ns = collection(namespace);
    const base = "/api/blob/" + encodeURIComponent(ns);
    const url = (key: string) => base + "/" + encodeURIComponent(key);
    async function keys() {
        const response = await request(base);
        const body = await response.json() as { keys?: string[] };
        return body.keys ?? [];
    }
    const result: StorageCollection = {
        async getItem<T>(key: string) {
            const response = await fetch(url(key), { credentials: "same-origin", cache: "no-store" });
            if (response.status === 404) return null;
            if (!response.ok) throw new StorageError("STORAGE_UNAVAILABLE");
            return await response.blob() as T;
        },
        async setItem<T>(key: string, value: T) {
            const blob = value as Blob;
            await request(url(key), { method: "PUT", headers: { "content-type": blob.type || "application/octet-stream" }, body: blob });
            return value;
        },
        async removeItem(key) { await request(url(key), { method: "DELETE" }); },
        async clear() {
            const list = await keys();
            for (const key of list) await fetch(url(key), { method: "DELETE", credentials: "same-origin" });
        },
        async iterate<T, R>(iterator: (value: T, key: string, index: number) => R) {
            const list = await keys();
            let index = 0;
            for (const key of list) {
                const value = await result.getItem<T>(key);
                if (value === null) continue;
                const returned = iterator(value, key, ++index);
                if (returned !== undefined) return returned;
            }
        },
        async tombstones() { return []; },
    };
    return result;
}

export function createNasStorage(): StorageAdapter {
    const baseProjects = jsonCollection("v1_projects");
    const preferences = jsonCollection("v1_preferences");
    const state = jsonCollection("v1_state");
    const works = jsonCollection("v1_works");
    const chats = jsonCollection("v1_chats");
    const imageRecords = jsonCollection("v1_image_records");
    const videoRecords = jsonCollection("v1_video_records");
    const audioRecords = jsonCollection("v1_audio_records");
    const agentRecords = jsonCollection("v1_agent_records");

    const adapter: StorageAdapter = {
        kind: "server",
        state,
        async editAssetLibrary(edits) {
            const patch = assetLibraryEditsSchema.safeParse(structuredClone(edits));
            if (!patch.success) throw new StorageError("STORAGE_INVALID");
            const raw = await state.getItem<string>(assetLibraryKey);
            await state.setItem(assetLibraryKey, JSON.stringify(applyAssetEdits(raw === null ? null : JSON.parse(raw), patch.data)));
        },
        projects: Object.assign({}, baseProjects, {
            async setItem<T>(key: string, value: T) {
                const document = value as CanvasDocument;
                if (document.id !== key) throw new StorageError("STORAGE_INVALID");
                return await baseProjects.setItem(key, value);
            },
        }),
        works: Object.assign(works, {
            async create(work: PluginStandaloneWork) {
                if (await works.getItem(work.workId)) return false;
                await works.setItem(work.workId, { ...work, updatedAt: new Date().toISOString() });
                return true;
            },
            async syncRecords(): Promise<WorkSyncRecord[]> {
                const rows: WorkSyncRecord[] = [];
                await works.iterate<{ updatedAt?: string }, void>((row, key) => {
                    rows.push(storedWorkSyncRecord(key, serializeStandaloneWork(key, row), row.updatedAt ?? new Date().toISOString()));
                });
                return rows;
            },
            async compareSync(_expected: WorkSyncRecord | null, next: WorkSyncRecord) {
                await works.setItem(next.id, { ...next.work, updatedAt: next.updatedAt });
                return true;
            },
        }),
        preferences,
        images: blobCollection("image_files"),
        previews: blobCollection("image_previews"),
        media: blobCollection("media_files"),
        imageRecords,
        videoRecords,
        audioRecords,
        agentRecords,
        chats: Object.assign(chats, {
            async syncRecords(): Promise<ChatSyncRecord[]> {
                const rows: ChatSyncRecord[] = [];
                await chats.iterate<{ projectId?: string; updatedAt?: string }, void>((value, key) => {
                    rows.push(storedChatSyncRecord({ key, value } as StorageRecord));
                });
                return rows;
            },
            async compareSync(_expected: ChatSyncRecord | null, next: ChatSyncRecord) {
                if (next.thread) await chats.setItem(next.id, next.thread);
                else await chats.removeItem(next.id);
                return true;
            },
            async deleteThread(id: string) { await chats.removeItem(id); },
        }),
        async installArchive() { throw new StorageError("STORAGE_UNAVAILABLE"); },
        async comparePluginSyncData() { return true; },
        pluginFiles: (pluginId: string) => blobCollection("v1_plugin_files_" + pluginId),
        pluginData: (pluginId: string) => jsonCollection("v1_plugin_data_" + pluginId),
    };
    return adapter;
}
