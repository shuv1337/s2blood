// The few macOS kernel calls this server makes, answered on Linux from /proc in macOS's own layouts, so that `t3.procs`,
// `t3.pressure` and `t3.signals` read both alike. Only what those three read is filled in.
#define _GNU_SOURCE
#include <ctype.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <ifaddrs.h>
#include <malloc.h>
#include <net/if.h>
#include <netdb.h>
#include <signal.h>
#include <spawn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/stat.h>
#include <sys/statfs.h>
#include <sys/syscall.h>
#include <sys/utsname.h>
#include <dirent.h>
#include <unistd.h>

static ssize_t slurp(const char *path, char *to, size_t room) {
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    size_t n = 0;
    if (fd < 0) return -1;
    while (n < room - 1) {
        ssize_t got = read(fd, to + n, room - 1 - n);
        if (got < 0 && errno == EINTR) continue;
        if (got <= 0) break;
        n += (size_t)got;
    }
    close(fd);
    to[n] = 0;
    return (ssize_t)n;
}

static int64_t line_of(const char *text, const char *name) {
    const char *at = *text && !strncmp(text, name, strlen(name)) ? text : NULL;
    char want[64];
    if (!at) { snprintf(want, sizeof want, "\n%s", name); at = strstr(text, want); if (at) at++; }
    return at ? strtoll(at + strlen(name), NULL, 10) : 0;
}

static int64_t booted(void) {
    static int64_t at;
    char *b;
    if (at) return at;
    if (!(b = malloc(1 << 20))) return 0;
    if (slurp("/proc/stat", b, 1 << 20) > 0) at = line_of(b, "btime ");
    free(b);
    return at;
}

struct about { char name[64], state; int ppid, pgid, foreground; uint64_t utime, stime, start, pages, virt; };

static int about(int pid, struct about *a) {
    char path[64], b[2048], *open, *close;
    snprintf(path, sizeof path, "/proc/%d/stat", pid);
    if (slurp(path, b, sizeof b) <= 0 || !(open = strchr(b, '(')) || !(close = strrchr(b, ')'))) return 0;
    memset(a, 0, sizeof *a);
    *close = 0;
    snprintf(a->name, sizeof a->name, "%s", open + 1);
    return sscanf(close + 2, "%c %d %d %*d %*d %d %*u %*u %*u %*u %*u %lu %lu %*d %*d %*d %*d %*d %*d %lu %lu %lu", &a->state,
                  &a->ppid, &a->pgid, &a->foreground, &a->utime, &a->stime, &a->start, &a->virt, &a->pages) == 9;
}

static void put32(uint8_t *b, size_t at, int32_t v) { memcpy(b + at, &v, 4); }
static void put64(uint8_t *b, size_t at, uint64_t v) { memcpy(b + at, &v, 8); }

int proc_listallpids(uint8_t *out, int bytes) {
    DIR *d = opendir("/proc");
    struct dirent *e;
    int n = 0;
    if (!d) return -1;
    while ((e = readdir(d)) && (n + 1) * 4 <= bytes) if (isdigit((unsigned char)e->d_name[0])) put32(out, 4 * (size_t)n++, atoi(e->d_name));
    closedir(d);
    return n;
}

int proc_pidinfo(int pid, int flavor, uint64_t arg, uint8_t *out, int bytes) {
    struct about a;
    uint64_t hz = (uint64_t)sysconf(_SC_CLK_TCK);
    (void)arg;
    if (!about(pid, &a)) return 0;
    if (flavor == 3 && bytes >= 136) {
        memset(out, 0, 136);
        put32(out, 16, a.ppid);
        snprintf((char *)out + 48, 16, "%.15s", a.name);
        snprintf((char *)out + 64, 32, "%.31s", a.name);
        put32(out, 100, a.pgid);
        put32(out, 112, a.foreground < 0 ? 0 : a.foreground);
        put64(out, 120, (uint64_t)booted() + a.start / hz);
        put64(out, 128, a.start % hz * 1000000 / hz);
        return 136;
    }
    if (flavor == 4 && bytes >= 96) {
        memset(out, 0, 96);
        put64(out, 0, a.virt);
        put64(out, 8, a.pages * (uint64_t)sysconf(_SC_PAGESIZE));
        put64(out, 16, a.utime * (1000000000 / hz));
        put64(out, 24, a.stime * (1000000000 / hz));
        return 96;
    }
    return 0;
}

int proc_pidpath(int pid, char *out, uint32_t bytes) {
    char path[64];
    ssize_t n;
    snprintf(path, sizeof path, "/proc/%d/exe", pid);
    if ((n = readlink(path, out, bytes - 1)) <= 0) return 0;
    out[n] = 0;
    // A program replaced while it runs is still found by its name.
    if (n > 10 && !strcmp(out + n - 10, " (deleted)")) out[n -= 10] = 0;
    return (int)n;
}

int proc_pid_rusage(int pid, int flavor, uint8_t *out) {
    char path[64], b[4096];
    struct about a;
    (void)flavor;
    if (!about(pid, &a)) return -1;
    memset(out, 0, 160);
    put64(out, 72, a.pages * (uint64_t)sysconf(_SC_PAGESIZE));
    snprintf(path, sizeof path, "/proc/%d/io", pid);
    if (slurp(path, b, sizeof b) <= 0) return -1;
    put64(out, 144, (uint64_t)line_of(b, "read_bytes:"));
    put64(out, 152, (uint64_t)line_of(b, "write_bytes:"));
    return 0;
}

int mach_timebase_info(uint32_t *out) { out[0] = out[1] = 1; return 0; }
uint32_t mach_host_self(void) { return 0; }

/// The processors this process may run on, whatever `threads.c` tells the runtime.
static int cores(uint64_t mask[128]) {
    long n = syscall(SYS_sched_getaffinity, 0, 1024, mask);
    int sum = 0;
    for (long i = 0; i < n / 8; i++) sum += __builtin_popcountll(mask[i]);
    return sum > 0 ? sum : 1;
}

/// User, system, idle and nice ticks of those processors; waiting for a disk is idle.
int host_statistics(uint32_t host, int flavor, uint32_t *out, uint32_t *count) {
    char b[1024];
    uint64_t v[8], mask[128] = {0};
    unsigned at;
    FILE *in = fopen("/proc/stat", "re");
    (void)host, (void)flavor, (void)count;
    if (!in) return 1;
    cores(mask);
    memset(out, 0, 16);
    while (fgets(b, sizeof b, in)) {
        memset(v, 0, sizeof v);
        if (sscanf(b, "cpu%u %lu %lu %lu %lu %lu %lu %lu %lu", &at, v, v + 1, v + 2, v + 3, v + 4, v + 5, v + 6, v + 7) < 5 || at >= 8192 || !(mask[at / 64] >> at % 64 & 1)) continue;
        out[0] += (uint32_t)v[0], out[1] += (uint32_t)(v[2] + v[5] + v[6] + v[7]), out[2] += (uint32_t)(v[3] + v[4]), out[3] += (uint32_t)v[1];
    }
    fclose(in);
    return 0;
}

/// `MemAvailable` in pages, where macOS has its free ones.
int host_statistics64(uint32_t host, int flavor, uint32_t *out, uint32_t *count) {
    char b[8192];
    (void)host, (void)flavor;
    if (slurp("/proc/meminfo", b, sizeof b) <= 0) return 1;
    memset(out, 0, *count * 4);
    out[0] = (uint32_t)(line_of(b, "MemAvailable:") * 1024 / sysconf(_SC_PAGESIZE));
    return 0;
}

static int give(void *out, size_t *len, const void *v, size_t n) {
    if (*len < n) return errno = ENOMEM, -1;
    memcpy(out, v, n);
    *len = n;
    return 0;
}

/// The argument count, the program, the arguments and the environment of a process, as KERN_PROCARGS2 has them.
static int launch(int pid, uint8_t *out, size_t *len) {
    char path[64];
    size_t room = *len, at = 4;
    ssize_t n;
    int32_t args = 0;
    if (room < 8192 || (n = proc_pidpath(pid, (char *)out + at, 4096)) <= 0) return errno = EPERM, -1;
    at += (size_t)n + 1;
    snprintf(path, sizeof path, "/proc/%d/cmdline", pid);
    if ((n = slurp(path, (char *)out + at, room - at)) < 0) return -1;
    for (ssize_t i = 0; i < n; i++) args += !out[at + (size_t)i];
    at += (size_t)n;
    snprintf(path, sizeof path, "/proc/%d/environ", pid);
    if (at < room - 1 && (n = slurp(path, (char *)out + at, room - at)) > 0) at += (size_t)n;
    memcpy(out, &args, 4);
    *len = at;
    return 0;
}

int sysctl(const int *name, uint32_t n, void *out, size_t *len, uint64_t new, uint64_t new_len) {
    struct utsname u;
    int64_t v = 0;
    char b[8192];
    uint64_t mask[128] = {0};
    (void)new, (void)new_len;
    if (n == 3) return launch(name[2], out, len);
    if (name[0] == 1 && name[1] == 2) return uname(&u) ? -1 : give(out, len, u.release, strlen(u.release) + 1);
    if (name[0] == 1 && name[1] == 21) { int64_t boot[2] = {booted(), 0}; return give(out, len, boot, 16); }
    if (name[0] != 6) return errno = ENOENT, -1;
    if (name[1] == 3) v = cores(mask);
    if (name[1] == 7) v = sysconf(_SC_PAGESIZE);
    if (name[1] == 24 && slurp("/proc/meminfo", b, sizeof b) > 0) v = line_of(b, "MemTotal:") * 1024;
    return give(out, len, &v, 8);
}

int sysctlbyname(const char *name, int32_t *out, size_t *len, uint64_t new, uint64_t new_len) {
    uint64_t mask[128] = {0};
    int32_t v = cores(mask);
    (void)new, (void)new_len;
    return strcmp(name, "hw.ncpu") ? (errno = ENOENT, -1) : give(out, len, &v, 4);
}

/// Free bytes for this user and all bytes of the volume `path` is on.
int t3_space(const char *path, uint64_t *out) {
    struct statfs s;
    if (statfs(path, &s)) return -1;
    out[0] = s.f_bavail * (uint64_t)s.f_bsize, out[1] = s.f_blocks * (uint64_t)s.f_bsize;
    return 0;
}

/// When a file was made, in milliseconds since 1970; -1 where the file system does not keep it.
int64_t t3_born(const char *path) {
    struct statx s;
    if (statx(AT_FDCWD, path, 0, STATX_BTIME, &s) || !(s.stx_mask & STATX_BTIME)) return -1;
    return s.stx_btime.tv_sec * 1000 + s.stx_btime.tv_nsec / 1000000;
}

/// The network's interfaces as macOS's `ifconfig` prints them, as far as `t3.environment.interfaces` reads that.
int64_t t3_network(char *out, uint64_t room) {
    struct ifaddrs *all, *a;
    char path[300], host[NI_MAXHOST], mac[64];
    uint64_t n = 0;
    if (getifaddrs(&all)) return 0;
    for (a = all; a && n + 512 < room; a = a->ifa_next) {
        int family = a->ifa_addr ? a->ifa_addr->sa_family : 0;
        socklen_t size = family == AF_INET ? sizeof(struct sockaddr_in) : sizeof(struct sockaddr_in6);
        if ((family != AF_INET && family != AF_INET6) || getnameinfo(a->ifa_addr, size, host, sizeof host, NULL, 0, NI_NUMERICHOST)) continue;
        n += (uint64_t)snprintf(out + n, room - n, "%s: flags=<%s%s>\n\tinet %s\n", a->ifa_name, a->ifa_flags & IFF_UP ? "UP," : "", a->ifa_flags & IFF_RUNNING ? "RUNNING" : "", host);
        snprintf(path, sizeof path, "/sys/class/net/%s/address", a->ifa_name);
        if (slurp(path, mac, sizeof mac) >= 17 && strncmp(mac, "00:00:00:00:00:00", 17)) n += (uint64_t)snprintf(out + n, room - n, "\tether %.17s\n", mac);
    }
    freeifaddrs(all);
    return (int64_t)n;
}

/// What listens on this computer's own addresses, as `lsof -F pcn` tells it; process 0 for another user's.
int64_t t3_listeners(char *out, uint64_t room) {
    enum { MOST = 1024 };
    static const char *tables[] = {"/proc/net/tcp", "/proc/net/tcp6"};
    struct { unsigned long inode; unsigned port; } l[MOST];
    char path[300], b[512], to[64];
    int many = 0;
    uint64_t n = 0;
    struct dirent *e, *f;
    for (int t = 0; t < 2; t++) {
        FILE *in = fopen(tables[t], "re");
        while (in && many < MOST && fgets(b, sizeof b, in)) {
            char at[40];
            unsigned state;
            if (sscanf(b, " %*d: %39[0-9A-F]:%x %*s %x %*s %*s %*s %*s %*s %lu", at, &l[many].port, &state, &l[many].inode) != 4 || state != 10 || !l[many].port) continue;
            // Every address, 127.0.0.1 or ::1, or one of the first two inside IPv6.
            if (strlen(at) == 32 && !strncmp(at, "0000000000000000FFFF0000", 24)) memmove(at, at + 24, 9);
            if (strspn(at, "0") == strlen(at) || !strcmp(at, "0100007F") || !strcmp(at, "00000000000000000000000001000000")) many++;
        }
        if (in) fclose(in);
    }
    DIR *all = many ? opendir("/proc") : NULL;
    while (all && (e = readdir(all))) {
        if (!isdigit((unsigned char)e->d_name[0])) continue;
        snprintf(path, sizeof path, "/proc/%s/fd", e->d_name);
        DIR *fds = opendir(path);
        int named = 0;
        while (fds && (f = readdir(fds))) {
            ssize_t got = readlinkat(dirfd(fds), f->d_name, to, sizeof to - 1);
            if (got < 9 || strncmp(to, "socket:[", 8)) continue;
            to[got] = 0;
            for (int i = 0; i < many; i++) {
                if (l[i].inode != strtoul(to + 8, NULL, 10) || n + 256 > room) continue;
                snprintf(path, sizeof path, "/proc/%s/comm", e->d_name);
                if (!named++) { slurp(path, b, 64); n += (uint64_t)snprintf(out + n, room - n, "p%s\nc%.40s\n", e->d_name, b); }
                n += (uint64_t)snprintf(out + n, room - n, "n*:%u\n", l[i].port);
                l[i].inode = 0;
            }
        }
        if (fds) closedir(fds);
    }
    if (all) closedir(all);
    for (int i = 0; i < many; i++) if (l[i].inode && n + 64 < room) n += (uint64_t)snprintf(out + n, room - n, "p0\nn*:%u\n", l[i].port);
    return (int64_t)n;
}

/// The names a file has.
uint64_t t3_links(const char *path) {
    struct stat s;
    return stat(path, &s) ? 0 : (uint64_t)s.st_nlink;
}

/// Has a program about to be started close every descriptor from `from` on; before glibc 2.34 they are only closed one by one, by
/// the flag each was opened with.
int t3_close_from(posix_spawn_file_actions_t *actions, int from) {
    int (*add)(posix_spawn_file_actions_t *, int) = (int (*)(posix_spawn_file_actions_t *, int))dlsym(RTLD_DEFAULT, "posix_spawn_file_actions_addclosefrom_np");
    return add ? add(actions, from) : 0;
}

// Use glibc's child-only working-directory action without changing the server's cwd.
int t3_child_dir(posix_spawn_file_actions_t *actions, const char *path) {
    return posix_spawn_file_actions_addchdir_np(actions, path);
}

// Signals, and the end of a process, as `kevent` tells them: a handler puts the signal's number into a pipe, a `pidfd` tells of
// the process, and `epoll` waits for both. 0 in the pipe is a process that was gone already.
static int heard[2] = {-1, -1};

static void hear(int s) {
    int was = errno;
    unsigned char b = (unsigned char)s;
    if (write(heard[1], &b, 1) < 0) {}
    errno = was;
}

int t3_queue(void) {
    struct epoll_event e = {.events = EPOLLIN, .data.fd = -1};
    int q = epoll_create1(EPOLL_CLOEXEC);
    if (q < 0 || (heard[0] < 0 && pipe2(heard, O_CLOEXEC | O_NONBLOCK))) return -1;
    return epoll_ctl(q, EPOLL_CTL_ADD, heard[0], &e) ? -1 : q;
}

int kevent(int q, const uint8_t *change, int n, uint8_t *out, int m, const void *wait) {
    struct epoll_event e = {.events = EPOLLIN | EPOLLONESHOT};
    unsigned char s;
    uint64_t id;
    (void)wait;
    if (n) {
        memcpy(&id, change, 8);
        if (change[8] == 0xfa) {
            struct sigaction a = {.sa_handler = hear, .sa_flags = SA_RESTART};
            return sigaction((int)id, &a, NULL);
        }
        e.data.fd = (int)syscall(SYS_pidfd_open, (int)id, 0);
        if (e.data.fd >= 0) return epoll_ctl(q, EPOLL_CTL_ADD, e.data.fd, &e);
        if (errno == ESRCH) hear(0);
        return 0;
    }
    if (m < 1 || epoll_wait(q, &e, 1, 0) != 1) return 0;
    memset(out, 0, 32);
    if (e.data.fd >= 0) { close(e.data.fd); s = 0; } else if (read(heard[0], &s, 1) != 1) return 0;
    out[0] = s;
    out[8] = s ? 0xfa : 0xfb;
    out[9] = 0xff;
    return 1;
}

// Writing to a program that has died fails instead of ending this one. A handler, unlike ignoring it, is not handed on to children.
static void nothing(int s) { (void)s; }
__attribute__((constructor)) static void begin(void) {
    struct sigaction a = {.sa_handler = nothing, .sa_flags = SA_RESTART}, was;
    if (!sigaction(SIGPIPE, NULL, &was) && was.sa_handler == SIG_DFL) sigaction(SIGPIPE, &a, NULL);
#ifdef M_ARENA_MAX
    // glibc gives threads up to eight heaps per core, and each keeps what it once held: 337 MB instead of 178 after harness/bench.mjs.
    // Fewer than four cost calls per second there ("memory after MB", "32 sockets calls/s").
    mallopt(M_ARENA_MAX, 4);
#endif
}
