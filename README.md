# Tidemark

A pomodoro timer for Windows and macOS with live backgrounds. The tide line crosses the window as you focus, and goes back out on your break.

[Download the latest version](https://github.com/alxwuz/tidemark/releases/latest)

![The timer over the ocean scene, with tasks at the top left and the music bar at the bottom right](docs/timer.jpg)

*Video in the picture: Big Buck Bunny, Blender Foundation, CC BY 3.0*

## What it does

- **Timer:** focus, short break and long break. Lengths, rounds and auto-start are up to you. It counts from the clock, so sleep or a hidden window can't throw it off.
- **Tasks:** on the main screen. Tick them off there, or click one to work on it.
- **Stats:** pomodoros per task, today, the last 7 days and your streak.
- **Backgrounds:** six animated scenes, your own MP4, WebM, GIF or image files, and Wallpaper Engine wallpapers. You can use a different one for breaks, and set the brightness, blur and speed of each.
- **Music:** plays YouTube and YouTube Music links in YouTube's own player, with a small bar you can move, restyle and recolour.
- **Tray or menu bar:** countdown and controls. Windows shows the minutes in the icon and the full time when you point at it.

## Keys

| Key | Action |
|---|---|
| Space | Start or pause |
| S | Skip |
| R | Reset |
| F | Fullscreen |
| Esc | Close a panel, or leave fullscreen |

These work while Tidemark is in front. Shortcuts for other apps are in Settings: Ctrl/⌘ + Alt + Space or S.

## Wallpaper Engine

Open **Backgrounds**, then pick a wallpaper's folder or a zip of it. You can also drop either onto the window. A folder that holds many wallpapers works too, such as Steam's `steamapps/workshop/content/431960`.

Wallpapers that have settings show an **Options** button once you pick them. That is where you choose a fixed time of day, for example.

| Type | Works |
|---|---|
| Video | Yes, for MP4, M4V, MOV and WebM |
| Web | Yes, in a sandbox. You can click and drag the ones that react, and they remember their own settings. Turn that off in **Backgrounds** |
| Scene | Mostly: layers, effects, particles, text, sound, scripts and layers that follow the mouse. Some look a little different, because pictures and sounds built into Wallpaper Engine itself aren't in the files. Moving characters are new and may stay still. No 3D scenes, and sound visualisers stay quiet |
| Application | No, these are Windows programs |

Some petals, leaves, snow and glows are pictures inside Wallpaper Engine itself, so a wallpaper's files only name them, and Tidemark draws its own. If you own it, open **Backgrounds** and press **Choose assets folder**. The folder is `steamapps/common/wallpaper_engine/assets`. The pictures stay on your computer. Wallpapers you add after that use the real ones.

Sound from wallpapers is off until you turn it on in **Backgrounds**. Scenes added with Tidemark 0.1.0 still work, but add them again to get particles, text and sound.

If you can't get to a wallpaper's folder, [Workshop Relay](https://workshop.insane.software/) is an unofficial site that downloads workshop items. Add the zip with **Backgrounds**, **Zip file**. The password is **cs.rin.ru**.

Wallpapers belong to the people who made them. Please don't share copies.

## Music

- Paste a song or playlist link. Mixes and private lists don't work, because YouTube only plays them on its own site.
- Some owners don't allow their videos to play outside YouTube. Tidemark says so and offers to open them there.
- The bar comes in four styles: Pill, Slim, Cover and Clear. Its colour can follow the song, follow the background, or be one you pick. Drag it anywhere.
- YouTube asks for its video to stay visible, so a small one sits in a corner. There is a **Hide video** switch, off by default. If you use it, YouTube may stop playing here.

## Good to know

- The frame limit covers scenes and Wallpaper Engine scenes and web pages. Videos play at their own rate.
- With reduced motion on, scenes and videos hold still.
- Your data stays on your computer, in `~/Library/Application Support/com.tidemark.desktop` or `%APPDATA%\com.tidemark.desktop`.

## Install

The installers aren't signed with a paid certificate, so the first start shows a warning.

- **macOS:** open the app once, then go to System Settings, Privacy & Security, and choose Open Anyway.
- **Windows:** choose More info, then Run anyway.

## Build it yourself

You need [Rust](https://rustup.rs), Node 22, pnpm, and [Tauri's tools for your system](https://v2.tauri.app/start/prerequisites/).

```bash
pnpm install
```

```bash
pnpm tauri dev
```

```bash
pnpm tauri build
```

The installer ends up in `src-tauri/target/release/bundle`. Tests:

```bash
pnpm test && cd src-tauri && cargo test
```

GitHub Actions builds the macOS and Windows installers on every push to `main`. They are under the run's Artifacts.

To make a release, open **Actions**, then **Build**, press **Run workflow** and type the version. It builds both installers and publishes them. If `docs/releases/<version>.md` exists, it becomes the release notes.

## How it's built

- `src-tauri/src/timer.rs`: the timer rules, with no clock or window code, so they are easy to test
- `src-tauri/src/lib.rs`: commands, windows, shortcuts and notifications
- `src-tauri/src/server.rs`: a small server only this computer can reach. YouTube refuses packaged apps because they have no web address (error 153), so its player page comes from here, as do imported files
- `src-tauri/src/wallpaper_engine.rs`, `scene.rs`, `puppet.rs`: Wallpaper Engine import
- `src-tauri/src/scene_player.js`, `scene_shaders.js`, `scene_particles.js`: draw imported scenes, inside a sandbox
- `src/lib/scenes.ts`: the shader scenes
- `src/components`: the interface

Fonts: Federo and Hanken Grotesk, both under the SIL Open Font License. Icons: Lucide.
