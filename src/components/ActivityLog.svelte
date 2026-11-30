<script lang="ts" module>
  export type LogLine = { time: string; level: "info" | "warn" | "error" | "run"; msg: string };
</script>

<script lang="ts">
  import { tick } from "svelte";
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";

  let { log }: { log: LogLine[] } = $props();
  let open = $state(false);
  let copied = $state(false);
  let list = $state<HTMLOListElement>();

  const problems = $derived(log.filter((l) => l.level === "error" || l.level === "warn").length);

  // Follow the tail while the user is at the bottom.
  $effect.pre(() => {
    void log.length;
    if (!list) return;
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
    if (atBottom) void tick().then(() => list && (list.scrollTop = list.scrollHeight));
  });

  async function copy() {
    const text = log
      .map((l) => (l.level === "run" ? `--- ${l.msg} ---` : `${l.time} [${l.level}] ${l.msg}`))
      .join("\n");
    await navigator.clipboard.writeText(text);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }
</script>

<section class="activity">
  <button
    type="button"
    class="header m3-layer"
    aria-expanded={open}
    aria-controls="activity-body"
    onclick={() => (open = !open)}
  >
    <Icon name="info" />
    <span class="title-medium grow">Activity</span>
    {#if problems}<span class="badge label-medium">{problems}</span>{/if}
    <span class="chevron" class:open><Icon name="expandMore" /></span>
  </button>
  {#if open}
    <div class="body" id="activity-body">
      {#if log.length}
        <ol class="log" bind:this={list}>
          {#each log as line, i (i)}
            {#if line.level === "run"}
              <li class="run">{line.msg}</li>
            {:else}
              <li class={line.level}><time>{line.time}</time> {line.msg}</li>
            {/if}
          {/each}
        </ol>
        <div class="tools">
          <Button variant="text" icon={copied ? "check" : "copy"} onclick={copy}>
            {copied ? "Copied" : "Copy log"}
          </Button>
        </div>
      {:else}
        <p class="body-medium muted empty">Nothing yet. Details of each backup show up here.</p>
      {/if}
    </div>
  {/if}
</section>

<style>
  .activity {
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
  .grow {
    flex: 1;
    color: var(--on-surface);
  }
  .badge {
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: var(--shape-full);
    background: var(--error);
    color: var(--surface);
    display: grid;
    place-items: center;
  }
  .chevron {
    transition: rotate 200ms var(--ease-standard);
  }
  .chevron.open {
    rotate: 180deg;
  }
  .body {
    padding: 0 12px 8px;
  }
  .empty {
    margin: 0 8px 12px;
  }
  .log {
    list-style: none;
    margin: 0;
    padding: 12px;
    max-height: 320px;
    overflow: auto;
    background: var(--surface-container-low);
    border-radius: var(--shape-l);
    font:
      12px/1.6 var(--font-mono);
    overflow-wrap: anywhere;
  }
  .log time {
    color: var(--on-surface-variant);
  }
  .log .warn {
    color: var(--warning);
  }
  .log .error {
    color: var(--error);
  }
  .log .run {
    margin: 8px 0 4px;
    padding-top: 8px;
    border-top: 1px solid var(--outline-variant);
    color: var(--on-surface-variant);
    font-family: var(--font);
    font-weight: 500;
  }
  .log .run:first-child {
    margin-top: 0;
    padding-top: 0;
    border-top: none;
  }
  .tools {
    display: flex;
    justify-content: flex-end;
    padding-top: 4px;
  }
</style>
