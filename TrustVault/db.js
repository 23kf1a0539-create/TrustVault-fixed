const sqlite3 = require("sqlite3").verbose();
const path = require("path");
const fs = require("fs");

const { databaseDir: databaseFolder } = require("./config");
fs.mkdirSync(databaseFolder, { recursive: true });

const dbPath = path.join(databaseFolder, "trustvault.db");

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error("Database connection failed:", err.message);
  }
});

/**
 * Execute a SQL statement (INSERT/UPDATE/DELETE) and return { lastID, changes }.
 */
function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

/**
 * Fetch a single row from SQLite.
 */
function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row);
    });
  });
}

/**
 * Fetch all matching rows from SQLite.
 */
function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

/**
 * Safely add missing columns to an existing table without breaking older DB files.
 */
async function ensureColumns(table, columnDefs) {
  const columns = await dbAll(`PRAGMA table_info(${table})`);
  const existing = new Set(columns.map((c) => c.name));

  for (const [name, definition] of columnDefs) {
    if (!existing.has(name)) {
      await dbRun(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
  }
}

/**
 * Initialize schema, immutable audit triggers, indexes, and backward-compatible migrations.
 */
async function initializeDatabase() {
  await new Promise((resolve, reject) => {
    db.exec(
      `
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        organization TEXT,
        department TEXT,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user'
          CHECK(role IN ('user', 'admin')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        filename TEXT NOT NULL UNIQUE,
        originalname TEXT NOT NULL,
        owner_email TEXT NOT NULL COLLATE NOCASE,
        uploaded_at TEXT NOT NULL,
        user_id INTEGER,
        original_name TEXT,
        stored_name TEXT,
        mime_type TEXT,
        size INTEGER,
        sha256 TEXT,
        category TEXT DEFAULT 'General',
        sensitivity TEXT DEFAULT 'Standard',
        version_label TEXT DEFAULT 'v1.0',
        tags TEXT DEFAULT '',
        description TEXT DEFAULT '',
        FOREIGN KEY(owner_email)
          REFERENCES users(email)
          ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS shares (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_id INTEGER NOT NULL,
        shared_with_email TEXT NOT NULL COLLATE NOCASE,
        shared_by_email TEXT NOT NULL COLLATE NOCASE,
        permission TEXT NOT NULL
          CHECK(permission IN ('view', 'view_download')),
        note TEXT DEFAULT '',
        expires_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(file_id, shared_with_email),
        FOREIGN KEY(file_id)
          REFERENCES files(id)
          ON DELETE CASCADE,
        FOREIGN KEY(shared_with_email)
          REFERENCES users(email)
          ON DELETE RESTRICT,
        FOREIGN KEY(shared_by_email)
          REFERENCES users(email)
          ON DELETE RESTRICT
      );

      -- AUDIT LOG: intentionally no foreign key on file_id so logs persist after file deletion
      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_email TEXT NOT NULL,
        action TEXT NOT NULL,
        file_id INTEGER,
        details TEXT,
        time TEXT NOT NULL,
        previous_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL UNIQUE
      );

      CREATE TRIGGER IF NOT EXISTS prevent_audit_update
      BEFORE UPDATE ON audit_log
      BEGIN
        SELECT RAISE(ABORT, 'Audit records cannot be updated');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
      BEFORE DELETE ON audit_log
      BEGIN
        SELECT RAISE(ABORT, 'Audit records cannot be deleted');
      END;

      CREATE INDEX IF NOT EXISTS idx_files_owner ON files(owner_email);
      CREATE INDEX IF NOT EXISTS idx_files_user ON files(user_id);
      CREATE INDEX IF NOT EXISTS idx_files_uploaded ON files(uploaded_at);
      CREATE INDEX IF NOT EXISTS idx_shares_user ON shares(shared_with_email);
      CREATE INDEX IF NOT EXISTS idx_shares_file ON shares(file_id);
      CREATE INDEX IF NOT EXISTS idx_audit_file ON audit_log(file_id);
      CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_email);
      CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_log(time);
    `,
      (err) => (err ? reject(err) : resolve())
    );
  });

  await ensureColumns("users", [
    ["name", "TEXT"],
    ["organization", "TEXT"],
    ["department", "TEXT"],
  ]);
  await ensureColumns("files", [
    ["user_id", "INTEGER"],
    ["original_name", "TEXT"],
    ["stored_name", "TEXT"],
    ["mime_type", "TEXT"],
    ["size", "INTEGER"],
    ["sha256", "TEXT"],
    ["category", "TEXT DEFAULT 'General'"],
    ["sensitivity", "TEXT DEFAULT 'Standard'"],
    ["version_label", "TEXT DEFAULT 'v1.0'"],
    ["tags", "TEXT DEFAULT ''"],
    ["description", "TEXT DEFAULT ''"],
  ]);
  await ensureColumns("shares", [
    ["note", "TEXT DEFAULT ''"],
    ["expires_at", "TEXT"],
  ]);
  await ensureColumns("audit_log", [["details", "TEXT"]]);

  await dbRun(`
    UPDATE files
    SET original_name = originalname,
        stored_name = filename
    WHERE original_name IS NULL
  `);

  await dbRun(`
    UPDATE files
    SET user_id = (
      SELECT id FROM users WHERE users.email = files.owner_email
    )
    WHERE user_id IS NULL
  `);
}

module.exports = {
  db,
  dbRun,
  dbGet,
  dbAll,
  initializeDatabase,
};
