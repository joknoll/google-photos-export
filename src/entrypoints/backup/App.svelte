<script lang="ts">
  import { onMount } from 'svelte';
  import { BackupRun, type BackupOptions, type Progress } from '@/lib/backup';
  import { GooglePhotos, PHOTOS_URL } from '@/lib/gphotos';
  import { hasPermission, loadRootHandle, saveRootHandle } from '@/lib/handle-store';
  import { DEV_BRIDGE, isDevMessage } from '@/lib/dev-bridge';

  type LogLine = { time: string; level: 'info' | 'warn' | 'error'; msg: string };

  let root = $state<FileSystemDirectoryHandle>();
  let rootGranted = $state(false);
  let photos = $state<GooglePhotos | null>(null);
  let run = $state<BackupRun>();
  const emptyProgress = (phase: Progress['phase']): Progress => ({
    phase,
    scanned: 0,
    albumsRead: 0,
    albumsTotal: 0,
    total: 0,
    done: 0,
    failed: 0,
    bytes: 0,
  });
  let progress = $state<Progress>(emptyProgress('idle'));
  let log = $state<LogLine[]>([]);
  let opts = $state<BackupOptions>({
    concurrency: 3,
    includeArchived: true,
    livePhotoVideos: true,
    albums: true,
    albumOnlyItems: true,
  });

  const running = $derived(['scanning', 'albums', 'downloading'].includes(progress.phase));
  const percent = $derived(progress.total ? ((progress.done + progress.failed) / progress.total) * 100 : 0);
  const canStart = $derived(!running && !!root && rootGranted && !!photos);

  function addLog(level: LogLine['level'], msg: string) {
    log = [...log.slice(-499), { time: new Date().toLocaleTimeString(), level, msg }];
  }

  function formatBytes(n: number) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i++;
    }
    return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
  }

  async function findPhotosTab() {
    photos = await GooglePhotos.connect();
  }

  async function chooseFolder() {
    try {
      const handle = await window.showDirectoryPicker({ id: 'gphotos-backup', mode: 'readwrite' });
      await saveRootHandle(handle);
      root = handle;
      rootGranted = true;
    } catch (err) {
      if ((err as DOMException).name !== 'AbortError') addLog('error', String(err));
    }
  }

  async function grantAccess() {
    if (root) rootGranted = await hasPermission(root, true);
  }

  async function start() {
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
    log = [];
    progress = emptyProgress('scanning');
    run = new BackupRun(root, photos, $state.snapshot(opts), {
      onProgress: (p) => (progress = p),
      onLog: addLog,
    });
    await run.run();
  }

  onMount(() => {
    void (async () => {
      root = await loadRootHandle();
      if (root) rootGranted = await hasPermission(root);
      await findPhotosTab();
    })();

    // Notice Photos tabs opening/closing while idle.
    const onTabUpdated = (_id: number, info: { status?: string }) => {
      if (info.status === 'complete' && !running) void findPhotosTab();
    };
    browser.tabs.onUpdated.addListener(onTabUpdated);

    const warnOnLeave = (e: BeforeUnloadEvent) => {
      if (running) e.preventDefault();
    };
    window.addEventListener('beforeunload', warnOnLeave);

    // Dev-only remote control (see src/lib/dev-bridge.ts).
    const onDevMessage = (msg: unknown, _sender: unknown, sendResponse: (r: unknown) => void) => {
      if (!isDevMessage(msg) || msg.cmd === 'reload') return false;
      if (msg.cmd === 'start' && canStart) void start();
      if (msg.cmd === 'stop') run?.stop();
      sendResponse({
        root: root?.name,
        rootGranted,
        photosConnected: !!photos,
        progress: $state.snapshot(progress),
        log: $state.snapshot(log).slice(-40),
      });
      return false;
    };
    if (DEV_BRIDGE) browser.runtime.onMessage.addListener(onDevMessage);

    return () => {
      if (DEV_BRIDGE) browser.runtime.onMessage.removeListener(onDevMessage);
      browser.tabs.onUpdated.removeListener(onTabUpdated);
      window.removeEventListener('beforeunload', warnOnLeave);
    };
  });
</script>

<main>
  <h1>Google Photos Backup</h1>

  <section class="card">
    <h2>1. Backup folder</h2>
    {#if root}
      <p>
        <code>{root.name}</code>
        {#if rootGranted}<span class="ok">access granted</span>{:else}<span class="warn">needs permission</span>{/if}
      </p>
    {:else}
      <p class="muted">No folder chosen yet.</p>
    {/if}
    <div class="row">
      <button onclick={chooseFolder} disabled={running}>{root ? 'Change folder' : 'Choose folder'}</button>
      {#if root && !rootGranted}<button onclick={grantAccess}>Grant access</button>{/if}
    </div>
  </section>

  <section class="card">
    <h2>2. Google Photos</h2>
    {#if photos}
      <p><span class="ok">Connected</span> to an open Google Photos tab. Keep it open during the backup.</p>
    {:else}
      <p class="muted">Open Google Photos and sign in. The backup talks to Google through that tab.</p>
      <div class="row">
        <a class="button" href={PHOTOS_URL} target="_blank" rel="noreferrer">Open Google Photos</a>
        <button onclick={findPhotosTab}>Check again</button>
      </div>
    {/if}
  </section>

  <section class="card">
    <h2>3. Back up</h2>
    <div class="options">
      <label>
        Parallel downloads
        <input type="number" min="1" max="8" bind:value={opts.concurrency} disabled={running} />
      </label>
      <label><input type="checkbox" bind:checked={opts.includeArchived} disabled={running} /> Include archived items</label>
      <label><input type="checkbox" bind:checked={opts.livePhotoVideos} disabled={running} /> Save live photo videos</label>
      <label><input type="checkbox" bind:checked={opts.albums} disabled={running} /> Export albums (manifests in <code>.gphotos-backup/albums/</code>)</label>
      <label class="sub">
        <input type="checkbox" bind:checked={opts.albumOnlyItems} disabled={running || !opts.albums} />
        Also download album photos that aren't in your library (e.g. others' photos in shared albums), into <code>From shared albums/</code>
      </label>
    </div>
    <div class="row">
      {#if running}
        <button class="danger" onclick={() => run?.stop()}>Stop</button>
      {:else}
        <button class="primary" onclick={start} disabled={!canStart}>Start backup</button>
      {/if}
    </div>

    {#if progress.phase !== 'idle'}
      <div class="progress">
        <progress
          max="100"
          value={progress.phase === 'scanning' ? undefined : progress.phase === 'albums' ? (progress.albumsRead / (progress.albumsTotal || 1)) * 100 : percent}
        ></progress>
        <p>
          {#if progress.phase === 'scanning'}
            Scanning library… {progress.scanned.toLocaleString()} items found
          {:else if progress.phase === 'albums'}
            Reading albums… {progress.albumsRead} / {progress.albumsTotal}
          {:else}
            {progress.done.toLocaleString()} / {progress.total.toLocaleString()} downloaded
            · {formatBytes(progress.bytes)}
            {#if progress.failed}<span class="error">· {progress.failed} failed</span>{/if}
            · <strong>{progress.phase}</strong>
          {/if}
        </p>
      </div>
    {/if}
  </section>

  {#if log.length}
    <section class="card">
      <h2>Log</h2>
      <ol class="log">
        {#each log as line, i (i)}
          <li class={line.level}><time>{line.time}</time> {line.msg}</li>
        {/each}
      </ol>
    </section>
  {/if}
</main>
