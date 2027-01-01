// SQLite calls PROFILE once per execution, including reset/finalize after an
// early row, cached statements and sqlite3_exec scripts. No per-step hooks.
#include <ctype.h>
#include <pthread.h>
#include <sqlite3.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static int enabled;
__attribute__((constructor)) static void configure(void) {
    const char *value = getenv("T3B_SQLITE_DIAG");
    enabled = value && !strcmp(value, "1");
}

// Hash only the unexpanded template. Fold case and whitespace, skip comments,
// and replace quoted strings and numeric literals before hashing. Never copy
// SQL, inspect bindings or read a result column.
static uint64_t template_id(const unsigned char *s) {
    uint64_t hash = UINT64_C(14695981039346656037);
    while (s && *s) {
        unsigned char c = *s++;
        if (isspace(c) || c == ';') continue;
        if (c == '-' && *s == '-') {
            while (*s && *s != '\n') s++;
            continue;
        }
        if (c == '/' && *s == '*') {
            s++;
            while (*s && !(s[0] == '*' && s[1] == '/')) s++;
            if (*s) s += 2;
            continue;
        }
        if (c == '\'' || c == '"') {
            while (*s) {
                if (*s++ != c) continue;
                if (*s != c) break;
                s++;
            }
            c = '?';
        } else if (c == '?' || isdigit(c) || (c == '.' && isdigit(*s))) {
            while (isalnum(*s) || *s == '.' || *s == '_') s++;
            c = '?';
        } else if (isalpha(c) || c == '_') {
            // Keep token boundaries and digits in names such as projection_v2.
            hash = (hash ^ tolower(c)) * UINT64_C(1099511628211);
            while (isalnum(*s) || *s == '_')
                hash = (hash ^ tolower(*s++)) * UINT64_C(1099511628211);
            c = ' ';
        }
        hash = (hash ^ tolower(c)) * UINT64_C(1099511628211);
    }
    return hash;
}

typedef sqlite3_uint64 Count;
struct statement {
    Count id, executions, fullscan, vm, sorts, elapsed_ns;
};

// Bound storage even when callers generate many distinct templates.
enum { SLOTS = 1024, TOP = 12 };
struct window {
    Count borrows, overflows, hits, misses;
    struct statement statements[SLOTS];
    Count untracked;
};
static struct window current;
static Count cache_bytes;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;

void t3_sqlite_diag_borrow(int overflow) {
    if (!enabled) return;
    pthread_mutex_lock(&lock);
    current.borrows++;
    current.overflows += overflow;
    pthread_mutex_unlock(&lock);
}

static int cache(sqlite3 *db, int op) {
    int value = 0, high;
    sqlite3_db_status(db, op, &value, &high, op != SQLITE_DBSTATUS_CACHE_USED);
    return value;
}

static int trace(unsigned event, void *context, void *object, void *elapsed) {
    int *last_bytes = context;
    if (event == SQLITE_TRACE_CLOSE) {
        pthread_mutex_lock(&lock);
        cache_bytes -= *last_bytes;
        pthread_mutex_unlock(&lock);
        free(last_bytes);
        return 0;
    }
    sqlite3_stmt *st = object;
    sqlite3 *db = sqlite3_db_handle(st);
    Count id = template_id((const unsigned char *)sqlite3_sql(st));
    int fullscan = sqlite3_stmt_status(st, SQLITE_STMTSTATUS_FULLSCAN_STEP, 1);
    int vm = sqlite3_stmt_status(st, SQLITE_STMTSTATUS_VM_STEP, 1);
    int sorts = sqlite3_stmt_status(st, SQLITE_STMTSTATUS_SORT, 1);
    int hits = cache(db, SQLITE_DBSTATUS_CACHE_HIT);
    int misses = cache(db, SQLITE_DBSTATUS_CACHE_MISS);
    int used = cache(db, SQLITE_DBSTATUS_CACHE_USED);

    // Never call SQLite with the aggregate mutex held. Hits/misses are deltas;
    // cache usage is the sum of the latest sample on each open connection.
    pthread_mutex_lock(&lock);
    current.hits += hits;
    current.misses += misses;
    cache_bytes = cache_bytes - *last_bytes + used;
    *last_bytes = used;
    for (unsigned i = 0; i < SLOTS; i++) {
        struct statement *row = &current.statements[(id + i) % SLOTS];
        if (row->executions && row->id != id) continue;
        row->id = id;
        row->executions++;
        row->fullscan += fullscan;
        row->vm += vm;
        row->sorts += sorts;
        row->elapsed_ns += *(sqlite3_int64 *)elapsed;
        pthread_mutex_unlock(&lock);
        return 0;
    }
    current.untracked++;
    pthread_mutex_unlock(&lock);
    return 0;
}

void t3_sqlite_diag_open(sqlite3 *db) {
    if (!enabled) return;
    int *bytes = calloc(1, sizeof(*bytes));
    if (bytes && sqlite3_trace_v2(db, SQLITE_TRACE_PROFILE | SQLITE_TRACE_CLOSE, trace, bytes) != SQLITE_OK)
        free(bytes);
}

static int by_work(const void *a, const void *b) {
    const struct statement *x = a, *y = b;
    return (x->vm < y->vm) - (x->vm > y->vm);
}

// The server tick takes a bounded summary every 30 seconds. Passing zero
// drains the whole interval immediately. The caller owns the SQLite string.
size_t t3_sqlite_diag_snapshot(sqlite3_int64 now_ms, char **json) {
    if (!enabled) return 0;
    static sqlite3_int64 next;
    pthread_mutex_lock(&lock);
    if (now_ms && now_ms < next) {
        pthread_mutex_unlock(&lock);
        return 0;
    }
    struct window *w = malloc(sizeof(*w));
    if (!w) {
        pthread_mutex_unlock(&lock);
        return 0;
    }
    if (now_ms) next = now_ms + 30000;
    *w = current;
    memset(&current, 0, sizeof(current));
    Count used = cache_bytes;
    pthread_mutex_unlock(&lock);

    unsigned n = 0;
    for (unsigned i = 0; i < SLOTS; i++)
        if (w->statements[i].executions) w->statements[n++] = w->statements[i];
    qsort(w->statements, n, sizeof(struct statement), by_work);
    unsigned show = now_ms && n > TOP ? TOP : n;
    sqlite3_str *out = sqlite3_str_new(NULL);
    sqlite3_str_appendf(out, "{\"borrows\":%llu,\"overflows\":%llu,\"cache_hit\":%llu,"
        "\"cache_miss\":%llu,\"cache_used\":%llu,\"untracked\":%llu,\"omitted\":%u,\"statements\":[",
        w->borrows, w->overflows, w->hits, w->misses, used, w->untracked, n - show);
    for (unsigned i = 0; i < show; i++) {
        struct statement *r = &w->statements[i];
        sqlite3_str_appendf(out, "%s{\"id\":\"%016llx\",\"executions\":%llu,\"fullscan_step\":%llu,"
            "\"vm_step\":%llu,\"sort\":%llu,\"total_ms\":%llu}", i ? "," : "", r->id,
            r->executions, r->fullscan, r->vm, r->sorts, r->elapsed_ns / 1000000);
    }
    sqlite3_str_appendall(out, "]}");
    free(w);
    *json = sqlite3_str_finish(out);
    return *json ? strlen(*json) : 0;
}
