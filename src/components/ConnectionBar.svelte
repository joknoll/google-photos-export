<script lang="ts">
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import { PHOTOS_URL } from "@/lib/gphotos";

  let {
    photosConnected,
    folder,
    folderGranted,
    running,
    onChooseFolder,
    onGrantFolder,
  }: {
    photosConnected: boolean;
    folder?: FileSystemDirectoryHandle;
    folderGranted: boolean;
    running: boolean;
    onChooseFolder: () => void;
    onGrantFolder: () => void;
  } = $props();
  const folderName = $derived(folder ? folder.name || "Backup folder" : undefined);
</script>

<section class="pair" aria-label="Backup source and destination">
  <div class="tile">
    <span class="avatar photos"><Icon name="photo" /></span>
    <div class="text">
      <span class="title-medium">Google Photos</span>
      <span class="status body-medium" class:ok={photosConnected} class:warn={!photosConnected}>
        <span class="dot"></span>
        {photosConnected ? "Connected through an open tab" : "No Google Photos tab open"}
      </span>
    </div>
    {#if !photosConnected}
      <div class="actions">
        <Button variant="tonal" href={PHOTOS_URL} icon="openInNew">Open</Button>
      </div>
    {/if}
  </div>

  <span class="arrow" aria-hidden="true"><Icon name="arrowForward" /></span>

  <div class="tile">
    <span class="avatar folder"><Icon name="folder" /></span>
    <div class="text">
      <span class="title-medium name" title={folderName}>{folderName ?? "Backup folder"}</span>
      <span
        class="status body-medium"
        class:ok={folderName && folderGranted}
        class:warn={folderName && !folderGranted}
      >
        <span class="dot"></span>
        {#if !folderName}
          Not chosen yet
        {:else if folderGranted}
          Access granted
        {:else}
          Chrome needs permission again
        {/if}
      </span>
    </div>
    <div class="actions">
      {#if folderName && !folderGranted}
        <Button variant="tonal" icon="lock" onclick={onGrantFolder}>Allow</Button>
      {/if}
      {#if folderName}
        <Button variant="text" onclick={onChooseFolder} disabled={running}>Change</Button>
      {/if}
    </div>
  </div>
</section>

<style>
  .pair {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: stretch;
    gap: 8px;
  }
  .tile {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px 16px;
    padding: 16px;
    border-radius: var(--shape-xl);
    background: var(--surface-container-low);
    box-shadow: inset 0 0 0 1px var(--outline-variant);
    min-width: 0;
    align-content: flex-start;
  }
  .avatar {
    width: 40px;
    height: 40px;
    border-radius: var(--shape-m);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }
  .avatar.photos {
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
  .avatar.folder {
    background: var(--warning-container);
    color: var(--warning);
  }
  .text {
    display: flex;
    flex-direction: column;
    flex: 1 1 140px;
    min-width: 0;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--on-surface-variant);
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--outline);
  }
  .ok .dot {
    background: var(--brand-green);
  }
  .warn .dot {
    background: var(--brand-yellow);
  }
  .actions {
    display: flex;
    gap: 4px;
    margin-left: auto;
  }
  .arrow {
    align-self: center;
    color: var(--outline);
  }
  @media (max-width: 720px) {
    .pair {
      grid-template-columns: 1fr;
    }
    .arrow {
      justify-self: center;
      rotate: 90deg;
    }
  }
</style>
