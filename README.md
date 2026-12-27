# Tidemark

A pomodoro timer for Windows and macOS with live backgrounds. The tide line crosses the window as you focus, and goes back out on your break.

![The timer over the drifting fog scene](docs/timer.jpg)

## What it does

- **Timer:** focus, short break and long break. Lengths, rounds and auto-start are up to you. It counts from the clock, so sleep or a hidden window can't throw it off.
- **Tasks and stats:** pomodoros per task, today, the last 7 days and your streak.
- **Backgrounds:** six animated scenes, your own MP4, WebM, GIF or image files, and Wallpaper Engine wallpapers. You can use a different one for breaks.
- **Music:** plays YouTube and YouTube Music links in YouTube's own player.
- **Tray or menu bar:** countdown and controls. Windows shows the minutes in the icon and the full time when you point at it.

## Keys

| Key | Action |
|---|---|
| Space | Start or pause |
| S | Skip |
| R | Reset |
| F | Fullscreen |
| M | Mini window |
| Esc | Close a panel, or leave fullscreen and mini |

These work while Tidemark is in front. Shortcuts for other apps are in Settings: Ctrl/⌘ + Alt + Space, S or M.

## Wallpaper Engine

Open **Backgrounds**, then pick a wallpaper's folder or a zip of it. You can also drop either onto the window. A folder that holds many wallpapers works too, such as Steam's `steamapps/workshop/content/431960`.

| Type | Works |
|---|---|
| Video | Yes, for MP4, M4V, MOV and WebM |
| Web | Yes, in a sandbox, without sound or mouse input |
| Scene | Partly: picture and video layers, blending, time-of-day scripts, and the ripple, wave, sway, scroll, pulse, blend, opacity, tint and perspective effects. No particles, text, sound, 3D models or other effects |
| Application | No, these are Windows programs |

Wallpapers belong to the people who made them. Please don't share copies.

## Music

- Paste a song or playlist link. Mixes and private lists don't work, because YouTube only plays them on its own site.
- Some owners don't allow their videos to play outside YouTube. Tidemark says so and offers to open them there.
- YouTube asks for its player to stay visible, so collapsing makes it small but doesn't hide it, and the mini window pauses the music.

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

GitHub Actions builds the macOS and Windows installers on every push to `main`. They are under the run's Artifacts. Pushing a tag such as `v0.1.0` also makes a draft release.

## How it's built

- `src-tauri/src/timer.rs`: the timer rules, with no clock or window code, so they are easy to test
- `src-tauri/src/lib.rs`: commands, windows, shortcuts and notifications
- `src-tauri/src/server.rs`: a small server only this computer can reach. YouTube refuses packaged apps because they have no web address (error 153), so its player page comes from here, as do imported files
- `src-tauri/src/wallpaper_engine.rs`, `scene.rs`, `scene_player.js`: Wallpaper Engine import
- `src/lib/scenes.ts`: the shader scenes
- `src/components`: the interface

Fonts: Federo and Hanken Grotesk, both under the SIL Open Font License. Icons: Lucide.
