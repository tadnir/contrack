/**
 * The owner's own addresses: the account's email, the mailboxes and aliases
 * its connectors sign in to, and the phones a connector names as the owner's.
 * Sync uses them so the owner is never a stranger, and the Connections page
 * so the owner's own contact card is not drawn as somebody else.
 */
import { sqlite } from "../db.ts";
import * as secretBox from "../utils/secretBox.ts";

/**
 * The owner's addresses a connector knows: the mailbox it signs in to
 * (`secret.email`, Google's account, or a `username` that is an address, the
 * IMAP mailbox), its aliases and its `selfEmails`. Ingest matched only the
 * sign-in email of the Contrack account, so the connected mailbox itself
 * counted as a stranger whenever it differed.
 */
export function connectorSelfEmails(
  kind: string,
  config: Record<string, unknown>,
  secret: unknown,
): string[] {
  const out: string[] = [];
  const email = (secret as { email?: unknown } | null)?.email;
  if (typeof email === "string") out.push(email);
  // Only a mailbox's sign-in is the owner. A CardDAV username can be a family
  // member's account, who is a contact.
  if (
    kind === "imap" &&
    typeof config.username === "string" &&
    config.username.includes("@")
  ) {
    out.push(config.username);
  }
  for (const list of [config.aliases, config.selfEmails]) {
    if (!Array.isArray(list)) continue;
    for (const em of list) if (typeof em === "string") out.push(em);
  }
  return out;
}

/** The phones a connector's settings name as the owner's (`selfPhones`). */
function connectorSelfPhones(config: Record<string, unknown>): string[] {
  if (!Array.isArray(config.selfPhones)) return [];
  return config.selfPhones.filter((ph): ph is string => typeof ph === "string");
}

/**
 * Every address of the owner. `connector` is one whose config and secret the
 * caller already holds (a sync's own): it is read from them, and
 * `exceptConnectorId` keeps it from being read again from the table.
 */
export function ownerSelfAddresses(
  ownerId: string,
  options: {
    connector?: {
      kind: string;
      config: Record<string, unknown>;
      secret: unknown;
    };
    exceptConnectorId?: string;
  } = {},
): { emails: string[]; phones: string[] } {
  const emails: string[] = [];
  const phones: string[] = [];
  const userRow = sqlite
    .prepare(`SELECT email FROM users WHERE id = ?`)
    .get(ownerId) as { email: string | null } | undefined;
  if (userRow?.email) emails.push(userRow.email);
  if (options.connector) {
    const { kind, config, secret } = options.connector;
    emails.push(...connectorSelfEmails(kind, config, secret));
    phones.push(...connectorSelfPhones(config));
  }
  // The addresses the owner's other connectors sign in to are the owner too:
  // with two Google accounts, each one's mail to the other was a stranger.
  for (const other of sqlite
    .prepare(
      `SELECT kind, config, secret FROM connectors WHERE ownerId = ? AND id != ?`,
    )
    .all(ownerId, options.exceptConnectorId ?? "") as Array<{
    kind: string;
    config: string | null;
    secret: string | null;
  }>) {
    let config: Record<string, unknown> = {};
    try {
      config = other.config ? JSON.parse(other.config) : {};
    } catch {
      config = {};
    }
    if (!options.connector) phones.push(...connectorSelfPhones(config));
    try {
      emails.push(
        ...connectorSelfEmails(
          other.kind,
          config,
          other.secret ? JSON.parse(secretBox.open(other.secret)) : null,
        ),
      );
    } catch {
      // A connector whose secret the key no longer opens names no address.
    }
  }
  return { emails, phones };
}
