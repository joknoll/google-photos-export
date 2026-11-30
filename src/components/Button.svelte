<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon, { type IconName } from "./Icon.svelte";

  let {
    variant = "filled",
    size = "s",
    icon,
    href,
    disabled = false,
    onclick,
    title,
    children,
  }: {
    variant?: "filled" | "tonal" | "outlined" | "text";
    size?: "s" | "m";
    icon?: IconName;
    href?: string;
    disabled?: boolean;
    onclick?: () => void;
    title?: string;
    children: Snippet;
  } = $props();
</script>

{#if href}
  <a class="btn m3-layer {variant} {size}" class:has-icon={icon} {href} {title} target="_blank" rel="noreferrer">
    {#if icon}<Icon name={icon} size={size === "m" ? 24 : 18} />{/if}
    {@render children()}
  </a>
{:else}
  <button type="button" class="btn m3-layer {variant} {size}" class:has-icon={icon} {disabled} {onclick} {title}>
    {#if icon}<Icon name={icon} size={size === "m" ? 24 : 18} />{/if}
    {@render children()}
  </button>
{/if}

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    border: none;
    border-radius: var(--shape-full);
    background: transparent;
    cursor: pointer;
    user-select: none;
    text-decoration: none;
    white-space: nowrap;
    font-weight: 500;
    transition:
      background-color 150ms var(--ease-standard),
      box-shadow 150ms var(--ease-standard);
  }
  .s {
    height: 40px;
    padding: 0 16px;
    font-size: 0.875rem;
  }
  .s.has-icon {
    padding-left: 12px;
  }
  .m {
    height: 56px;
    padding: 0 24px;
    font-size: 1rem;
    gap: 8px;
  }
  .m.has-icon {
    padding-left: 20px;
  }
  .filled {
    background: var(--primary);
    color: var(--on-primary);
  }
  @media (hover: hover) {
    .filled:hover:not(:disabled) {
      box-shadow: var(--elevation-1);
    }
  }
  .tonal {
    background: var(--secondary-container);
    color: var(--on-secondary-container);
  }
  .outlined {
    color: var(--on-surface-variant);
    box-shadow: inset 0 0 0 1px var(--outline-variant);
  }
  .text {
    color: var(--primary);
    padding: 0 12px;
  }
  .text.has-icon {
    padding-left: 12px;
  }
  .btn:disabled {
    background: color-mix(in srgb, var(--on-surface) 12%, transparent);
    color: color-mix(in srgb, var(--on-surface) 38%, transparent);
    box-shadow: none;
    cursor: default;
  }
  .text:disabled,
  .outlined:disabled {
    background: transparent;
  }
</style>
