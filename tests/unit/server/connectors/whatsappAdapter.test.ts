/**
 * Unit: the WhatsApp adapter reads per-day counts from a WhatsApp MCP server
 * and turns each chat day into one message interaction.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

const safeFetch = vi.hoisted(() => vi.fn());
vi.mock("../../../../server/utils/urlSafety.ts", () => ({ safeFetch }));

import {
  activityEvents,
  groupEvents,
  membershipEvents,
  parseRpcReply,
  toolText,
  whatsappAdapter,
  whatsappConfigSchema,
} from "../../../../server/connectors/adapters/whatsapp.ts";
import type { SyncEvent } from "../../../../server/connectors/types.ts";

const ACTIVITY = [
  {
    chat_jid: "447700000001@s.whatsapp.net",
    phone_number: "447700000001",
    name: "Ada Lovelace",
    days: [
      {
        date: "2026-03-01",
        sent: 2,
        received: 3,
        first_at: "2026-03-01T08:00:00Z",
        last_at: "2026-03-01T09:30:00Z",
      },
      {
        date: "2026-03-02",
        sent: 0,
        received: 1,
        first_at: "2026-03-02T10:00:00Z",
        last_at: "2026-03-02T10:00:00Z",
      },
    ],
  },
  // A bare LID that never resolved to a phone: no contact can match it.
  {
    chat_jid: "55443322@lid",
    days: [
      {
        date: "2026-03-01",
        sent: 1,
        received: 0,
        first_at: "2026-03-01T08:00:00Z",
        last_at: "2026-03-01T08:00:00Z",
      },
    ],
  },
];

/** Runs a sync to the end: its events and the cursor it returns. */
async function runSync(
  cursor: unknown,
): Promise<{ events: SyncEvent[]; cursor: unknown }> {
  const events: SyncEvent[] = [];
  const gen = whatsappAdapter.sync({
    config,
    secret: { token: "k3y" },
    cursor,
    since: "2026-03-02T00:00:00.000Z",
    firstSince: "2025-12-01T00:00:00.000Z",
    selfAddresses: { emails: [], phones: [] },
    signal: new AbortController().signal,
    log: () => {},
  });
  let next = await gen.next();
  while (!next.done) {
    events.push(next.value);
    next = await gen.next();
  }
  return { events, cursor: next.value };
}

/** A tool error reply, as the server sends a rate limit. */
function toolError(text: string): Response {
  const rpc = {
    jsonrpc: "2.0",
    id: 1,
    result: { isError: true, content: [{ type: "text", text }] },
  };
  return new Response(JSON.stringify(rpc), { status: 200 });
}

const CLIMBING = {
  JID: "120363000000000001@g.us",
  Name: "Climbing",
  Participants: [
    {
      JID: "11111@lid",
      PhoneNumber: "447700000001@s.whatsapp.net",
      DisplayName: "Ada",
    },
    { JID: "447700000002@s.whatsapp.net" },
    // Known only by a LID: no contact can match it, but it counts.
    { JID: "33333@lid" },
  ],
};

/** A server reply carrying `payload` as the tool's text, framed as SSE. */
function sseReply(payload: unknown): Response {
  const rpc = {
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
  };
  return new Response(`event: message\ndata: ${JSON.stringify(rpc)}\n\n`, {
    status: 200,
  });
}

const config = whatsappConfigSchema.parse({
  url: "https://mcp.example.com/whatsapp/mcp",
  timezone: "Europe/London",
});

describe("whatsappAdapter", () => {
  afterEach(() => {
    safeFetch.mockReset();
  });

  it("turns off the day rollup by default", () => {
    expect(config.rollup).toBe(false);
  });

  it("reads JSON and SSE replies, and reports tool errors", () => {
    expect(parseRpcReply('{"jsonrpc":"2.0","id":1,"result":{}}')).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {},
    });
    expect(() =>
      toolText({ result: { isError: true, content: [{ text: "offline" }] } }),
    ).toThrow(/offline/);
    expect(() => toolText({ error: { message: "no such tool" } })).toThrow(
      /no such tool/,
    );
  });

  it("yields one interaction per chat day, keyed by chat and day", () => {
    const events = [...activityEvents(ACTIVITY)];
    expect(events).toEqual([
      {
        kind: "interaction",
        externalId: "447700000001@s.whatsapp.net:2026-03-01",
        type: "message",
        title: "WhatsApp messages",
        date: "2026-03-01T09:30:00Z",
        participants: [{ phone: "+447700000001", name: "Ada Lovelace" }],
      },
      {
        kind: "interaction",
        externalId: "447700000001@s.whatsapp.net:2026-03-02",
        type: "message",
        title: "WhatsApp messages",
        date: "2026-03-02T10:00:00Z",
        direction: "in",
        participants: [{ phone: "+447700000001", name: "Ada Lovelace" }],
      },
    ]);
  });

  it("asks for a day before the cursor with the key, and returns a new cursor", async () => {
    safeFetch.mockResolvedValue({ response: sseReply(ACTIVITY) });
    const events: SyncEvent[] = [];
    const gen = whatsappAdapter.sync({
      config,
      secret: { token: "k3y" },
      cursor: null,
      since: "2026-03-02T00:00:00.000Z",
      selfAddresses: { emails: [], phones: [] },
      signal: new AbortController().signal,
      log: () => {},
    });
    let next = await gen.next();
    while (!next.done) {
      events.push(next.value);
      next = await gen.next();
    }
    expect(events.filter((e) => e.kind === "interaction")).toHaveLength(2);
    expect(next.value).toHaveProperty("lastSyncAt");

    const [url, options] = safeFetch.mock.calls[0];
    expect(url).toBe("https://mcp.example.com/whatsapp/mcp");
    expect(options.headers.Authorization).toBe("Bearer k3y");
    const body = JSON.parse(options.body);
    expect(body.params).toEqual({
      name: "list_chat_activity",
      arguments: {
        after: "2026-03-01T00:00:00.000Z",
        timezone: "Europe/London",
      },
    });
  });

  it("falls back to who wrote in each group over the whole lookback on a server without list_groups", async () => {
    const groups = [
      {
        chat_jid: "120363000000000001@g.us",
        name: "Climbing",
        senders: [
          { phone_number: "447700000001", name: "Ada", messages: 4 },
          { phone_number: "447700000002", messages: 1 },
        ],
      },
    ];
    safeFetch.mockImplementation(
      async (_url: string, options: { body: string }) => {
        const name = JSON.parse(options.body).params.name;
        return {
          response: sseReply(name === "list_group_senders" ? groups : ACTIVITY),
        };
      },
    );
    const events: SyncEvent[] = [];
    const gen = whatsappAdapter.sync({
      config,
      secret: { token: "k3y" },
      cursor: null,
      since: "2026-03-02T00:00:00.000Z",
      firstSince: "2025-12-01T00:00:00.000Z",
      selfAddresses: { emails: [], phones: [] },
      signal: new AbortController().signal,
      log: () => {},
    });
    for (let next = await gen.next(); !next.done; next = await gen.next()) {
      events.push(next.value);
    }
    expect(events.filter((e) => e.kind === "group")).toEqual([
      {
        kind: "group",
        externalId: "120363000000000001@g.us",
        name: "Climbing",
        memberCount: 2,
        participants: [
          { phone: "+447700000001", name: "Ada" },
          { phone: "+447700000002" },
        ],
      },
    ]);
    expect(events.some((e) => e.kind === "groups_listed")).toBe(true);
    const groupCall = safeFetch.mock.calls
      .map(([, o]) => JSON.parse(o.body).params)
      .find((p) => p.name === "list_group_senders");
    expect(groupCall.arguments).toEqual({ after: "2025-12-01T00:00:00.000Z" });
  });

  it("reads every group's members on the first run, and says the list is whole", async () => {
    const community = {
      JID: "120363000000000009@g.us",
      IsParent: true,
      Participants: CLIMBING.Participants,
    };
    const calls: string[] = [];
    safeFetch.mockImplementation(
      async (_url: string, options: { body: string }) => {
        const name = JSON.parse(options.body).params.name;
        calls.push(name);
        return {
          response: sseReply(
            name === "list_groups" ? [CLIMBING, community] : ACTIVITY,
          ),
        };
      },
    );
    const { events, cursor } = await runSync({
      lastSyncAt: "2026-03-02T00:00:00.000Z",
    });
    expect(calls).toEqual(["list_chat_activity", "list_groups"]);
    expect(events.filter((e) => e.kind === "group")).toEqual([
      {
        kind: "group",
        externalId: "120363000000000001@g.us",
        name: "Climbing",
        memberCount: 3,
        participants: [
          { phone: "+447700000001", name: "Ada" },
          { phone: "+447700000002" },
        ],
      },
    ]);
    expect(events.some((e) => e.kind === "groups_listed")).toBe(true);
    expect(cursor).toMatchObject({ membersReadAt: expect.any(String) });
  });

  it("later reads only the groups someone wrote in, and keeps the ones it could not read", async () => {
    const calls: Array<{ name: string; arguments: Record<string, unknown> }> =
      [];
    safeFetch.mockImplementation(
      async (_url: string, options: { body: string }) => {
        const params = JSON.parse(options.body).params;
        calls.push(params);
        if (params.name === "list_group_senders") {
          return {
            response: sseReply([{ chat_jid: CLIMBING.JID, senders: [] }]),
          };
        }
        if (params.name === "get_group_info") {
          return {
            response:
              params.arguments.chat_jid === CLIMBING.JID
                ? sseReply(CLIMBING)
                : toolError("rate limited"),
          };
        }
        return { response: sseReply(ACTIVITY) };
      },
    );
    const { events, cursor } = await runSync({
      lastSyncAt: "2026-03-02T00:00:00.000Z",
      membersReadAt: "2026-03-01T00:00:00.000Z",
      pendingGroups: ["120363000000000002@g.us"],
    });
    expect(calls.map((c) => c.name)).toEqual([
      "list_chat_activity",
      "list_group_senders",
      "get_group_info",
      "get_group_info",
    ]);
    // Since the last run, not over the whole lookback.
    expect(calls[1].arguments).toEqual({ after: "2026-03-01T00:00:00.000Z" });
    expect(events.filter((e) => e.kind === "group")).toHaveLength(1);
    // Not the whole list, so the groups it did not read stay.
    expect(events.some((e) => e.kind === "groups_listed")).toBe(false);
    expect(cursor).toMatchObject({
      membersReadAt: "2026-03-01T00:00:00.000Z",
      pendingGroups: ["120363000000000002@g.us"],
    });
  });

  it("leaves out a community's parent group", () => {
    expect([...membershipEvents([{ ...CLIMBING, IsParent: true }])]).toEqual(
      [],
    );
  });

  it("goes on without groups on a server that has no group tool", async () => {
    safeFetch.mockImplementation(
      async (_url: string, options: { body: string }) => {
        const name = JSON.parse(options.body).params.name;
        return {
          response:
            name === "list_group_senders"
              ? sseReply({ not: "a list" })
              : sseReply(ACTIVITY),
        };
      },
    );
    const events: SyncEvent[] = [];
    const gen = whatsappAdapter.sync({
      config,
      secret: { token: "k3y" },
      cursor: null,
      since: "2026-03-02T00:00:00.000Z",
      selfAddresses: { emails: [], phones: [] },
      signal: new AbortController().signal,
      log: () => {},
    });
    for (let next = await gen.next(); !next.done; next = await gen.next()) {
      events.push(next.value);
    }
    expect(events.filter((e) => e.kind === "interaction")).toHaveLength(2);
    expect(events.some((e) => e.kind === "groups_listed")).toBe(false);
    expect(events.find((e) => e.kind === "stage_failed")).toMatchObject({
      message: expect.stringMatching(/groups/),
    });
  });

  it("leaves a sender with no phone out of a group, but counts them", () => {
    const [event] = [
      ...groupEvents([
        {
          chat_jid: "g@g.us",
          senders: [
            { phone_number: "", messages: 1 },
            { phone_number: "447700000003", messages: 2 },
          ],
        },
      ]),
    ];
    expect(event).toEqual({
      kind: "group",
      externalId: "g@g.us",
      memberCount: 2,
      participants: [{ phone: "+447700000003" }],
    });
  });

  it("names a refused key, and a server without the tool", async () => {
    safeFetch.mockResolvedValue({
      response: new Response("unauthorized", { status: 401 }),
    });
    await expect(
      whatsappAdapter.test(config, { token: "wrong" }),
    ).rejects.toThrow(/refused the API key/);

    safeFetch.mockResolvedValue({ response: sseReply({ not: "a list" }) });
    await expect(whatsappAdapter.test(config, { token: "k" })).rejects.toThrow(
      /list_chat_activity/,
    );
  });

  it("refuses an unknown time zone before calling the server", async () => {
    await expect(
      whatsappAdapter.test(
        { ...config, timezone: "Mars/Olympus" },
        { token: "k" },
      ),
    ).rejects.toThrow(/time zone/);
    expect(safeFetch).not.toHaveBeenCalled();
  });
});
