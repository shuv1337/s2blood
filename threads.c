// Blood's runtime starts at most 16 threads for each processor `sysconf` names, 256 at least, and no more than a quarter of
// the processes the user may have. A job that waits keeps its thread, and with none left the whole server stands still.
// So on a Mac this program's own two calls answer for 64 processors and any number of processes, which makes 1022 threads
// (macOS stops one at `kern.num_taskthreads`, 6144 where this was written). BLOOD_THREADS keeps those that work at once at one for each real processor.
// Linux has no such call for the number: there the runtime counts the processors the kernel lets it use.
// Without this file the server still runs: `t3.jobs.share` divides whatever the runtime offers.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <unistd.h>

static long (*real_sysconf)(int);
static int (*real_getrlimit)(int, struct rlimit *);
// Parsed once at process startup from T3B_FIXTURE_READONLY: exact `1`, surrounding whitespace ignored.
static int fixture_readonly = 0;

__attribute__((constructor)) static void begin(void) {
    char n[24];
    real_sysconf = (long (*)(int))dlsym(RTLD_NEXT, "sysconf");
    real_getrlimit = (int (*)(int, struct rlimit *))dlsym(RTLD_NEXT, "getrlimit");
    snprintf(n, sizeof n, "%ld", real_sysconf(_SC_NPROCESSORS_ONLN));
    setenv("BLOOD_THREADS", n, 1);
    const char *fixture = getenv("T3B_FIXTURE_READONLY");
    if (fixture) {
        while (*fixture == ' ' || *fixture == '\t' || *fixture == '\n' || *fixture == '\r') fixture++;
        size_t len = strlen(fixture);
        while (len > 0 && (fixture[len - 1] == ' ' || fixture[len - 1] == '\t' || fixture[len - 1] == '\n' || fixture[len - 1] == '\r')) len--;
        fixture_readonly = len == 1 && fixture[0] == '1';
    }
}

int t3_fixture_readonly(void) { return fixture_readonly; }

long sysconf(int name) { return name == _SC_NPROCESSORS_ONLN ? 64 : real_sysconf(name); }

#ifndef __linux__
typedef int __rlimit_resource_t;
#endif
int getrlimit(__rlimit_resource_t which, struct rlimit *to) {
    int r = real_getrlimit(which, to);
    if (r == 0 && which == RLIMIT_NPROC) to->rlim_cur = RLIM_INFINITY;
    return r;
}

#ifdef __linux__
int sched_getaffinity(pid_t pid, size_t bytes, cpu_set_t *to) {
    int r = ((int (*)(pid_t, size_t, cpu_set_t *))dlsym(RTLD_NEXT, "sched_getaffinity"))(pid, bytes, to);
    if (r == 0) for (int i = 0; i < 64; i++) CPU_SET_S(i, bytes, to);
    return r;
}
#endif

// An idle slot owns its read connection and at most one reset statement. The
// caller opens, uses and closes both. There is one bounded stack per writer.
#include <pthread.h>
#include <stdint.h>

struct t3_idle {
    uint64_t connection;
    uint64_t statement;
};

struct t3_views {
    pthread_mutex_t mutex;
    unsigned used;
    struct t3_idle slots[16];
};

struct t3_views *t3_views_new(void) {
    struct t3_views *p = calloc(1, sizeof(*p));
    if (p && pthread_mutex_init(&p->mutex, NULL)) {
        free(p);
        return NULL;
    }
    return p;
}

uint64_t t3_views_take(struct t3_views *p, uint64_t *statement) {
    if (!p) return 0;
    struct t3_idle slot = {0};
    pthread_mutex_lock(&p->mutex);
    if (p->used) slot = p->slots[--p->used];
    pthread_mutex_unlock(&p->mutex);
    *statement = slot.statement;
    return slot.connection;
}

int t3_views_give(struct t3_views *p, uint64_t connection, uint64_t statement) {
    if (!p) return 0;
    pthread_mutex_lock(&p->mutex);
    int room = p->used < sizeof(p->slots) / sizeof(p->slots[0]);
    if (room) p->slots[p->used++] = (struct t3_idle){connection, statement};
    pthread_mutex_unlock(&p->mutex);
    return room;
}

// The owning writer drains the stack after all worker tasks have joined.
void t3_views_free(struct t3_views *p) {
    if (!p) return;
    pthread_mutex_destroy(&p->mutex);
    free(p);
}
