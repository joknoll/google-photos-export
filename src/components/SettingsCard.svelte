<script lang="ts">
  import type { BackupOptions } from "@/lib/backup-state";
  import Icon from "./Icon.svelte";
  import Switch from "./Switch.svelte";

  let {
    opts = $bindable(),
    disabled,
    onchange,
  }: { opts: BackupOptions; disabled: boolean; onchange: () => void } = $props();

  let open = $state(false);
  const CONCURRENCY = [1, 2, 3, 4, 6, 8];

  const summary = $derived(
    [
      opts.includeArchived ? "Archived items" : "No archived items",
      opts.livePhotoVideos && "Live Photo videos",
      opts.albums && (opts.albumOnlyItems ? "Albums + shared album photos" : "Album files"),
      `${opts.concurrency} at a time`,
    ]
      .filter(Boolean)
      .join(" · "),
  );
</script>

<section class="settings">
  <button
    type="button"
    class="header m3-layer"
    aria-expanded={open}
    aria-controls="settings-body"
    onclick={() => (open = !open)}
  >
    <Icon name="tune" />
    <span class="text">
      <span class="title-medium">What to back up</span>
      {#if !open}<span class="body-medium muted">{summary}</span>{/if}
    </span>
    <span class="chevron" class:open><Icon name="expandMore" /></span>
  </button>

  {#if open}
    <div class="body" id="settings-body">
      {#if disabled}
        <p class="body-small muted note">Settings can't be changed while a backup is running.</p>
      {/if}
      <label class="row">
        <span class="text">
          <span class="body-large">Archived items</span>
          <span class="body-medium muted">Include photos you've moved to the Archive</span>
        </span>
        <Switch bind:checked={opts.includeArchived} {disabled} {onchange} />
      </label>
      <label class="row">
        <span class="text">
          <span class="body-large">Live Photo videos</span>
          <span class="body-medium muted">Save the motion part next to the photo, e.g. <code>IMG_1234.mov</code></span>
        </span>
        <Switch bind:checked={opts.livePhotoVideos} {disabled} {onchange} />
      </label>
      <label class="row">
        <span class="text">
          <span class="body-large">Album files</span>
          <span class="body-medium muted">
            One JSON file per album listing its photos, in <code>.gphotos-backup/albums</code>. Photos aren't copied twice.
          </span>
        </span>
        <Switch bind:checked={opts.albums} {disabled} {onchange} />
      </label>
      <label class="row sub" class:off={!opts.albums}>
        <span class="text">
          <span class="body-large">Photos from shared albums</span>
          <span class="body-medium muted">
            Also download album photos that aren't in your library, like other people's photos, into “From shared albums”
          </span>
        </span>
        <Switch bind:checked={opts.albumOnlyItems} disabled={disabled || !opts.albums} {onchange} />
      </label>
      <div class="row">
        <span class="text">
          <span class="body-large" id="conc-label">Parallel downloads</span>
          <span class="body-medium muted">More is faster but uses more bandwidth</span>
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
  {/if}
</section>

<style>
  .settings {
    border-radius: var(--shape-xl);
    box-shadow: inset 0 0 0 1px var(--outline-variant);
    overflow: hidden;
  }
  .header {
    display: flex;
    align-items: center;
    gap: 16px;
    width: 100%;
    padding: 16px 20px;
    border: none;
    background: none;
    text-align: left;
    cursor: pointer;
    color: var(--on-surface-variant);
  }
  .header .text .title-medium {
    color: var(--on-surface);
  }
  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .chevron {
    transition: rotate 200ms var(--ease-standard);
  }
  .chevron.open {
    rotate: 180deg;
  }
  .body {
    padding: 0 8px 12px;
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
    box-shadow: inset 0 0 0 1px var(--outline);
    overflow: hidden;
  }
  .seg {
    min-width: 40px;
    height: 36px;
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
