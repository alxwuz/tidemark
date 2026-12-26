<script lang="ts">
  let { label, checked, onchange }: { label: string; checked: boolean; onchange: (v: boolean) => void } = $props();
</script>

<label>
  <span>{label}</span>
  <input type="checkbox" role="switch" {checked} onchange={(e) => onchange(e.currentTarget.checked)} />
</label>

<style>
  label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s4);
    min-height: 40px;
    cursor: pointer;
  }

  input {
    appearance: none;
    -webkit-appearance: none;
    position: relative;
    flex: none;
    width: 38px;
    height: 22px;
    margin: 0;
    border-radius: 11px;
    background: var(--line);
    cursor: pointer;
    transition: background var(--quick) var(--ease);
  }

  input::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--foam);
    transition: transform var(--quick) var(--ease), background var(--quick) var(--ease);
  }

  input:checked {
    background: var(--accent);
  }

  input:checked::after {
    background: var(--deep);
    transform: translateX(16px);
  }
</style>
