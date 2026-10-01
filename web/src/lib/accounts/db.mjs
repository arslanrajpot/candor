// The accounts store: users, their encrypted API keys, one-time email tokens
// and AI usage. node:sqlite (Node >= 22.13, already required by tracker.mjs),
// no new dependency.
//
// It lives at <owner data root>/data/candor-accounts.db, so the existing
// candor-data sync (scripts/render-start.sh) persists it like every other
// data file. journal_mode=DELETE, not WAL: the sync copies files while the
// server runs, and a WAL database is only consistent together with its -wal
// file. With DELETE every committed transaction is in the main file.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const connections = new Map();

export function accountsDbPath(adminRoot, env = process.env) {
  return String(env.CANDOR_ACCOUNTS_DB ?? "").trim() || join(adminRoot, "data", "candor-accounts.db");
}

export function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
      status TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified', 'active', 'disabled')),
      email_verified_at TEXT,
      session_version INTEGER NOT NULL DEFAULT 1,
      plan TEXT NOT NULL DEFAULT 'none' CHECK (plan IN ('none', 'company')),
      monthly_cap_usd REAL NOT NULL DEFAULT 0,
      subscription_requested_at TEXT,
      os_uid INTEGER UNIQUE,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );
    CREATE TABLE IF NOT EXISTS api_keys (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL DEFAULT 'anthropic',
      encrypted_key TEXT NOT NULL,
      key_hint TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS email_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
      expires_at INTEGER NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens(user_id, purpose);
    CREATE TABLE IF NOT EXISTS ai_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('company', 'own')),
      kind TEXT NOT NULL DEFAULT '',
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_usage_user_month ON ai_usage(user_id, month);
    -- The model a user picked for evaluations (an OpenAI-compatible provider),
    -- separate from their Anthropic key, which still powers the agent kinds.
    CREATE TABLE IF NOT EXISTS provider_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      base_url TEXT NOT NULL,
      model TEXT NOT NULL,
      encrypted_key TEXT NOT NULL,
      key_hint TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  // A sign-up for an address that is still unconfirmed stores the password it
  // was made with on its confirmation token (see users.mjs confirmEmail).
  const tokenColumns = db.prepare("PRAGMA table_info(email_tokens)").all().map((c) => c.name);
  if (!tokenColumns.includes("pending_password_hash")) {
    db.exec("ALTER TABLE email_tokens ADD COLUMN pending_password_hash TEXT");
  }
}

/** One connection per database file per process. */
export function openAccountsDb(path) {
  let db = connections.get(path);
  if (db) return db;
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;");
  migrate(db);
  if (path !== ":memory:") connections.set(path, db);
  return db;
}
