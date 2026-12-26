<script lang="ts">
  import { Minus, Plus } from '@lucide/svelte';
  interface Props {
    label: string;
    unit?: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    onchange: (v: number) => void;
  }
  let { label, unit = '', value, min, max, step = 1, onchange }: Props = $props();
  const id = $props.id();
  const put = (v: number) => onchange(Math.min(max, Math.max(min, Math.round(v))));

  function typed(e: Event & { currentTarget: HTMLInputElement }) {
    const v = e.currentTarget.valueAsNumber;
    if (Number.isFinite(v)) put(v);
    e.currentTarget.value = String(value);
  }
</script>

<div>
  <label for={id}>{label}</label>
  <button class="icon-btn small" aria-label="Less, {label}" disabled={value <= min} onclick={() => put(value - step)}><Minus size={16} /></button>
  <input {id} type="number" {min} {max} {value} onchange={typed} />
  <button class="icon-btn small" aria-label="More, {label}" disabled={value >= max} onclick={() => put(value + step)}><Plus size={16} /></button>
  <span class="quiet">{unit}</span>
</div>

<style>
  div {
    display: flex;
    align-items: center;
    gap: var(--s1);
    min-height: 40px;
  }

  label {
    flex: 1;
  }

  input {
    width: 46px;
    padding: 4px 0;
    border: 1px solid var(--line);
    border-radius: 7px;
    background: var(--deep);
    text-align: center;
    appearance: textfield;
    -moz-appearance: textfield;
  }

  input::-webkit-inner-spin-button {
    -webkit-appearance: none;
  }

  span {
    width: 28px;
  }
</style>
