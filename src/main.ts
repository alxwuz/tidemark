import '@fontsource/federo/latin-400.css';
import '@fontsource-variable/hanken-grotesk/index.css';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { start } from './lib/store.svelte';

await start();
mount(App, { target: document.getElementById('app')! });
