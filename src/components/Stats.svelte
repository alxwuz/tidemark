<script lang="ts">
  import { api, type Stats } from '../lib/api';
  import { minutes } from '../lib/format';
  import { store } from '../lib/store.svelte';
  import Drawer from './Drawer.svelte';

  let stats = $state<Stats | null>(null);
  let over = $state<number | null>(null);

  // Reloads when a session ends, and when the panel is open past midnight.
  let today = $state(new Date().toDateString());
  $effect(() => {
    const id = setInterval(() => (today = new Date().toDateString()), 30_000);
    return () => clearInterval(id);
  });
  $effect(() => {
    void store.ended;
    void today;
    api.stats().then(
      (s) => (stats = s),
      (e) => store.say(`${e}`),
    );
  });

  const now = $derived(stats?.days.at(-1));
  const week = $derived(stats?.days.reduce((n, d) => n + d.minutes, 0) ?? 0);
  const most = $derived(Math.max(60, ...(stats?.days.map((d) => d.minutes) ?? [])));
  // Noon keeps the date right in every time zone.
  const date = (d: string) => new Date(`${d}T12:00:00`);
  const sessions = (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`;
  const picked = $derived(stats?.days[over ?? 6]);
</script>

<Drawer title="Stats">
  {#if stats && now}
    <section class="today">
      <p class="big">{now.pomodoros}</p>
      <p>
        {now.pomodoros === 1 ? 'focus session' : 'focus sessions'} finished today
        <span class="quiet">{minutes(now.minutes)} of focus</span>
      </p>
    </section>

    <section>
      <h3>Last 7 days</h3>
      <div class="chart" role="group" aria-label="Focus time, last 7 days">
        {#each stats.days as d, i (d.date)}
          <button
            class={['day', { on: (over ?? 6) === i }]}
            aria-label="{date(d.date).toLocaleDateString([], { weekday: 'long' })}: {minutes(d.minutes)}, {sessions(d.pomodoros)}"
            onmouseenter={() => (over = i)}
            onmouseleave={() => (over = null)}
            onfocus={() => (over = i)}
            onblur={() => (over = null)}
          >
            <span class="plot"><span class="bar" style:height="{(d.minutes / most) * 100}%"></span></span>
            <span class="name">{date(d.date).toLocaleDateString([], { weekday: 'short' })}</span>
          </button>
        {/each}
      </div>
      {#if picked}
        <p class="detail">
          {over === null || over === 6 ? 'Today' : date(picked.date).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}:
          {minutes(picked.minutes)}, {sessions(picked.pomodoros)}
        </p>
      {/if}
      <p class="quiet">{minutes(week)} in total</p>
    </section>

    <section>
      <h3>Streak</h3>
      <p>
        {#if stats.streak === 0}
          Finish a focus session to start one.
        {:else}
          {stats.streak} {stats.streak === 1 ? 'day' : 'days'} in a row.
          {#if now.pomodoros === 0}<span class="quiet">Finish a session today to keep it.</span>{/if}
        {/if}
      </p>
    </section>
  {/if}
</Drawer>

<style>
  section + section {
    margin-top: var(--s6);
  }

  h3 {
    margin-bottom: var(--s3);
    font-size: 16px;
    font-weight: 650;
  }

  .today {
    display: flex;
    align-items: center;
    gap: var(--s4);
  }

  .big {
    font: 84px/0.9 var(--clock);
  }

  .quiet {
    display: block;
  }

  .chart {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
  }

  .day {
    cursor: default;
  }

  .plot {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    height: 140px;
    border-bottom: 1px solid var(--line);
  }

  .bar {
    width: 22px;
    border-radius: 4px 4px 0 0;
    background: var(--shoal);
    opacity: 0.6;
    transition: opacity var(--quick) var(--ease), height var(--smooth) var(--ease);
  }

  .on .bar {
    opacity: 1;
  }

  .name {
    display: block;
    padding-top: 6px;
    color: var(--mist);
    font-size: 13px;
  }

  .on .name {
    color: var(--foam);
  }

  .detail {
    margin-top: var(--s3);
  }
</style>
