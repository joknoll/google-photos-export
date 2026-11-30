<script lang="ts">
  import type { CheckResult, CompatReport, GooglePhotos } from "@/lib/gphotos";
  import { formatWhen, plural } from "@/lib/format";
  import Button from "./Button.svelte";
  import Disclosure from "./Disclosure.svelte";
  import Icon, { type IconName } from "./Icon.svelte";
  import LinearProgress from "./LinearProgress.svelte";

  let { photos, disabled }: { photos: GooglePhotos | null; disabled: boolean } = $props();

  let report = $state<CompatReport>();
  let checking = $state(false);
  let error = $state<string>();

  const problems = $derived(report?.checks.filter((c) => c.status === "fail" || c.status === "warn") ?? []);
  const summary = $derived(
    checking
      ? "Checking…"
      : error
        ? "The check couldn't run"
        : !report
          ? "Not checked yet"
          : `${problems.length ? plural(problems.length, "problem") : "All checks passed"} · ${formatWhen(Date.parse(report.at))}`,
  );

  const ICONS: Record<CheckResult["status"], IconName> = {
    pass: "checkCircle",
    warn: "warning",
    fail: "error",
    skip: "dash",
  };

  async function run() {
    if (!photos) return;
    checking = true;
    error = undefined;
    try {
      report = await photos.checkCompatibility();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      checking = false;
    }
  }

  function save() {
    if (!report) return;
    const blob = new Blob([`${JSON.stringify(report, null, 2)}\n`], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(blob),
      download: `gphotos-api-check-${report.at.slice(0, 10)}.json`,
    });
    a.click();
    URL.revokeObjectURL(a.href);
  }
</script>

<Disclosure icon="factCheck" title="Compatibility" {summary} badge={problems.length || undefined}>
  <div class="content">
    <p class="body-medium muted intro">
      Checks that Google Photos still works the way this extension expects. It reads your newest items and
      downloads three of them into memory to compare names and sizes. Nothing is saved to the backup folder.
    </p>

    {#if checking}
      <LinearProgress label="Checking compatibility" />
    {/if}

    {#if error}
      <p class="body-medium error-text">{error}</p>
    {/if}

    {#if report && !checking}
      <ul class="checks">
        {#each report.checks as check (check.id + check.label)}
          <li class={check.status}>
            <span class="status"><Icon name={ICONS[check.status]} size={20} /></span>
            <span class="text">
              <span class="body-large">{check.label}</span>
              {#if check.detail}<span class="body-medium muted">{check.detail}</span>{/if}
              {#if check.fix}<code class="fix">{check.fix}</code>{/if}
            </span>
          </li>
        {/each}
      </ul>
      {#if report.build}
        <p class="body-small muted">Google Photos build {report.build}</p>
      {/if}
    {/if}

    <div class="actions">
      <Button variant="tonal" icon="factCheck" onclick={run} disabled={!photos || disabled || checking}>
        {report ? "Check again" : "Run check"}
      </Button>
      {#if report && !checking}
        <Button variant="text" icon="download" onclick={save}>Save test data</Button>
      {/if}
      {#if !photos}
        <span class="body-medium muted">Needs an open Google Photos tab.</span>
      {:else if disabled}
        <span class="body-medium muted">Available when no backup is running.</span>
      {/if}
    </div>
    {#if report && !checking}
      <p class="body-small muted">
        Test data contains Google's responses from this check with names, links and IDs replaced. Capture times and
        file sizes are kept.
      </p>
    {/if}
  </div>
</Disclosure>

<style>
  .content {
    display: grid;
    gap: 12px;
    padding: 0 12px 4px;
  }
  .intro {
    margin: 0;
  }
  .error-text {
    margin: 0;
    color: var(--error);
  }
  .checks {
    list-style: none;
    margin: 0;
    padding: 8px 16px;
    display: grid;
    gap: 0;
    border-radius: var(--shape-l);
    background: var(--surface-container-low);
  }
  .checks li {
    display: grid;
    grid-template-columns: 20px 1fr;
    gap: 12px;
    padding: 6px 0;
  }
  .status {
    padding-top: 2px;
    color: var(--outline);
  }
  .pass .status {
    color: var(--brand-green);
  }
  .warn .status {
    color: var(--brand-yellow);
  }
  .fail .status {
    color: var(--error);
  }
  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .fix {
    margin-top: 4px;
    font-size: 0.8125rem;
    color: var(--on-surface);
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 12px;
  }
  .content > p.body-small {
    margin: 0;
  }
</style>
