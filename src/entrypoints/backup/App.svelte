<script lang="ts">
  import { onMount } from "svelte";
  import { BackupRun, emptyProgress, type Phase, type Progress } from "@/lib/backup";
  import {
    DEFAULT_OPTIONS,
    readSummary,
    writeState,
    type BackupOptions,
    type BackupSummary,
  } from "@/lib/backup-state";
  import { GooglePhotos, keepTabLoaded, openPhotosTab } from "@/lib/gphotos";
  import { hasPermission, loadRootHandle, saveRootHandle } from "@/lib/handle-store";
  import { DEV_BRIDGE, isDevMessage } from "@/lib/dev-bridge";
  import {
    formatBytes,
    formatCount,
    formatDuration,
    formatTime,
    formatWhen,
    plural,
  } from "@/lib/format";
  import ActivityLog, { type LogLine } from "@/components/ActivityLog.svelte";
  import CompatCard from "@/components/CompatCard.svelte";
  import Button from "@/components/Button.svelte";
  import ConnectionBar from "@/components/ConnectionBar.svelte";
  import Icon, { type IconName } from "@/components/Icon.svelte";
  import RunStages from "@/components/RunStages.svelte";
  import SettingsCard from "@/components/SettingsCard.svelte";

  /** "panel" in Chrome's side panel, "tab" as a full page. */
  let { mode = "tab" }: { mode?: "panel" | "tab" } = $props();

  type StagePhase = Extract<Phase, "scanning" | "albums" | "downloading" | "manifests">;
  const STAGES: Phase[] = ["scanning", "albums", "downloading", "manifests"];
  /** Held while a backup runs, so the side panel and a tab can't run two at once. */
  const RUN_LOCK = "gphotos-backup-run";

  let loaded = $state(false);
  /** Another window, panel or tab of this extension is running a backup. */
  let busyElsewhere = $state(false);
  let root = $state<FileSystemDirectoryHandle>();
  let rootGranted = $state(false);
  let photos = $state<GooglePhotos | null>(null);
  let summary = $state<BackupSummary>();
  let run = $state<BackupRun>();
  let progress = $state<Progress>(emptyProgress());
  /** Last stage the current/last run reached, so a stopped run shows where it ended. */
  let stage = $state<StagePhase>("scanning");
  let log = $state<LogLine[]>([]);
  let opts = $state<BackupOptions>({ ...DEFAULT_OPTIONS });
  /** Library size seen by the previous run, for a scan progress estimate. */
  let expectedLibrary = $state<number>();

  const running = $derived(STAGES.includes(progress.phase));
  const finished = $derived(["done", "stopped", "error"].includes(progress.phase));
  const hasBackup = $derived(!!summary && summary.items > 0);

  type View =
    | "loading"
    | "busyElsewhere"
    | "needsFolder"
    | "needsPermission"
    | "needsPhotos"
    | "ready"
    | "running";
  const view = $derived<View>(
    running
      ? "running"
      : !loaded
        ? "loading"
        : busyElsewhere
          ? "busyElsewhere"
          : !root
          ? "needsFolder"
          : !rootGranted
            ? "needsPermission"
            : !photos
              ? "needsPhotos"
              : "ready",
  );

  // ---- rate / ETA ----------------------------------------------------------

  let samples: { t: number; done: number; bytes: number }[] = [];
  let rate = $state<number>();
  let eta = $state<number>();
  function sample(p: Progress) {
    if (p.phase !== "downloading") return;
    const now = Date.now();
    samples.push({ t: now, done: p.done + p.failed, bytes: p.bytes });
    while (samples.length > 2 && now - samples[0]!.t > 30_000) samples.shift();
    const first = samples[0]!;
    const dt = (now - first.t) / 1000;
    if (dt < 3) return;
    rate = (p.bytes - first.bytes) / dt;
    const perSec = (p.done + p.failed - first.done) / dt;
    eta = perSec > 0 ? ((p.total - p.done - p.failed) / perSec) * 1000 : undefined;
  }

  // ---- actions -------------------------------------------------------------

  function addLog(level: LogLine["level"], msg: string) {
    log = [...log.slice(-999), { time: formatTime(), level, msg }];
  }

  async function findPhotosTab() {
    photos = await GooglePhotos.connect();
  }

  async function loadSummary() {
    if (!root || !rootGranted) {
      summary = undefined;
      return;
    }
    try {
      summary = await readSummary(root);
      if (summary.options && !running) opts = summary.options;
    } catch (err) {
      addLog("error", `Could not read the backup folder: ${String(err)}`);
    }
  }

  async function chooseFolder() {
    try {
      const handle = await window.showDirectoryPicker({ id: "gphotos-backup", mode: "readwrite" });
      await saveRootHandle(handle);
      root = handle;
      rootGranted = true;
      progress = emptyProgress();
      summary = undefined;
      await loadSummary();
    } catch (err) {
      if ((err as DOMException).name !== "AbortError")
        addLog("error", `Could not select the backup folder: ${String(err)}`);
    }
  }

  async function grantAccess() {
    if (!root) return;
    rootGranted = await hasPermission(root, true);
    await loadSummary();
  }

  function saveOptions() {
    if (root && rootGranted)
      writeState(root, { options: $state.snapshot(opts) }).catch((err: unknown) =>
        addLog("warn", `Could not save settings: ${String(err)}`),
      );
  }

  /** Show "running elsewhere" until that backup ends, then refresh. */
  async function watchOtherRuns() {
    const { held } = await navigator.locks.query();
    if (busyElsewhere || running || !held?.some((l) => l.name === RUN_LOCK)) return;
    busyElsewhere = true;
    // Granted as soon as the other backup releases it.
    await navigator.locks.request(RUN_LOCK, () => {});
    busyElsewhere = false;
    await loadSummary();
  }

  function start() {
    return navigator.locks.request(RUN_LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) return void watchOtherRuns();
      await runBackup();
    });
  }

  async function runBackup() {
    if (!root || !photos) return;
    if (!(await hasPermission(root, true))) {
      rootGranted = false;
      return;
    }
    // Re-check the tab right before starting; it may have been closed.
    if (!(await photos.ping())) {
      await findPhotosTab();
      if (!photos) return;
    }
    expectedLibrary =
      summary?.lastRun?.scanned || (summary ? summary.items - summary.albumOnly : undefined);
    samples = [];
    rate = eta = undefined;
    stage = "scanning";
    progress = emptyProgress("scanning");
    log = [...log, { time: "", level: "run", msg: `Backup started ${formatWhen(Date.now())}` }];
    run = new BackupRun(root, photos, $state.snapshot(opts), {
      onProgress: (p) => {
        progress = p;
        if (STAGES.includes(p.phase)) stage = p.phase as StagePhase;
        sample(p);
      },
      onLog: addLog,
    });
    const restoreTab = await keepTabLoaded(photos.tabId);
    try {
      await run.run();
    } finally {
      await restoreTab();
    }
    await loadSummary();
  }

  async function openInTab() {
    await browser.tabs.create({ url: browser.runtime.getURL("/backup.html") });
  }

  async function openInSidePanel() {
    const { id } = await browser.windows.getCurrent();
    if (id !== undefined) await browser.sidePanel.open({ windowId: id });
  }

  // ---- primary action ------------------------------------------------------

  type Primary =
    | { label: string; icon: IconName; onclick: () => void; href?: never }
    | { label: string; icon: IconName; href: string; onclick?: never };
  const primary = $derived.by((): Primary | undefined => {
    switch (view) {
      case "needsFolder":
        return { label: "Choose backup folder", icon: "folder", onclick: chooseFolder };
      case "needsPermission":
        return { label: "Allow access", icon: "lock", onclick: grantAccess };
      case "needsPhotos":
        return { label: "Open Google Photos", icon: "openInNew", onclick: () => void openPhotosTab() };
      case "ready": {
        const stopped = progress.phase === "stopped";
        const retry = progress.phase === "error" || (progress.phase === "done" && progress.failed > 0);
        return {
          label: stopped
            ? "Continue backup"
            : retry
              ? "Retry backup"
              : hasBackup
                ? "Update backup"
                : "Start backup",
          icon: hasBackup || finished ? "sync" : "cloudDownload",
          onclick: () => void start(),
        };
      }
      default:
        return undefined;
    }
  });

  // ---- result banner -------------------------------------------------------

  const elapsed = $derived(Date.now() - progress.startedAt);
  const result = $derived.by(() => {
    if (!finished) return undefined;
    const p = progress;
    if (p.phase === "error")
      return {
        tone: "error",
        icon: "error" as IconName,
        title: "Backup failed",
        text: "Files already backed up are still in the folder.",
      };
    if (p.phase === "stopped")
      return {
        tone: "neutral",
        icon: "stop" as IconName,
        title: "Backup stopped",
        text:
          p.total > 0
            ? `${formatCount(p.done)} of ${plural(p.total, "item")} backed up.`
            : "Files already backed up are still in the folder.",
      };
    if (p.failed)
      return {
        tone: "warning",
        icon: "warning" as IconName,
        title: `${plural(p.failed, "download")} failed`,
      };
    if (p.warnings.length)
      return {
        tone: "warning",
        icon: "warning" as IconName,
        title: "Backup finished with warnings",
        text: "Google Photos may have changed. Some files or details could be missing.",
      };
    if (p.total === 0)
      return {
        tone: "success",
        icon: "checkCircle" as IconName,
        title: "Backup up to date",
        text: "No new files to download.",
      };
    return {
      tone: "success",
      icon: "checkCircle" as IconName,
      title: "Backup complete",
      text: `${plural(p.done, "item")} backed up · ${formatBytes(p.bytes)} transferred in ${formatDuration(elapsed)}`,
    };
  });

  // ---- running headline ----------------------------------------------------

  const handled = $derived(progress.done + progress.failed);
  const percent = $derived(progress.total ? Math.floor((handled / progress.total) * 100) : 0);
  const runningTitle = $derived(
    progress.phase === "scanning"
      ? "Checking your library…"
      : progress.phase === "albums"
        ? "Reading albums…"
        : progress.phase === "downloading"
          ? progress.total
            ? "Downloading files…"
            : "No files to download"
          : "Exporting album lists…",
  );

  // ---- tab title + toolbar badge ------------------------------------------

  $effect(() => {
    let badge = "";
    let color = "#0b57d0";
    let title = "Google Photos Backup";
    if (running) {
      if (progress.phase === "downloading" && progress.total) {
        badge = `${percent}%`;
        title = `${percent}% · Backing up`;
      } else {
        badge = "…";
        title = "Backing up…";
      }
    } else if (
      progress.phase === "error" ||
      (progress.phase === "done" && (progress.failed || progress.warnings.length))
    ) {
      badge = "!";
      color = "#b3261e";
      title = "Backup needs attention";
    } else if (progress.phase === "done") {
      title = "Backup complete";
    }
    document.title = title;
    void browser.action.setBadgeText({ text: badge });
    void browser.action.setBadgeBackgroundColor({ color });
  });

  // ---- lifecycle -----------------------------------------------------------

  onMount(() => {
    void (async () => {
      root = await loadRootHandle();
      if (root) rootGranted = await hasPermission(root);
      await Promise.all([loadSummary(), findPhotosTab()]);
      loaded = true;
      await watchOtherRuns();
    })();

    // Notice Photos tabs opening/closing.
    const onTabUpdated = (_id: number, info: { status?: string }) => {
      if (info.status === "complete" && !running) void findPhotosTab();
    };
    const onTabRemoved = () => {
      if (running) void photos?.ping().then((ok) => !ok && (photos = null));
      else void findPhotosTab();
    };
    browser.tabs.onUpdated.addListener(onTabUpdated);
    browser.tabs.onRemoved.addListener(onTabRemoved);

    // Coming back to this tab: permissions or tabs may have changed meanwhile.
    const onVisible = () => {
      if (document.visibilityState === "visible") void watchOtherRuns();
      if (document.visibilityState !== "visible" || running) return;
      void findPhotosTab();
      if (root)
        void hasPermission(root).then((g) => {
          if (g !== rootGranted) {
            rootGranted = g;
            void loadSummary();
          }
        });
    };
    document.addEventListener("visibilitychange", onVisible);

    const warnOnLeave = (e: BeforeUnloadEvent) => {
      if (running) e.preventDefault();
    };
    const clearBadge = () => void browser.action.setBadgeText({ text: "" });
    window.addEventListener("beforeunload", warnOnLeave);
    window.addEventListener("pagehide", clearBadge);

    // Dev-only remote control (see src/lib/dev-bridge.ts).
    const onDevMessage = (msg: unknown, _sender: unknown, sendResponse: (r: unknown) => void) => {
      if (!isDevMessage(msg) || msg.cmd === "reload") return false;
      if (msg.cmd === "start" && view === "ready") void start();
      if (msg.cmd === "stop") run?.stop();
      sendResponse({
        root: root?.name,
        rootGranted,
        photosConnected: !!photos,
        view,
        summary: $state.snapshot(summary),
        progress: $state.snapshot(progress),
        log: $state.snapshot(log).slice(-40),
      });
      return false;
    };
    if (DEV_BRIDGE) browser.runtime.onMessage.addListener(onDevMessage);


    return () => {
      if (DEV_BRIDGE) browser.runtime.onMessage.removeListener(onDevMessage);
      browser.tabs.onUpdated.removeListener(onTabUpdated);
      browser.tabs.onRemoved.removeListener(onTabRemoved);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("beforeunload", warnOnLeave);
      window.removeEventListener("pagehide", clearBadge);
    };
  });
</script>

{#snippet primaryButton()}
  {#if primary}
    {#if primary.href}
      <Button size="m" icon={primary.icon} href={primary.href}>{primary.label}</Button>
    {:else}
      <Button size="m" icon={primary.icon} onclick={primary.onclick}>{primary.label}</Button>
    {/if}
  {/if}
{/snippet}

{#snippet backupStats(s: BackupSummary)}
  <p class="eyebrow label-large">Your backup</p>
  <p class="display-small count">{plural(s.items, "item")}</p>
  <p class="body-large muted stats">
    {formatBytes(s.bytes)}
    {#if s.albums}· {plural(s.albums, "album")}{/if}
    {#if s.albumOnly}· {formatCount(s.albumOnly)} from outside your library{/if}
  </p>
  {#if s.lastRun && !finished}
    <p class="body-medium muted">
      {#if s.lastRun.result === "done"}
        Last backup: {formatWhen(s.lastRun.finishedAt)}{s.lastRun.failed
          ? ` · ${plural(s.lastRun.failed, "failed download")}`
          : ""}
      {:else}
        Last backup {s.lastRun.result === "error" ? "failed" : "stopped"}
        {formatWhen(s.lastRun.finishedAt)}{s.lastRun.total
          ? ` · ${formatCount(s.lastRun.downloaded)} of ${plural(s.lastRun.total, "item")} backed up`
          : ""}
      {/if}
    </p>
  {:else if s.newestSavedAt && !finished}
    <p class="body-medium muted">Last file saved {formatWhen(s.newestSavedAt)}</p>
  {/if}
{/snippet}

<!-- In the side panel, Chrome's panel header already shows the name. -->
{#if mode === "tab"}
  <header class="top-bar">
    <span class="mark" aria-hidden="true"><Icon name="cloudDownload" size={22} /></span>
    <h1 class="title-large">Google Photos Backup</h1>
    <button type="button" class="icon-btn m3-layer" title="Open in the side panel" onclick={openInSidePanel}>
      <Icon name="sidePanel" size={20} />
    </button>
  </header>
{/if}

<main class:panel={mode === "panel"}>
  <ConnectionBar
    photosConnected={!!photos}
    showOpenPhotos={view !== "needsPhotos"}
    folder={root}
    folderGranted={rootGranted}
    {running}
    onChooseFolder={chooseFolder}
  />

  <section class="card status" aria-live="polite">
    {#if result && view !== "running"}
      <div class="banner {result.tone}">
        <Icon name={result.icon} />
        <div>
          <p class="title-medium">{result.title}</p>
          {#if progress.phase === "error" && progress.error}
            <p class="body-medium">{progress.error}</p>
          {/if}
          {#if result.text}
            <p class="body-medium">{result.text}</p>
          {/if}
          {#if Object.keys(progress.failures).length}
            <ul class="reasons">
              {#each Object.entries(progress.failures) as [reason, n] (reason)}
                <li class="label-medium">{reason} · {formatCount(n)}</li>
              {/each}
            </ul>
          {/if}
          {#if progress.warnings.length}
            <ul class="warnings body-medium">
              {#each progress.warnings as w (w)}<li>{w}</li>{/each}
            </ul>
          {/if}
        </div>
      </div>
    {/if}

    {#if view === "loading"}
      <p class="body-large muted">Loading…</p>
    {:else if view === "running"}
      <div class="run-head">
        <p class="headline-small">{runningTitle}</p>
        {#if progress.phase === "downloading" && progress.total}
          <p class="display-small pct">{percent}%</p>
        {/if}
      </div>
      <p class="keep-open body-medium">
        <Icon name="info" size={18} />
        {mode === "panel"
          ? "Keep this panel and the Google Photos tab open until the backup finishes."
          : "Keep this tab and the Google Photos tab open until the backup finishes."}
      </p>
    {:else if view === "busyElsewhere"}
      <h2 class="headline-small">A backup is running elsewhere</h2>
      <p class="body-large muted">
        Another {mode === "panel" ? "tab or window" : "window or the side panel"} is backing up. This page
        updates when it finishes.
      </p>
    {:else if view === "needsFolder"}
      <h2 class="headline-small">Back up to this computer</h2>
      <p class="body-large muted">
        Photos and videos go into folders by year and month. Use the same folder for future backups
        to skip items already backed up.
      </p>
    {:else if view === "needsPermission"}
      <h2 class="headline-small">Folder access required</h2>
      <p class="body-large muted">
        Allow Chrome to read and write files in “{root?.name}”.
      </p>
    {:else if !summary}
      <p class="body-large muted">Reading the backup folder…</p>
    {:else if hasBackup}
      {@render backupStats(summary)}
    {:else}
      <h2 class="headline-small">Back up to “{root?.name}”</h2>
      <p class="body-large muted">
        A first backup can take hours for a large library. You can stop and continue later.
      </p>
    {/if}

    {#if summary?.indexUnreadable && !running}
      <p class="note warning body-medium">
        <Icon name="warning" size={18} />
        The backup index is unreadable. The next backup will try to match existing files by name and size.
      </p>
    {/if}

    {#if view === "needsPhotos"}
      <p class="body-medium muted">
        Sign in to Google Photos if prompted{mode === "panel" ? "." : ", then return to this tab."}
      </p>
    {/if}

    {#if running || finished}
      <div class="stages">
        <RunStages
          {progress}
          {stage}
          albums={opts.albums}
          albumOnlyItems={opts.albumOnlyItems}
          {expectedLibrary}
          {rate}
          {eta}
        />
      </div>
    {/if}

    <div class="actions">
      {#if running}
        <Button size="m" variant="outlined" icon="stop" onclick={() => run?.stop()}>Stop backup</Button>
        <span class="body-medium muted">Files already backed up will stay in the folder.</span>
      {:else}
        {@render primaryButton()}
      {/if}
    </div>
  </section>

  <SettingsCard bind:opts disabled={running} onchange={saveOptions} />
  <CompatCard {photos} disabled={running || busyElsewhere} />
  <ActivityLog {log} />

  {#if mode === "panel"}
    <footer>
      <Button variant="text" icon="openInNew" onclick={() => void openInTab()}>Open in a tab</Button>
    </footer>
  {/if}
</main>

<style>
  .top-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: 840px;
    margin: 0 auto;
    padding: 16px 24px 8px;
  }
  .icon-btn {
    margin-left: auto;
    width: 40px;
    height: 40px;
    display: grid;
    place-items: center;
    border: none;
    border-radius: var(--shape-full);
    background: none;
    color: var(--on-surface-variant);
    cursor: pointer;
  }
  .top-bar h1 {
    margin: 0;
  }
  .mark {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    color: #fff;
    background: conic-gradient(
      from 200deg,
      var(--brand-blue),
      var(--brand-red),
      var(--brand-yellow),
      var(--brand-green),
      var(--brand-blue)
    );
  }
  main {
    max-width: 840px;
    margin: 0 auto;
    padding: 8px 24px 48px;
    display: grid;
    gap: 16px;
  }
  main.panel {
    padding-top: 16px;
    padding-bottom: 16px;
  }
  @media (max-width: 560px) {
    .top-bar,
    main {
      padding-left: 16px;
      padding-right: 16px;
    }
  }
  /* Side panel and other narrow windows. */
  @media (max-width: 480px) {
    main {
      padding-left: 12px;
      padding-right: 12px;
      gap: 12px;
    }
    .status {
      padding: 20px;
    }
    .status :global(.headline-small) {
      font-size: 1.25rem;
      line-height: 1.75rem;
    }
    .status :global(.body-large) {
      font-size: 0.875rem;
      line-height: 1.25rem;
    }
    .status :global(.display-small) {
      font-size: 1.75rem;
      line-height: 2.25rem;
    }
    .actions {
      margin-top: 12px;
    }
    .stages {
      padding: 16px;
    }
  }
  footer {
    display: flex;
    justify-content: center;
  }
  .status {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 28px 32px;
  }
  @media (max-width: 560px) {
    .status {
      padding: 20px;
    }
  }
  .status p,
  .status h2 {
    margin: 0;
  }
  .status h2 {
    margin-bottom: 4px;
  }
  .eyebrow {
    color: var(--primary);
  }
  .count {
    font-variant-numeric: tabular-nums;
  }
  .stats {
    margin-bottom: 4px !important;
  }
  .run-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
  }
  .pct {
    color: var(--primary);
    font-variant-numeric: tabular-nums;
  }
  .keep-open,
  .note {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--on-surface-variant);
  }
  .note.warning {
    margin-top: 8px;
    padding: 12px 16px;
    border-radius: var(--shape-l);
    background: var(--warning-container);
    color: var(--on-warning-container);
  }
  .stages {
    margin-top: 16px;
    padding: 20px;
    border-radius: var(--shape-l);
    background: var(--surface);
  }
  .actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 16px;
    margin-top: 16px;
  }
  .actions:empty {
    display: none;
  }
  .banner {
    display: flex;
    gap: 16px;
    padding: 16px 20px;
    margin-bottom: 12px;
    border-radius: var(--shape-l);
  }
  .banner p {
    margin: 0;
  }
  .banner.success {
    background: var(--success-container);
    color: var(--on-success-container);
  }
  .banner.warning {
    background: var(--warning-container);
    color: var(--on-warning-container);
  }
  .banner.error {
    background: var(--error-container);
    color: var(--on-error-container);
  }
  .banner.neutral {
    background: var(--surface-container-highest);
    color: var(--on-surface);
  }
  .reasons {
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 8px 0 0;
    padding: 0;
  }
  .warnings {
    margin: 8px 0 0;
    padding-left: 18px;
    display: grid;
    gap: 2px;
  }
  .reasons li {
    padding: 4px 10px;
    border-radius: var(--shape-s);
    box-shadow: inset 0 0 0 1px currentColor;
  }
</style>
