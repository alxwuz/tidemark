<script lang="ts">
  interface Props {
    label: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    show?: string;
    disabled?: boolean;
    bare?: boolean;
    oninput: (v: number) => void;
    onchange?: () => void;
  }
  let { label, value, min = 0, max = 1, step = 0.01, show, disabled = false, bare = false, oninput, onchange }: Props = $props();
  const fill = $derived(((value - min) / (max - min)) * 100);
</script>

<label class={{ bare, disabled }}>
  {#if !bare}<span>{label}</span><output>{show ?? `${Math.round(value * 100)}%`}</output>{/if}
  <input
    type="range"
    aria-label={label}
    {min}
    {max}
    {step}
    {value}
    {disabled}
    style:--fill="{fill}%"
    oninput={(e) => oninput(e.currentTarget.valueAsNumber)}
    {onchange}
  />
</label>

<style>
  label {
    display: grid;
    grid-template-columns: 1fr auto;
    padding: 6px 0;
  }

  label.bare {
    display: block;
    flex: 1;
    padding: 0;
  }

  output {
    color: var(--mist);
    font-variant-numeric: tabular-nums;
  }

  input {
    grid-column: 1 / -1;
  }

  .disabled {
    opacity: 0.45;
  }
</style>
