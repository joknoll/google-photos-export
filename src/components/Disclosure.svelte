<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon, { type IconName } from "./Icon.svelte";

  let {
    icon,
    title,
    summary,
    badge,
    open = $bindable(false),
    children,
  }: {
    icon: IconName;
    title: string;
    /** One line shown under the title while collapsed. */
    summary?: string;
    /** Small count shown next to the chevron, e.g. problems. */
    badge?: number;
    open?: boolean;
    children: Snippet;
  } = $props();

  const id = $props.id();
</script>

<section class="disclosure" class:open>
  <button
    type="button"
    class="header m3-layer"
    aria-expanded={open}
    aria-controls="{id}-body"
    onclick={() => (open = !open)}
  >
    <span class="lead"><Icon name={icon} /></span>
    <span class="text">
      <span class="title-medium title">{title}</span>
      {#if summary}
        <span class="collapse summary-wrap" aria-hidden={open}>
          <span class="body-medium muted summary">{summary}</span>
        </span>
      {/if}
    </span>
    {#if badge}<span class="badge label-medium">{badge}</span>{/if}
    <span class="chevron"><Icon name="expandMore" /></span>
  </button>

  <div class="collapse body-wrap" id="{id}-body" inert={!open}>
    <div>
      <div class="body">{@render children()}</div>
    </div>
  </div>
</section>

<style>
  .disclosure {
    border-radius: var(--shape-xl);
    box-shadow: inset 0 0 0 1px var(--outline-variant);
    overflow: clip;
  }
  .header {
    display: flex;
    /* Top-aligned so icons stay put while the summary collapses. */
    align-items: flex-start;
    gap: 16px;
    width: 100%;
    padding: 16px 20px;
    border: none;
    border-radius: inherit;
    background: none;
    text-align: left;
    cursor: pointer;
    color: var(--on-surface-variant);
  }
  .open .header {
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }
  /* Focus shows as the state-layer tint (see .m3-layer), not a ring. */
  .header:focus-visible {
    outline: none;
  }
  .lead,
  .chevron {
    height: 24px;
    display: grid;
    place-items: center;
  }
  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .title {
    color: var(--on-surface);
  }
  .badge {
    min-width: 20px;
    height: 20px;
    margin-top: 2px;
    padding: 0 6px;
    border-radius: var(--shape-full);
    background: var(--error);
    color: var(--surface);
    display: grid;
    place-items: center;
  }
  .chevron {
    transition: rotate 250ms var(--ease-standard);
  }
  .open .chevron {
    rotate: 180deg;
  }

  /* Height animation without measuring: a one-row grid going 1fr <-> 0fr. */
  .collapse {
    display: grid;
    grid-template-rows: 1fr;
    transition:
      grid-template-rows 250ms var(--ease-standard),
      opacity 200ms var(--ease-standard);
  }
  /* The grid child must have no padding or border, or it can't reach 0 height. */
  .collapse > * {
    min-height: 0;
    overflow: hidden;
  }
  .summary-wrap {
    grid-template-rows: 1fr;
  }
  .open .summary-wrap {
    grid-template-rows: 0fr;
    opacity: 0;
  }
  .body-wrap {
    grid-template-rows: 0fr;
    opacity: 0;
  }
  .open .body-wrap {
    grid-template-rows: 1fr;
    opacity: 1;
  }
  .body {
    padding: 0 8px 12px;
  }
  /* Long summaries (e.g. settings) stay at two lines. */
  .summary {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  @media (max-width: 480px) {
    .header {
      gap: 12px;
      padding: 14px 16px;
    }
  }
</style>
