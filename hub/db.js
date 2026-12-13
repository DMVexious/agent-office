// SQLite storage for the hub (node:sqlite, built into Node 22.13+).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS machines (id TEXT PRIMARY KEY, os TEXT, last_seen INTEGER);
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, machine TEXT, path TEXT, name TEXT,
      branch TEXT, dirty INTEGER DEFAULT 0, ahead INTEGER DEFAULT 0, todos INTEGER DEFAULT 0,
      last_commit_at INTEGER, last_commit_msg TEXT, snapshot_at INTEGER);
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, agent TEXT, machine TEXT, project_id TEXT, cwd TEXT, title TEXT,
      started_at INTEGER, last_at INTEGER, ended_at INTEGER, model TEXT);
    CREATE TABLE IF NOT EXISTS usage_events (
      id TEXT PRIMARY KEY, session_id TEXT, agent TEXT, machine TEXT, project_id TEXT, model TEXT, ts INTEGER,
      subagent_type TEXT, input INTEGER DEFAULT 0, output INTEGER DEFAULT 0, cache_read INTEGER DEFAULT 0,
      cache_write_5m INTEGER DEFAULT 0, cache_write_1h INTEGER DEFAULT 0, other INTEGER DEFAULT 0, cost REAL);
    CREATE INDEX IF NOT EXISTS usage_ts ON usage_events (ts);
    CREATE INDEX IF NOT EXISTS usage_session ON usage_events (session_id, ts);
    CREATE TABLE IF NOT EXISTS activity (ts INTEGER, session_id TEXT, kind TEXT, project_id TEXT, agent TEXT);
    CREATE INDEX IF NOT EXISTS activity_ts ON activity (ts);
    CREATE TABLE IF NOT EXISTS live_state (
      session_id TEXT PRIMARY KEY, state TEXT, detail TEXT, tool TEXT, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS subagents (
      agent_id TEXT PRIMARY KEY, session_id TEXT, type TEXT, state TEXT, tool TEXT,
      started_at INTEGER, ended_at INTEGER, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS agent_defs (
      name TEXT PRIMARY KEY, machine TEXT, description TEXT, color TEXT,
      shirt TEXT, hair TEXT, accessory TEXT, updated_at INTEGER);
  `);
  return db;
}

export const projectId = (machine, path) => `${machine}:${String(path || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()}`;
export const projectName = (path) => String(path || '?').replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || '?';
