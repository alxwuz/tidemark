<script lang="ts" generics="T extends string | number">
  interface Props {
    label: string;
    value: T;
    options: { value: T; name: string }[];
    hideLabel?: boolean;
    onchange: (v: T) => void;
  }
  let { label, value, options, hideLabel = false, onchange }: Props = $props();
  const group = $props.id();
</script>

<fieldset>
  <legend class={{ hidden: hideLabel }}>{label}</legend>
  <div>
    {#each options as o (o.value)}
      <label class={{ on: o.value === value }}>
        <input type="radio" name={group} checked={o.value === value} onchange={() => onchange(o.value)} />
        {o.name}
      </label>
    {/each}
  </div>
</fieldset>

<style>
  fieldset {
    margin: 0;
    padding: 6px 0;
    border: 0;
  }

  legend {
    margin-bottom: 6px;
    padding: 0;
  }

  .hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  div {
    display: flex;
    padding: 3px;
    border-radius: 9px;
    background: var(--deep);
  }

  label {
    flex: 1;
    padding: 6px 8px;
    border-radius: 7px;
    color: var(--mist);
    text-align: center;
    cursor: pointer;
    transition: background var(--quick) var(--ease), color var(--quick) var(--ease);
  }

  label.on {
    background: var(--raised);
    color: var(--foam);
  }

  label:has(:focus-visible) {
    outline: 2px solid var(--accent);
  }

  input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
</style>
