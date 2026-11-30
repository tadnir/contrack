// Integration: connections between contacts, and the network that draws them.
// The network ties two contacts when the person states how they are connected,
// and when the two appear on the same notes, meetings or messages. A merged
// contact's ties move to the contact it was merged into.

import { describe, it, expect, beforeAll, beforeEach } from "vitest";

const { makeTestApp } = await import("./helpers.ts");
const { sqlite } = await import("../../server/db.ts");
const { networkService } =
  await import("../../server/services/networkService.ts");
const { createActor, resetAccounts } = await import("./tenancy/helpers.ts");
const { scopeForOwnerId } = await import("../../server/tenancy/scope.ts");

makeTestApp();

let owner: string;
let scope: ReturnType<typeof scopeForOwnerId>;
let n = 0;

function addContact(name: string, extra: { canonicalId?: string } = {}) {
  const id = `c-net-${++n}`;
  sqlite
    .prepare(
      "INSERT INTO contacts (id, name, ownerId, canonicalId) VALUES (?, ?, ?, ?)",
    )
    .run(id, name, owner, extra.canonicalId ?? null);
  return id;
}

/** A meeting logged on `contactId` that also names `mentions`. */
function addMeeting(contactId: string, mentions: string[]) {
  const id = `i-net-${++n}`;
  sqlite
    .prepare(
      `INSERT INTO interactions (id, contactId, type, title, date, ownerId)
       VALUES (?, ?, 'meeting', 'Dinner', '2026-01-01', ?)`,
    )
    .run(id, contactId, owner);
  for (const m of mentions) {
    sqlite
      .prepare(
        "INSERT INTO interaction_mentions (interactionId, contactId) VALUES (?, ?)",
      )
      .run(id, m);
  }
  return id;
}

/** A WhatsApp group of `memberCount` people, of whom `contactIds` are contacts. */
function addGroup(name: string, memberCount: number, contactIds: string[]) {
  sqlite
    .prepare(
      `INSERT INTO chat_groups (connectorId, ownerId, externalId, name, memberCount, contactIds)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      connectorId,
      owner,
      `g-net-${++n}@g.us`,
      name,
      memberCount,
      JSON.stringify(contactIds),
    );
}

let connectorId: string;

beforeAll(async () => {
  resetAccounts();
  const a = await createActor(makeTestApp(), { username: "networkowner" });
  owner = a.user.id;
  scope = scopeForOwnerId(owner);
  connectorId = `conn-net-${owner}`;
  sqlite
    .prepare(
      `INSERT INTO connectors (id, ownerId, kind, name) VALUES (?, ?, 'whatsapp', 'WhatsApp')`,
    )
    .run(connectorId, owner);
});

beforeEach(() => {
  sqlite.prepare("DELETE FROM contact_connections").run();
  sqlite.prepare("DELETE FROM chat_groups").run();
  sqlite.prepare("DELETE FROM interaction_mentions").run();
  sqlite.prepare("DELETE FROM interactions").run();
  sqlite.prepare("DELETE FROM contacts").run();
});

describe("connections", () => {
  it("lists a connection from both sides, and refuses a duplicate", () => {
    const dana = addContact("Dana");
    const avi = addContact("Avi");
    const made = networkService.createConnection(scope, dana, avi, "sister");
    expect(made).toMatchObject({
      direction: "out",
      type: "sister",
      other: { id: avi, name: "Avi" },
    });
    expect(networkService.listConnections(scope, avi)).toMatchObject([
      { id: made.id, direction: "in", other: { id: dana } },
    ]);
    expect(() =>
      networkService.createConnection(scope, dana, avi, "sister"),
    ).toThrow(/already/);
    expect(() =>
      networkService.createConnection(scope, dana, dana, "self"),
    ).toThrow(/itself/);
  });
});

describe("the network", () => {
  it("ties contacts who share meetings, counting each meeting once, and lists everyone", () => {
    const a = addContact("Ana");
    const b = addContact("Ben");
    const c = addContact("Cal");
    addContact("Loner");
    addMeeting(a, [b, c]);
    addMeeting(b, [a]);

    const net = networkService.getNetwork(scope, 1);
    // Loner has no tie and is still a node: the page draws everyone.
    expect(net.nodes.map((x) => x.name)).toEqual([
      "Ana",
      "Ben",
      "Cal",
      "Loner",
    ]);
    const weights = Object.fromEntries(
      net.edges.map((e) => [[e.source, e.target].sort().join("+"), e.weight]),
    );
    expect(weights).toEqual({
      [[a, b].sort().join("+")]: 2,
      [[a, c].sort().join("+")]: 1,
      [[b, c].sort().join("+")]: 1,
    });

    const strong = networkService.getNetwork(scope, 2);
    expect(strong.edges).toHaveLength(1);
    expect(strong.nodes.map((x) => x.name)).toEqual([
      "Ana",
      "Ben",
      "Cal",
      "Loner",
    ]);
  });

  it("draws a merged contact's ties on the contact it was merged into", () => {
    const keep = addContact("Kim");
    const dupe = addContact("Kim (old)");
    const lee = addContact("Lee");
    networkService.createConnection(scope, dupe, lee, "colleague");
    addMeeting(dupe, [lee]);
    sqlite
      .prepare("UPDATE contacts SET canonicalId = ? WHERE id = ?")
      .run(keep, dupe);

    const net = networkService.getNetwork(scope, 1);
    expect(net.nodes.map((x) => x.id).sort()).toEqual([keep, lee].sort());
    expect(net.edges.map((e) => e.kind).sort()).toEqual([
      "connection",
      "shared",
    ]);
    for (const e of net.edges) {
      expect([e.source, e.target].sort()).toEqual([keep, lee].sort());
    }
  });

  it("ties contacts in the same small group, and leaves big groups out", () => {
    const a = addContact("Ana");
    const b = addContact("Ben");
    const c = addContact("Cal");
    const d = addContact("Dov");
    addGroup("Climbing", 6, [a, b, c]);
    addGroup("Family", 4, [a, b]);
    addGroup("Building", 200, [c, d]);

    const net = networkService.getNetwork(scope, 1);
    expect(net.nodes.map((x) => x.name)).toEqual(["Ana", "Ben", "Cal", "Dov"]);
    const byPair = Object.fromEntries(
      net.edges.map((e) => [
        [e.source, e.target].sort().join("+"),
        { kind: e.kind, weight: e.weight, label: e.label },
      ]),
    );
    expect(byPair).toEqual({
      [[a, b].sort().join("+")]: {
        kind: "group",
        weight: 2,
        label: "Climbing, Family",
      },
      [[a, c].sort().join("+")]: {
        kind: "group",
        weight: 1,
        label: "Climbing",
      },
      [[b, c].sort().join("+")]: {
        kind: "group",
        weight: 1,
        label: "Climbing",
      },
    });
  });

  it("ties contacts in a group of up to 100 more weakly the bigger it is", () => {
    const a = addContact("Ana");
    const b = addContact("Ben");
    const c = addContact("Cal");
    const d = addContact("Dov");
    addGroup("Alumni", 60, [a, b, c]);
    addGroup("Team", 15, [a, b]);
    addGroup("Town", 101, [c, d]);

    const net = networkService.getNetwork(scope, 1);
    const byPair = Object.fromEntries(
      net.edges.map((e) => [[e.source, e.target].sort().join("+"), e.weight]),
    );
    expect(byPair).toEqual({
      [[a, b].sort().join("+")]: 1.25,
      [[a, c].sort().join("+")]: 0.25,
      [[b, c].sort().join("+")]: 0.25,
    });
  });

  it("draws a group tie of a merged or trashed contact right", () => {
    const keep = addContact("Kim");
    const dupe = addContact("Kim (old)");
    const lee = addContact("Lee");
    const gone = addContact("Gone");
    sqlite
      .prepare("UPDATE contacts SET canonicalId = ? WHERE id = ?")
      .run(keep, dupe);
    sqlite
      .prepare("UPDATE contacts SET deletedAt = '2026-01-01' WHERE id = ?")
      .run(gone);
    addGroup("Book club", 5, [dupe, lee, gone]);

    const net = networkService.getNetwork(scope, 1);
    expect(net.nodes.map((x) => x.id).sort()).toEqual([keep, lee].sort());
    expect(net.edges).toHaveLength(1);
    expect(net.edges[0].kind).toBe("group");
  });

  it("lists each small group with its contacts, for the page's circles", () => {
    const a = addContact("Ana");
    const b = addContact("Ben");
    const c = addContact("Cal");
    addGroup("Climbing", 6, [a, b]);
    addGroup("Alone in it", 3, [c]);
    addGroup("Building", 200, [a, c]);

    const net = networkService.getNetwork(scope, 1);
    expect(net.groups).toEqual([
      { id: expect.any(String), name: "Climbing", memberIds: [a, b].sort() },
    ]);
  });

  it("leaves out the owner's own contact card, found by the owner's email", () => {
    const me = addContact("Me Myself");
    const b = addContact("Ben");
    const c = addContact("Cal");
    sqlite
      .prepare("UPDATE users SET email = ? WHERE id = ?")
      .run("owner@example.com", owner);
    sqlite
      .prepare(
        "INSERT INTO contact_emails (id, contactId, email) VALUES (?, ?, ?)",
      )
      // Another spelling of the same mailbox is still the owner.
      .run(`e-net-${++n}`, me, "Owner@Example.com");
    addGroup("Climbing", 6, [me, b, c]);

    const net = networkService.getNetwork(scope, 1);
    expect(net.nodes.map((x) => x.name)).toEqual(["Ben", "Cal"]);
    expect(net.edges).toHaveLength(1);
    expect(net.groups[0].memberIds).toEqual([b, c].sort());
  });

  it("gives each contact its tags, for naming the circles", () => {
    const a = addContact("Ana");
    const b = addContact("Ben");
    for (const [id, tag] of [
      [a, "Family"],
      [a, "Climbing"],
      [b, "Family"],
    ]) {
      sqlite
        .prepare(
          "INSERT INTO contact_tags (id, contactId, tag) VALUES (?, ?, ?)",
        )
        .run(`t-net-${++n}`, id, tag);
    }

    const net = networkService.getNetwork(scope, 1);
    expect(net.nodes.map((x) => [x.name, x.tags])).toEqual([
      ["Ana", ["Climbing", "Family"]],
      ["Ben", ["Family"]],
    ]);
  });
});
