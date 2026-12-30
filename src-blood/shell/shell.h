// The window, menus, dialogs and other things only the operating system can do.
// Blood decides everything; this only carries it out.
//
// One thread owns the window and stays in tide_run. Blood runs on another. It
// waits in tide_next for what happened, and calls tide_send to change things.
// Each message is one letter and some bytes. Lists are split by zero bytes.
//
// To Blood:                         From Blood:
//   c  the page's request (JSON)      j  script to run in the page
//   d  dropped paths                  s  show the window
//   p  picked paths, none if stopped  f  full screen: 1 or 0
//   k  toggle, skip, reset            t  tray: line, clock, button
//   v  window seen: 1 or 0            i  tray picture, 32x32 RGBA
//   f  full screen: 1 or 0            n  notification: title, text
//   e  shortcuts that did not work    o  open dialog: kind, title, folder, endings
//   r  a job is done (JSON)            k  shortcuts: toggle, skip
//   q  the app should end             u  open a web address
//                                     a  a timer is running: 1 or 0
//                                     h  hide instead of close: 1 or 0
//                                     w  sound to play (WAV)
//                                     m  drag the window: 0, zoom it: 1
//                                     q  end now
#pragma once
#include <stddef.h>
#include <stdint.h>

int32_t tide_open(const uint8_t *ui, size_t ui_len, const uint8_t *data, size_t data_len, const uint8_t *script,
                  size_t script_len);
void tide_run(void);
int64_t tide_next(uint32_t wait_ms);
void tide_take(uint8_t *out, size_t len);
// Adds a message to Blood's own queue, for work that finished on another thread.
void tide_post(uint32_t what, const uint8_t *bytes, size_t len);
void tide_send(uint32_t what, const uint8_t *bytes, size_t len);

// Shared by the systems.
void tide_tell(char what, const void *bytes, size_t len);
char *tide_copy(const void *bytes, size_t len);
const char *tide_mime(const char *path);
// The page files, "ui" plus the path in the address. False for paths that try to leave the folder.
int tide_ui_path(char *out, size_t room, const char *path);
extern char tide_ui[4096];
extern const char *const TIDE_CSP;
