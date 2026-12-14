import test from "node:test";
import assert from "node:assert/strict";
import { createInitialSnapshot, type PersistedSyncState, type TesseraSnapshot } from "@tessera/core";
import { syncWithGoogleDrive } from "../src/services/driveSync.ts";
import { isTerminalOAuthRefreshError, refreshLocalOAuthTokenWithStatus } from "../src/services/googleOAuth.ts";

const okJson = (data: unknown, headers?: HeadersInit) =>
  new Response(JSON.stringify(data), { status: 200, headers });

function fixtures() {
  const base = createInitialSnapshot(1_700_000_000_000);
  const local: TesseraSnapshot = structuredClone(base);
  local.items[0] = { ...local.items[0], title: `${local.items[0].title} (local edit)`, updatedAt: local.updatedAt + 1 };
  const syncState: PersistedSyncState = {
    deviceId: "test-device",
    localSeq: 2,
    lastSyncedSeq: 1,
    lastSyncedFileId: "drive-file",
    lastSyncedRevId: "rev-1",
    baseSnapshot: base
  };
  return { base, local, syncState };
}

function withFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init)) as typeof fetch;
  return () => { globalThis.fetch = original; };
}

const listFiles = () => okJson({ files: [{ id: "drive-file", headRevisionId: "rev-1" }] });
const metadata = () => okJson({ headRevisionId: "rev-1" });

for (const status of [403, 500, 503]) {
  test(`failed Drive download (${status}) never uploads local data`, async () => {
    const { local, syncState } = fixtures();
    const calls: string[] = [];
    const restore = withFetch((url) => {
      calls.push(url);
      if (url.includes("/files?")) return listFiles();
      if (url.includes("alt=media")) return new Response("unavailable", { status });
      return metadata();
    });
    try {
      await assert.rejects(
        syncWithGoogleDrive({ local, syncState, accessToken: "token" }),
        (error: Error) => error.message === `Drive download failed (${status})`
      );
      assert.equal(calls.some((url) => url.includes("upload/drive")), false);
    } finally { restore(); }
  });
}

test("failed live revision check never uploads local data", async () => {
  const { base, local, syncState } = fixtures();
  let uploads = 0;
  let fileReads = 0;
  const restore = withFetch((url) => {
    if (url.includes("/files?")) return listFiles();
    if (url.includes("alt=media")) return okJson(base, { etag: "etag-1" });
    if (url.includes("upload/drive")) { uploads += 1; return okJson({ id: "drive-file" }); }
    fileReads += 1;
    return fileReads === 1 ? metadata() : new Response("unavailable", { status: 503 });
  });
  try {
    await assert.rejects(
      syncWithGoogleDrive({ local, syncState, accessToken: "token" }),
      /Drive revision check failed \(503\)/
    );
    assert.equal(uploads, 0);
  } finally { restore(); }
});

test("a file deleted during download requests a conflict retry without uploading", async () => {
  const { local, syncState } = fixtures();
  let uploads = 0;
  const restore = withFetch((url) => {
    if (url.includes("/files?")) return listFiles();
    if (url.includes("alt=media")) return new Response("missing", { status: 404 });
    if (url.includes("upload/drive")) uploads += 1;
    return metadata();
  });
  try {
    const result = await syncWithGoogleDrive({ local, syncState, accessToken: "token" });
    assert.equal(result.status, "retry_conflict");
    assert.equal(uploads, 0);
  } finally { restore(); }
});


test("failed Drive metadata read never uploads local data", async () => {
  const { local, syncState } = fixtures();
  let uploads = 0;
  const restore = withFetch((url) => {
    if (url.includes("/files?")) return listFiles();
    if (url.includes("upload/drive")) uploads += 1;
    return new Response("unavailable", { status: 500 });
  });
  try {
    await assert.rejects(
      syncWithGoogleDrive({ local, syncState, accessToken: "token" }),
      /Drive metadata read failed \(500\)/
    );
    assert.equal(uploads, 0);
  } finally { restore(); }
});

test("a file deleted during revision check requests a retry without uploading", async () => {
  const { base, local, syncState } = fixtures();
  let revisionReads = 0;
  let uploads = 0;
  const restore = withFetch((url) => {
    if (url.includes("/files?")) return listFiles();
    if (url.includes("alt=media")) return okJson(base, { etag: "etag-1" });
    if (url.includes("upload/drive")) { uploads += 1; return okJson({ id: "drive-file" }); }
    revisionReads += 1;
    return revisionReads === 1 ? metadata() : new Response("missing", { status: 404 });
  });
  try {
    const result = await syncWithGoogleDrive({ local, syncState, accessToken: "token" });
    assert.equal(result.status, "retry_conflict");
    assert.equal(uploads, 0);
  } finally { restore(); }
});

test("unedited fresh install adopts remote cloud snapshot directly without resurrecting seed items", async () => {
  const local = createInitialSnapshot();
  const remote = {
    ...createInitialSnapshot(new Date(2026, 2, 10, 10, 0, 0).getTime()),
    items: [
      {
        ...local.items[0]!,
        id: "cloud-only-1",
        key: "TES-100",
        title: "Existing Cloud Task",
        updatedAt: new Date(2026, 2, 10, 10, 0, 0).getTime()
      }
    ]
  };
  const syncState: PersistedSyncState = {
    deviceId: "fresh-device",
    localSeq: 0,
    lastSyncedSeq: 0,
    lastSyncedFileId: null,
    lastSyncedRevId: null,
    baseSnapshot: null
  };
  let uploads = 0;
  const restore = withFetch((url) => {
    if (url.includes("/files?")) return listFiles();
    if (url.includes("alt=media")) return okJson(remote, { etag: "etag-cloud" });
    if (url.includes("upload/drive")) { uploads += 1; return okJson({ id: "drive-file" }); }
    return metadata();
  });
  try {
    const result = await syncWithGoogleDrive({ local, syncState, accessToken: "token" });
    assert.equal(result.status, "synced");
    assert.equal(result.uploaded, false);
    assert.equal(uploads, 0);
    assert.deepEqual(result.merged.items.map((i) => i.id), ["cloud-only-1"]);
  } finally { restore(); }
});

test("refreshLocalOAuthTokenWithStatus flags invalid_grant and 401 as terminal revocations", async () => {
  assert.equal(isTerminalOAuthRefreshError("invalid_grant"), true);
  assert.equal(isTerminalOAuthRefreshError("Not signed in to Google Drive"), true);
  assert.equal(isTerminalOAuthRefreshError("network timeout"), false);

  const restoreRevoked = withFetch(() => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }));
  try {
    const res = await refreshLocalOAuthTokenWithStatus();
    assert.deepEqual(res, { token: null, revoked: true });
  } finally { restoreRevoked(); }

  const restoreTransient = withFetch(() => new Response(JSON.stringify({ error: "temporarily_unavailable" }), { status: 503 }));
  try {
    const res = await refreshLocalOAuthTokenWithStatus();
    assert.deepEqual(res, { token: null, revoked: false });
  } finally { restoreTransient(); }
});

test("Action sync uses isolated Tessera Atlas Sync folder and atlas_action_v1.json filename", async () => {
  const { local, syncState } = fixtures();
  const urls: string[] = [];
  let createdFolderName: string | null = null;
  let uploadedFileMetaName: string | null = null;

  const restore = withFetch((url, init) => {
    urls.push(url);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("/upload/drive/v3/files") && method === "POST") {
      const raw = String(init?.body ?? "");
      assert.ok(raw.includes('"name":"atlas_action_v1.json"'));
      assert.ok(raw.includes('"parents":["atlas-folder-1"]'));
      uploadedFileMetaName = "atlas_action_v1.json";
      return okJson({ id: "action-file-1", headRevisionId: "rev-new" });
    }
    if (url.includes("/drive/v3/files?") && url.includes("application%2Fvnd.google-apps.folder")) {
      return okJson({ files: [] });
    }
    if (url.includes("/drive/v3/files?fields=id") && method === "POST") {
      createdFolderName = JSON.parse(String(init?.body ?? "{}"))?.name ?? null;
      return okJson({ id: "atlas-folder-1" });
    }
    if (url.includes("/drive/v3/files?")) {
      return okJson({ files: [] });
    }
    return new Response("unexpected", { status: 500 });
  });

  try {
    const res = await syncWithGoogleDrive({
      local,
      syncState: { ...syncState, lastSyncedFileId: null, lastSyncedRevId: null, baseSnapshot: null },
      accessToken: "tok"
    });
    assert.equal(res.status, "synced");
    assert.equal(res.uploaded, true);
    assert.equal(createdFolderName, "Tessera Atlas Sync");
    assert.equal(uploadedFileMetaName, "atlas_action_v1.json");
    assert.ok(urls.some((u) => u.includes("atlas-folder-1")));
    assert.equal(urls.some((u) => u.includes("tessera_sync_v1.json")), false);
  } finally {
    restore();
  }
});

test("Action sync ignores 403 on legacy appDataFolder probe when Android Device Flow only grants drive.file", async () => {
  const { local, syncState } = fixtures();
  let uploadedToFolder = false;

  const restore = withFetch((url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("/upload/drive/v3/files") && method === "POST") {
      uploadedToFolder = String(init?.body ?? "").includes('"parents":["atlas-folder-android"]');
      return okJson({ id: "action-file-android", headRevisionId: "rev-android-1" });
    }
    if (url.includes("spaces=appDataFolder")) {
      return new Response(JSON.stringify({ error: { code: 403, message: "Insufficient Permission" } }), { status: 403 });
    }
    if (url.includes("application%2Fvnd.google-apps.folder")) {
      return okJson({ files: [{ id: "atlas-folder-android" }] });
    }
    if (url.includes("/drive/v3/files?")) {
      return okJson({ files: [] });
    }
    return new Response("unexpected", { status: 500 });
  });

  try {
    const res = await syncWithGoogleDrive({
      local,
      syncState: { ...syncState, lastSyncedFileId: null, lastSyncedRevId: null, baseSnapshot: null },
      accessToken: "device-flow-token"
    });
    assert.equal(res.status, "synced");
    assert.equal(res.uploaded, true);
    assert.equal(uploadedToFolder, true);
    assert.equal(res.remoteFileId, "action-file-android");
  } finally {
    restore();
  }
});

test("Action sync emits onProgress events for folder check and snapshot upload", async () => {
  const { local, syncState } = fixtures();
  const events: Array<{ phase: string; message?: string }> = [];

  const restore = withFetch((url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("/upload/drive/v3/files") && method === "POST") {
      return okJson({ id: "action-file-progress", headRevisionId: "rev-progress-1" });
    }
    if (url.includes("application%2Fvnd.google-apps.folder")) {
      return okJson({ files: [{ id: "atlas-folder-progress" }] });
    }
    if (url.includes("/drive/v3/files?")) {
      return okJson({ files: [] });
    }
    return new Response("unexpected", { status: 500 });
  });

  try {
    const res = await syncWithGoogleDrive({
      local,
      syncState: { ...syncState, lastSyncedFileId: null, lastSyncedRevId: null, baseSnapshot: null },
      accessToken: "progress-token",
      onProgress: (ev) => events.push({ phase: ev.phase, message: ev.message })
    });
    assert.equal(res.status, "synced");
    assert.ok(events.some((e) => e.phase === "Locating Drive folder"));
    assert.ok(events.some((e) => e.phase === "Uploading Action snapshot"));
  } finally {
    restore();
  }
});

test("Action sync never discards unsynced local tasks when localSeq is 0 and baseSnapshot is null", async () => {
  const { local, syncState } = fixtures();
  const remoteOnly = createInitialSnapshot(1_700_000_000_000);
  const template = remoteOnly.items[0]!;
  remoteOnly.items = [
    { ...template, id: "remote-task", key: "TES-201", title: "Remote Task", updatedAt: 1_700_000_000_100 }
  ];
  local.items = [
    { ...template, id: "unsynced-local-task", key: "TES-202", title: "Unsynced Local Task", updatedAt: 1_700_000_000_200 }
  ];

  const restore = withFetch((url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("application%2Fvnd.google-apps.folder")) {
      return okJson({ files: [{ id: "atlas-folder-merge" }] });
    }
    if (url.includes("/drive/v3/files?")) {
      return okJson({ files: [{ id: "file-merge-1", headRevisionId: "rev-m1", modifiedTime: "2026-12-09T00:00:00Z" }] });
    }
    if (url.includes("/drive/v3/files/file-merge-1?fields=")) {
      return okJson({ id: "file-merge-1", headRevisionId: "rev-m1", modifiedTime: "2026-12-09T00:00:00Z" });
    }
    if (url.includes("/drive/v3/files/file-merge-1?alt=media")) {
      return new Response(JSON.stringify(remoteOnly), { status: 200, headers: { etag: '"etag-m1"' } });
    }
    if (url.includes("/upload/drive/v3/files/file-merge-1") && method === "PATCH") {
      return okJson({ id: "file-merge-1", headRevisionId: "rev-m2" });
    }
    return new Response("unexpected", { status: 500 });
  });

  try {
    const res = await syncWithGoogleDrive({
      local,
      syncState: { ...syncState, localSeq: 0, lastSyncedSeq: 0, baseSnapshot: null },
      accessToken: "merge-token"
    });
    assert.equal(res.status, "synced");
    const ids = res.merged.items.map((i) => i.id);
    assert.ok(ids.includes("remote-task"));
    assert.ok(ids.includes("unsynced-local-task"));
    assert.equal(res.uploaded, true);
  } finally {
    restore();
  }
});

test("metadataOnlyCheck skips snapshot download and upload when remote revision matches", async () => {
  const { base } = fixtures();
  const cleanState: PersistedSyncState = {
    deviceId: "test-device",
    localSeq: 3,
    lastSyncedSeq: 3,
    lastSyncedFileId: "drive-file",
    lastSyncedRevId: "rev-1",
    baseSnapshot: base
  };
  const urls: string[] = [];
  const restore = withFetch((url) => {
    urls.push(url);
    if (url.includes("application%2Fvnd.google-apps.folder")) {
      return okJson({ files: [{ id: "atlas-folder-1" }] });
    }
    if (url.includes("/files?")) return listFiles();
    if (url.includes("/files/drive-file?fields=")) return metadata();
    return new Response("should not download or upload", { status: 500 });
  });
  try {
    const res = await syncWithGoogleDrive({
      local: base,
      syncState: cleanState,
      accessToken: "token",
      metadataOnlyCheck: true
    });
    assert.equal(res.status, "synced");
    assert.equal(res.uploaded, false);
    assert.equal(res.remoteSnapshot, null);
    assert.equal(urls.some((u) => u.includes("alt=media")), false);
    assert.equal(urls.some((u) => u.includes("upload/drive")), false);
  } finally {
    restore();
  }
});
