// =============================================================================
// Migration 0009_chat_groups
// =============================================================================
// Adds chat_groups: one row per group chat a connector listed, such as a
// WhatsApp group, with the contacts who wrote in it. The network view ties
// two contacts who share a small group.
//
// The rules for a migration are in 0008_connections.ts.
// =============================================================================

import type Database from "better-sqlite3";

export function up(db: Database.Database): void {
  db.exec(`
    CREATE TABLE chat_groups (
      connectorId TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
      ownerId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      externalId TEXT NOT NULL,
      name TEXT,
      memberCount INTEGER NOT NULL,
      contactIds TEXT NOT NULL,
      updatedAt TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
      PRIMARY KEY (connectorId, externalId)
    );

    CREATE INDEX idx_chat_groups_owner ON chat_groups(ownerId);
  `);
}
