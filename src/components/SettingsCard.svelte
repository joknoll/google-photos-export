<script lang="ts">
  import type { BackupOptions } from "@/lib/backup-state";
  import { plural } from "@/lib/format";
  import Disclosure from "./Disclosure.svelte";
  import Switch from "./Switch.svelte";

  let {
    opts = $bindable(),
    disabled,
    onchange,
  }: { opts: BackupOptions; disabled: boolean; onchange: () => void } = $props();

  const CONCURRENCY = [1, 2, 3, 4, 6, 8];

  const summary = $derived(
    [
      opts.includeArchived ? "Archive included" : "Archive excluded",
      opts.livePhotoVideos && "Live Photo videos",
      opts.albums && "Album lists",
      opts.albums && opts.albumOnlyItems && "Items only in albums",
      `${plural(opts.concurrency, "download")} at a time`,
    ]
      .filter(Boolean)
      .join(" · "),
  );
</script>

<Disclosure icon="tune" title="Settings" {summary}>
    <div class="rows">
      {#if disabled}
        <p class="body-small muted note">Settings are locked during a backup.</p>
      {/if}
      <label class="row">
        <span class="text">
          <span class="body-large">Archived items</span>
          <span class="body-medium muted">Include photos and videos from the Google Photos Archive.</span>
        </span>
        <Switch bind:checked={opts.includeArchived} {disabled} {onchange} />
      </label>
      <label class="row">
        <span class="text">
          <span class="body-large">Live Photo videos</span>
          <span class="body-medium muted">Save the video clip from Live Photos as a separate file.</span>
        </span>
        <Switch bind:checked={opts.livePhotoVideos} {disabled} {onchange} />
      </label>
      <label class="row">
        <span class="text">
          <span class="body-large">Export album lists</span>
          <span class="body-medium muted">
            Save one JSON file per album in <code>.gphotos-backup/albums</code>. Each list points to files in the backup.
          </span>
        </span>
        <Switch bind:checked={opts.albums} {disabled} {onchange} />
      </label>
      <label class="row sub" class:off={!opts.albums}>
        <span class="text">
          <span class="body-large">Items only in albums</span>
          <span class="body-medium muted">
            Save photos and videos that aren't in your library to “From shared albums”.
          </span>
        </span>
        <Switch bind:checked={opts.albumOnlyItems} disabled={disabled || !opts.albums} {onchange} />
      </label>
      <div class="row">
        <span class="text">
          <span class="body-large" id="conc-label">Downloads at once</span>
        </span>
        <div class="segmented" role="radiogroup" aria-labelledby="conc-label">
          {#each CONCURRENCY as n (n)}
            <label class="seg m3-layer" class:checked={opts.concurrency === n}>
              <input
                type="radio"
                name="concurrency"
                value={n}
                bind:group={opts.concurrency}
                {disabled}
                {onchange}
              />
              {n}
            </label>
          {/each}
        </div>
      </div>
    </div>
</Disclosure>

<style>
  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .note {
    margin: 0 12px 8px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 12px;
    border-radius: var(--shape-l);
    cursor: pointer;
  }
  .row:has(input:disabled) {
    cursor: default;
  }
  .row.sub {
    padding-left: 32px;
  }
  .row.off .text {
    opacity: 0.38;
  }
  .segmented {
    display: inline-flex;
    flex-shrink: 0;
    border-radius: var(--shape-full);
    /* A real border, so the selected segment's fill can't cover it. */
    border: 1px solid var(--outline);
    overflow: clip;
  }
  .seg {
    min-width: 40px;
    height: 38px;
    display: grid;
    place-items: center;
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    border-left: 1px solid var(--outline);
  }
  .seg:first-child {
    border-left: none;
  }
  .seg.checked {
    background: var(--secondary-container);
    color: var(--on-secondary-container);
    transition: background-color 150ms var(--ease-standard);
  }
  .seg input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .seg:has(input:focus-visible) {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
  }
  .seg:has(input:disabled) {
    cursor: default;
    opacity: 0.5;
  }
  @media (max-width: 560px) {
    .row:has(.segmented) {
      flex-wrap: wrap;
    }
  }
</style>
