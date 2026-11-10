import { describe, expect, it } from "vite-plus/test";

import {
  nearestOwner,
  ownerChain,
  type RouteInput,
  routeEvent,
} from "./routing";

const scopes = [
  { id: "root", parentId: null, defaultAgentId: "lead" },
  { id: "team", parentId: "root", defaultAgentId: "team-lead" },
  { id: "solo", parentId: "root", defaultAgentId: null },
];
const agent = (id: string, scopeId: string, archived = false) => ({
  id,
  scopeId,
  archivedAt: archived ? new Date() : null,
});
const agents = new Map(
  [
    agent("lead", "root"),
    agent("team-lead", "team"),
    agent("dev", "team"),
    agent("gone", "team", true),
    agent("loner", "solo", true),
  ].map((item) => [item.id, item]),
);

function route(input: Partial<RouteInput>) {
  return routeEvent({
    integration: { agentId: null, scopeId: "root", allowUnknownSenders: false },
    known: true,
    mention: false,
    ownedOnly: false,
    owner: undefined,
    scopes,
    agents,
    ...input,
  });
}

describe("routeEvent", () => {
  it("wakes the owner of an owned object", () => {
    expect(route({ owner: agents.get("dev") })).toEqual({
      type: "agent",
      agentId: "dev",
    });
  });

  it("wakes the default agent for unowned objects and mentions", () => {
    expect(route({})).toEqual({ type: "agent", agentId: "lead" });
    expect(route({ owner: agents.get("dev"), mention: true })).toEqual({
      type: "agent",
      agentId: "lead",
    });
    expect(
      route({
        integration: {
          agentId: "dev",
          scopeId: "team",
          allowUnknownSenders: false,
        },
      }),
    ).toEqual({ type: "agent", agentId: "dev" });
  });

  it("falls back to the default agent of an archived owner's scope", () => {
    expect(route({ owner: agents.get("gone") })).toEqual({
      type: "agent",
      agentId: "team-lead",
    });
    expect(route({ owner: agents.get("loner") })).toEqual({
      type: "agent",
      agentId: "lead",
    });
  });

  it("drops unknown senders unless the integration allows them", () => {
    expect(route({ known: false, owner: agents.get("dev") })).toEqual({
      type: "unknown sender",
    });
    expect(
      route({
        known: false,
        owner: agents.get("dev"),
        integration: {
          agentId: null,
          scopeId: "team",
          allowUnknownSenders: true,
        },
      }),
    ).toEqual({ type: "agent", agentId: "team-lead" });
  });

  it("reports a missing default agent", () => {
    expect(
      route({
        scopes: scopes.map((scope) => ({ ...scope, defaultAgentId: null })),
      }),
    ).toEqual({ type: "no receiver" });
  });

  it("drops owned-only events that no agent owns", () => {
    expect(route({ ownedOnly: true })).toEqual({ type: "not owned" });
    expect(route({ ownedOnly: true, owner: agents.get("dev") })).toEqual({
      type: "agent",
      agentId: "dev",
    });
    expect(route({ ownedOnly: true, mention: true })).toEqual({
      type: "agent",
      agentId: "lead",
    });
    expect(
      route({
        ownedOnly: true,
        known: false,
        owner: agents.get("dev"),
        integration: {
          agentId: null,
          scopeId: "root",
          allowUnknownSenders: true,
        },
      }),
    ).toEqual({ type: "not owned" });
  });
});

describe("nearestOwner", () => {
  const owners = [
    { objectRef: "page:top", agentId: "lead" },
    { objectRef: "page:mid", agentId: "dev" },
    { objectRef: "discussion:own", agentId: "helper" },
  ];

  it("takes the owner of the object, then of its parent and ancestors in order", () => {
    const chain = (
      objectRef: string,
      parentRef?: string,
      ancestorRefs?: string[],
    ) =>
      nearestOwner(
        ownerChain({
          objectRef,
          ...(parentRef === undefined ? {} : { parentRef }),
          ...(ancestorRefs === undefined ? {} : { ancestorRefs }),
        }),
        owners,
      );
    expect(chain("discussion:own", "page:mid", ["page:top"])).toBe("helper");
    expect(chain("discussion:new", "page:mid", ["page:top"])).toBe("dev");
    expect(chain("discussion:new", "page:sub", ["page:x", "page:top"])).toBe(
      "lead",
    );
    expect(chain("discussion:new", "page:sub", ["page:mid", "page:top"])).toBe(
      "dev",
    );
    expect(chain("discussion:new", "page:sub", ["page:x"])).toBeUndefined();
    expect(chain("discussion:new")).toBeUndefined();
  });
});
