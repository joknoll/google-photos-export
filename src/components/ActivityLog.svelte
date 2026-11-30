<script lang="ts" module>
  export type LogLine = { time: string; level: "info" | "warn" | "error" | "run"; msg: string };
</script>

<script lang="ts">
  import { tick } from "svelte";
  import Button from "./Button.svelte";
  import Disclosure from "./Disclosure.svelte";

  let { log }: { log: LogLine[] } = $props();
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

<Disclosure icon="info" title="Backup log" badge={problems}>
    <div class="content">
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
        <p class="body-medium muted empty">No activity in this tab yet.</p>
      {/if}
    </div>
</Disclosure>

<style>
  .content {
    padding: 0 4px;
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
