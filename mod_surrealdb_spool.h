/* Private to the event sender. One database per node and destination. */
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

static int mod_surrealdb_spool_open(mod_surrealdb_state_t *st)
{
	const char *path = st->cfg.spool_path;
	struct stat file;
	if (*path != '/' || zstr(st->cfg.url) || zstr(st->cfg.ns) || zstr(st->cfg.db) ||
		(zstr(st->cfg.token) && (zstr(st->cfg.user) || zstr(st->cfg.pass)))) return 0;
	int fd = open(path, O_CREAT | O_RDWR | O_NOFOLLOW, 0600);
	if (fd < 0) return 0;
	int safe = !fstat(fd, &file) && S_ISREG(file.st_mode) && !(file.st_mode & 077) && file.st_uid == geteuid();
	close(fd);
	if (!safe) return 0;
	if (sqlite3_open(path, &st->spool) != SQLITE_OK ||
		sqlite3_exec(st->spool, "PRAGMA page_size=4096;PRAGMA max_page_count=65536;"
			"PRAGMA synchronous=FULL;CREATE TABLE IF NOT EXISTS pending("
			"key TEXT UNIQUE, topic TEXT, body TEXT, retry INTEGER DEFAULT 0);"
			"CREATE TABLE IF NOT EXISTS destination(singleton INTEGER PRIMARY KEY, url TEXT, ns TEXT, db TEXT);",
			NULL, NULL, NULL) != SQLITE_OK) {
		sqlite3_close(st->spool);
		st->spool = NULL;
		return 0;
	}
	sqlite3_stmt *stmt = NULL;
	const char *bind = "INSERT INTO destination VALUES(1,?,?,?) ON CONFLICT(singleton) DO UPDATE SET "
		"url=excluded.url WHERE url=excluded.url AND ns=excluded.ns AND db=excluded.db";
	int ok = sqlite3_prepare_v2(st->spool, bind, -1, &stmt, NULL) == SQLITE_OK &&
		sqlite3_bind_text(stmt, 1, st->cfg.url, -1, SQLITE_STATIC) == SQLITE_OK &&
		sqlite3_bind_text(stmt, 2, st->cfg.ns, -1, SQLITE_STATIC) == SQLITE_OK &&
		sqlite3_bind_text(stmt, 3, st->cfg.db, -1, SQLITE_STATIC) == SQLITE_OK &&
		sqlite3_step(stmt) == SQLITE_DONE && sqlite3_changes(st->spool) == 1;
	sqlite3_finalize(stmt);
	if (!ok) {
		sqlite3_close(st->spool);
		st->spool = NULL;
		return 0;
	}
	return 1;
}

static void mod_surrealdb_store(sqlite3 *db, mod_surrealdb_evtmsg_t *msg)
{
	sqlite3_stmt *stmt = NULL;
	if (!msg->table || sqlite3_prepare_v2(db,
		"INSERT INTO pending(key,topic,body) VALUES(lower(hex(randomblob(16))),?,?)", -1, &stmt, NULL) != SQLITE_OK ||
		sqlite3_bind_text(stmt, 1, msg->table, -1, SQLITE_STATIC) != SQLITE_OK ||
		sqlite3_bind_text(stmt, 2, msg->json, -1, SQLITE_STATIC) != SQLITE_OK || sqlite3_step(stmt) != SQLITE_DONE) {
		switch_log_printf(SWITCH_CHANNEL_LOG, SWITCH_LOG_ERROR, "Event dropped: spool write failed: %s\n", sqlite3_errmsg(db));
	}
	sqlite3_finalize(stmt);
}

/* Never hold a SQLite transaction across a network call. */
static int mod_surrealdb_deliver(sqlite3 *db, SurHandle *handle)
{
	sqlite3_stmt *stmt = NULL;
	if (sqlite3_prepare_v2(db, "SELECT rowid,topic,body,key FROM pending "
		"WHERE retry<=strftime('%s','now') ORDER BY rowid LIMIT 1", -1, &stmt, NULL) != SQLITE_OK) return -1;
	int step = sqlite3_step(stmt);
	if (step != SQLITE_ROW) {
		sqlite3_finalize(stmt);
		return step == SQLITE_DONE ? 0 : -1;
	}
	sqlite3_int64 row = sqlite3_column_int64(stmt, 0);
	int rc = surreal_publish_buffered(handle, (const char *)sqlite3_column_text(stmt, 1),
		(const char *)sqlite3_column_text(stmt, 2), (const char *)sqlite3_column_text(stmt, 3));
	sqlite3_finalize(stmt);
	const char *sql = rc ? "UPDATE pending SET retry=strftime('%s','now')+10 WHERE rowid=?" : "DELETE FROM pending WHERE rowid=?";
	if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) != SQLITE_OK) return -1;
	sqlite3_bind_int64(stmt, 1, row);
	step = sqlite3_step(stmt);
	sqlite3_finalize(stmt);
	return rc || step != SQLITE_DONE ? -1 : 1;
}

static void *mod_surrealdb_spool_run(mod_surrealdb_state_t *st)
{
	SurHandle *sender = st->handle;
	switch_time_t retry = 0;
	while (st->events_running) {
		void *item = NULL;
		for (int i = 0; i < 32 && switch_queue_trypop(st->send_queue, &item) == SWITCH_STATUS_SUCCESS; i++) {
			mod_surrealdb_evtmsg_t *msg = item;
			mod_surrealdb_store(st->spool, msg);
			mod_surrealdb_evtmsg_destroy(&msg);
		}
		if (switch_time_now() >= retry) {
			if (!sender) {
				mod_surrealdb_cfg_t *cfg = &st->cfg;
				sender = !zstr(cfg->token) ? surreal_connect_with_token(cfg->url, cfg->ns, cfg->db, cfg->token)
					: surreal_connect(cfg->url, cfg->ns, cfg->db, cfg->user, cfg->pass);
			}
			int rc = sender ? mod_surrealdb_deliver(st->spool, sender) : -1;
			if (rc > 0) continue;
			if (rc < 0) {
				switch_log_printf(SWITCH_CHANNEL_LOG, SWITCH_LOG_WARNING, "Spool delivery deferred; retrying\n");
				retry = switch_time_now() + 2000000;
			}
		}
		if (!switch_queue_size(st->send_queue)) switch_yield(50000);
	}
	if (sender && sender != st->handle) surreal_close(sender);
	return NULL;
}
