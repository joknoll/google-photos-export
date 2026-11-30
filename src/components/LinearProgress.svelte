<script lang="ts">
  /** 0..1, or undefined for indeterminate. */
  let { value, label }: { value?: number; label?: string } = $props();
  const pct = $derived(value === undefined ? undefined : Math.max(0, Math.min(1, value)) * 100);
</script>

<div
  class="track"
  class:indeterminate={pct === undefined}
  role="progressbar"
  aria-label={label}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={pct === undefined ? undefined : Math.round(pct)}
>
  {#if pct === undefined}
    <span class="bar"></span>
  {:else}
    <span class="fill" style:width="{pct}%"></span>
    <span class="rest"></span>
  {/if}
</div>

<style>
  .track {
    display: flex;
    gap: 4px;
    height: 4px;
    width: 100%;
    position: relative;
    overflow: hidden;
  }
  .fill {
    background: var(--primary);
    border-radius: var(--shape-full);
    flex-shrink: 0;
    transition: width 250ms var(--ease-standard);
  }
  .rest {
    flex-grow: 1;
    background: var(--secondary-container);
    border-radius: var(--shape-full);
  }
  .indeterminate {
    background: var(--secondary-container);
    border-radius: var(--shape-full);
  }
  .bar {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 40%;
    background: var(--primary);
    border-radius: var(--shape-full);
    animation: slide 1.6s var(--ease-standard) infinite;
  }
  @keyframes slide {
    from {
      left: -40%;
    }
    to {
      left: 100%;
    }
  }
</style>
