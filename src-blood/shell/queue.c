#include "shell.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <windows.h>
static SRWLOCK lock = SRWLOCK_INIT;
static CONDITION_VARIABLE ready = CONDITION_VARIABLE_INIT;
#define LOCK() AcquireSRWLockExclusive(&lock)
#define UNLOCK() ReleaseSRWLockExclusive(&lock)
#define WAKE() WakeConditionVariable(&ready)
#else
#include <pthread.h>
#include <time.h>
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t ready = PTHREAD_COND_INITIALIZER;
#define LOCK() pthread_mutex_lock(&lock)
#define UNLOCK() pthread_mutex_unlock(&lock)
#define WAKE() pthread_cond_signal(&ready)
#endif

struct Item {
    struct Item *next;
    size_t len;
    uint8_t bytes[];
};
static struct Item *first, *last;
char tide_ui[4096];

const char *const TIDE_CSP =
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; "
    "img-src 'self' data: http://localhost:* https://i.ytimg.com; media-src http://localhost:*; "
    "frame-src http://localhost:*; connect-src 'self'";

void tide_tell(char what, const void *bytes, size_t len) {
    struct Item *item = malloc(sizeof *item + len + 1);
    if (!item) return;
    item->next = NULL;
    item->len = len + 1;
    item->bytes[0] = (uint8_t)what;
    if (len) memcpy(item->bytes + 1, bytes, len);
    LOCK();
    if (last) last->next = item; else first = item;
    last = item;
    WAKE();
    UNLOCK();
}

void tide_post(uint32_t what, const uint8_t *bytes, size_t len) { tide_tell((char)what, bytes, len); }

int64_t tide_next(uint32_t wait_ms) {
    LOCK();
    if (!first) {
#ifdef _WIN32
        SleepConditionVariableSRW(&ready, &lock, wait_ms, 0);
#else
        struct timespec t;
        clock_gettime(CLOCK_REALTIME, &t);
        t.tv_nsec += (long)(wait_ms % 1000) * 1000000;
        t.tv_sec += wait_ms / 1000 + t.tv_nsec / 1000000000;
        t.tv_nsec %= 1000000000;
        pthread_cond_timedwait(&ready, &lock, &t);
#endif
    }
    int64_t len = first ? (int64_t)first->len : 0;
    UNLOCK();
    return len;
}

void tide_take(uint8_t *out, size_t len) {
    LOCK();
    struct Item *item = first;
    if (item) {
        first = item->next;
        if (!first) last = NULL;
    }
    UNLOCK();
    if (!item) return;
    memcpy(out, item->bytes, len < item->len ? len : item->len);
    free(item);
}

char *tide_copy(const void *bytes, size_t len) {
    char *s = malloc(len + 1);
    if (!s) abort();
    if (len) memcpy(s, bytes, len);
    s[len] = 0;
    return s;
}

int tide_ui_path(char *out, size_t room, const char *path) {
    if (!path || !*path || !strcmp(path, "/")) path = "/index.html";
    if (path[0] != '/' || strstr(path, "..") || strchr(path, '\\') || strchr(path, ':')) return 0;
    int n = snprintf(out, room, "%s%s", tide_ui, path);
    return n > 0 && (size_t)n < room;
}

const char *tide_mime(const char *path) {
    static const char *const kinds[][2] = {
        {".html", "text/html"},      {".js", "text/javascript"},  {".css", "text/css"},   {".svg", "image/svg+xml"},
        {".png", "image/png"},       {".jpg", "image/jpeg"},      {".webp", "image/webp"}, {".woff2", "font/woff2"},
        {".woff", "font/woff"},      {".json", "application/json"},
    };
    const char *dot = strrchr(path, '.');
    for (size_t i = 0; dot && i < sizeof kinds / sizeof *kinds; i++)
        if (!strcmp(dot, kinds[i][0])) return kinds[i][1];
    return "application/octet-stream";
}
