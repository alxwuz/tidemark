<script lang="ts">
  import { Check, Plus, Trash2 } from '@lucide/svelte';
  import { api, type Task } from '../lib/api';
  import { store } from '../lib/store.svelte';
  import Drawer from './Drawer.svelte';

  let title = $state('');

  const isActive = (t: Task) => t.id === store.timer.active_task;

  async function run(work: Promise<Task[]>) {
    try {
      store.tasks = await work;
    } catch (e) {
      store.say(`${e}`);
    }
  }

  function add(e: SubmitEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    void run(api.addTask(title));
    title = '';
  }
</script>

<Drawer title="Tasks">
  <form onsubmit={add}>
    <input class="field" placeholder="What are you working on?" aria-label="New task" maxlength="200" bind:value={title} />
    <button class="icon-btn" aria-label="Add task" title="Add task" disabled={!title.trim()}><Plus size={20} /></button>
  </form>
  {#if store.tasks.length === 0}
    <p class="quiet empty">Add a task, then start the timer. Each finished focus session counts toward the task you picked.</p>
  {/if}
  <ul>
    {#each store.tasks as t (t.id)}
      <li class={{ active: isActive(t), done: t.done }}>
        <button
          class="tick"
          role="checkbox"
          aria-checked={t.done}
          aria-label="Done: {t.title}"
          onclick={() => run(api.setTask({ ...t, done: !t.done }))}
        >
          {#if t.done}<Check size={14} strokeWidth={3} />{/if}
        </button>
        <button class="name" disabled={t.done} aria-pressed={isActive(t)} title={isActive(t) ? 'Working on this' : 'Work on this'} onclick={() => api.chooseTask(isActive(t) ? null : t.id)}>
          {t.title}
        </button>
        <span class="count" title="Finished focus sessions">{t.pomodoros || ''}</span>
        <button class="icon-btn small delete" aria-label="Delete {t.title}" title="Delete" onclick={() => run(api.deleteTask(t.id))}><Trash2 size={16} /></button>
      </li>
    {/each}
  </ul>
</Drawer>

<style>
  form {
    display: flex;
    gap: var(--s2);
    margin-bottom: var(--s4);
  }

  .empty {
    line-height: 1.55;
  }

  li {
    display: flex;
    align-items: center;
    gap: var(--s3);
    margin: 0 calc(var(--s3) * -1);
    padding: 0 var(--s2) 0 var(--s3);
    border-radius: 8px;
    transition: background var(--quick) var(--ease);
  }

  li.active {
    background: var(--raised);
  }

  .tick {
    display: grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    border: 1.5px solid var(--mist);
    border-radius: 50%;
  }

  .active .tick {
    border-color: var(--accent);
  }

  .done .tick {
    border-color: transparent;
    background: var(--line);
  }

  .name {
    flex: 1;
    min-width: 0;
    padding: 10px 0;
    overflow-wrap: anywhere;
    text-align: left;
  }

  .done .name {
    text-decoration: line-through;
  }

  .count {
    font: 20px/1 var(--clock);
    color: var(--accent);
  }

  .delete {
    opacity: 0;
  }

  li:hover .delete,
  .delete:focus-visible {
    opacity: 1;
  }
</style>
