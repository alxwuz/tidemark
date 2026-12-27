import '@fontsource/federo/latin-400.css';
import '@fontsource-variable/hanken-grotesk/index.css';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { api } from './lib/api';
import { music } from './lib/music.svelte';
import { start } from './lib/store.svelte';

await start();
void music.update(api.music());
mount(App, { target: document.getElementById('app')! });
