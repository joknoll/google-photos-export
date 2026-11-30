<script lang="ts">
  let {
    checked = $bindable(false),
    disabled = false,
    id,
    onchange,
  }: { checked?: boolean; disabled?: boolean; id?: string; onchange?: () => void } = $props();
</script>

<span class="switch">
  <input type="checkbox" role="switch" {id} bind:checked {disabled} {onchange} />
  <span class="handle">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" /></svg>
  </span>
</span>

<style>
  .switch {
    display: inline-flex;
    position: relative;
    width: 52px;
    height: 32px;
    flex-shrink: 0;
  }
  input {
    appearance: none;
    width: 52px;
    height: 32px;
    margin: 0;
    border-radius: var(--shape-full);
    background: var(--surface-container-highest);
    border: 2px solid var(--outline);
    cursor: pointer;
    transition: background-color 200ms var(--ease-standard), border-color 200ms var(--ease-standard);
  }
  .handle {
    position: absolute;
    top: 50%;
    left: 8px;
    width: 16px;
    height: 16px;
    translate: 0 -50%;
    border-radius: var(--shape-full);
    background: var(--outline);
    pointer-events: none;
    display: flex;
    align-items: center;
    justify-content: center;
    transition:
      left 300ms var(--ease-fast-spatial),
      width 200ms var(--ease-standard),
      height 200ms var(--ease-standard),
      background-color 200ms var(--ease-standard);
  }
  svg {
    width: 16px;
    height: 16px;
    fill: var(--on-primary-container);
    opacity: 0;
    transition: opacity 200ms var(--ease-standard);
  }
  input:checked {
    background: var(--primary);
    border-color: var(--primary);
  }
  input:checked + .handle {
    left: 24px;
    width: 24px;
    height: 24px;
    background: var(--on-primary);
  }
  input:checked + .handle svg {
    opacity: 1;
  }
  .switch:hover input:enabled:not(:checked) + .handle {
    background: var(--on-surface-variant);
  }
  .switch:hover input:enabled:checked + .handle {
    background: var(--primary-container);
  }
  input:disabled {
    cursor: default;
    opacity: 0.38;
  }
  input:disabled + .handle {
    opacity: 0.38;
  }
</style>
