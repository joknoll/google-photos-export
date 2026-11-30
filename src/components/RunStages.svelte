<script lang="ts">
  import type { Phase, Progress } from "@/lib/backup";
  import { formatBytes, formatCount, formatDuration, plural } from "@/lib/format";
  import Icon from "./Icon.svelte";
  import LinearProgress from "./LinearProgress.svelte";

  type StagePhase = Extract<Phase, "scanning" | "albums" | "downloading" | "manifests">;

  let {
    progress,
    /** The stage that is running, or the one the run ended in. */
    stage,
    albums,
    albumOnlyItems,
    expectedLibrary,
    rate,
    eta,
  }: {
    progress: Progress;
    stage: StagePhase;
    albums: boolean;
    albumOnlyItems: boolean;
    /** Library size from the previous run, to estimate scan progress. */
    expectedLibrary?: number;
    /** Bytes per second. */
    rate?: number;
    /** Milliseconds left. */
    eta?: number;
  } = $props();

  const order: StagePhase[] = ["scanning", "albums", "downloading", "manifests"];
  const ended = $derived(["done", "stopped", "error"].includes(progress.phase));

  function state(s: StagePhase): "done" | "active" | "pending" | "stopped" | "error" {
    const i = order.indexOf(s);
    const cur = order.indexOf(stage);
    if (i < cur || (progress.phase === "done" && i <= cur)) return "done";
    if (i > cur) return "pending";
    if (progress.phase === "stopped") return "stopped";
    if (progress.phase === "error") return "error";
    return "active";
  }

  const p = $derived(progress);
  const handled = $derived(p.done + p.failed);
  const scan = $derived(state("scanning"));
  const dl = $derived(state("downloading"));
</script>

{#snippet marker(st: ReturnType<typeof state>)}
  <span class="marker {st}">
    {#if st === "done"}
      <Icon name="checkCircle" size={20} />
    {:else if st === "active"}
      <span class="spinner"></span>
    {:else if st === "stopped"}
      <Icon name="stop" size={20} />
    {:else if st === "error"}
      <Icon name="error" size={20} />
    {:else}
      <Icon name="circle" size={20} />
    {/if}
  </span>
{/snippet}

<ol class="stages">
  <li class={scan}>
    {@render marker(scan)}
    <div class="body">
      <span class="title-medium">Check library</span>
      {#if scan === "active"}
        <span class="detail body-medium">{plural(p.scanned, "item")} found</span>
        <LinearProgress
          label="Checking library"
          value={expectedLibrary ? Math.min(p.scanned / expectedLibrary, 0.99) : undefined}
        />
      {:else if scan !== "pending"}
        <span class="detail body-medium">
          {plural(p.scanned, "item")}{scan === "done" ? ` · ${formatCount(p.newFromLibrary)} new` : ""}
        </span>
      {/if}
    </div>
  </li>

  {#if albums}
    {@const st = state("albums")}
    <li class={st}>
      {@render marker(st)}
      <div class="body">
        <span class="title-medium">Read albums</span>
        {#if st === "active"}
          <span class="detail body-medium">
            {p.albumsTotal
              ? `${formatCount(p.albumsRead)} of ${plural(p.albumsTotal, "album")}`
              : "Listing albums…"}
          </span>
          <LinearProgress
            label="Albums"
            value={p.albumsTotal ? p.albumsRead / p.albumsTotal : undefined}
          />
        {:else if st === "done"}
          <span class="detail body-medium">
            {plural(p.albumsTotal, "album")}{albumOnlyItems
              ? ` · ${formatCount(p.newFromAlbums)} new items outside your library`
              : ""}
          </span>
        {/if}
      </div>
    </li>
  {/if}

  <li class={dl}>
    {@render marker(dl)}
    <div class="body">
      <span class="title-medium">Download files</span>
      {#if dl !== "pending"}
        <span class="detail body-medium">
          {#if p.total === 0}
            No files to download
          {:else}
            <strong>{formatCount(p.done)}</strong> of {formatCount(p.total)} backed up
            {#if p.failed}· <span class="failed">{formatCount(p.failed)} failed</span>{/if}
            · {formatBytes(p.bytes)} transferred
            {#if dl === "active"}
              {#if rate}· {formatBytes(rate)}/s{/if}
              {#if eta !== undefined && handled > 0}· about {formatDuration(eta)} left{/if}
            {/if}
          {/if}
        </span>
      {/if}
      {#if dl === "active"}
        <LinearProgress label="Downloads" value={p.total ? handled / p.total : 1} />
      {/if}
    </div>
  </li>

  {#if albums}
    {@const st = state("manifests")}
    <li class={st}>
      {@render marker(st)}
      <div class="body">
        <span class="title-medium">Export album lists</span>
        {#if st === "done"}
          <span class="detail body-medium">{plural(p.albumsTotal, "list")} in <code>.gphotos-backup/albums</code></span>
        {:else if st === "active"}
          <LinearProgress label="Exporting album lists" />
        {:else if ended && st === "pending"}
          <span class="detail body-medium">Album lists were not exported.</span>
        {/if}
      </div>
    </li>
  {/if}
</ol>

<style>
  .stages {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
  }
  li {
    display: grid;
    grid-template-columns: 24px 1fr;
    gap: 16px;
    position: relative;
    padding-bottom: 20px;
  }
  li:last-child {
    padding-bottom: 0;
  }
  /* connector line */
  li:not(:last-child)::before {
    content: "";
    position: absolute;
    left: 11px;
    top: 28px;
    bottom: 4px;
    width: 2px;
    border-radius: 1px;
    background: var(--outline-variant);
  }
  li.done:not(:last-child)::before {
    background: var(--brand-green);
  }
  .marker {
    width: 24px;
    height: 24px;
    display: grid;
    place-items: center;
    color: var(--outline);
  }
  .marker.done {
    color: var(--brand-green);
  }
  .marker.active {
    color: var(--primary);
  }
  .marker.stopped {
    color: var(--on-surface-variant);
  }
  .marker.error {
    color: var(--error);
  }
  .spinner {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2.5px solid var(--secondary-container);
    border-top-color: var(--primary);
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    to {
      rotate: 1turn;
    }
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    padding-top: 0;
  }
  .pending .title-medium {
    color: var(--on-surface-variant);
    font-weight: 400;
  }
  .detail {
    color: var(--on-surface-variant);
    font-variant-numeric: tabular-nums;
  }
  .detail strong {
    color: var(--on-surface);
    font-weight: 500;
  }
  .failed {
    color: var(--error);
  }
</style>
