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

const byAgent = (agentId: string) => ({ type: "agent" as const, agentId });
const byScope = (scopeId: string) => ({ type: "scope" as const, scopeId });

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
  it("wakes the owner of an owned object, also for a mention", () => {
    expect(route({ owner: byAgent("dev") })).toEqual(byAgent("dev"));
    expect(route({ owner: byAgent("dev"), mention: true })).toEqual(
      byAgent("dev"),
    );
  });

  it("wakes the default agent for unowned objects and unowned mentions", () => {
    expect(route({})).toEqual(byAgent("lead"));
    expect(route({ mention: true })).toEqual(byAgent("lead"));
    expect(
      route({
        integration: {
          agentId: "dev",
          scopeId: "team",
          allowUnknownSenders: false,
        },
      }),
    ).toEqual(byAgent("dev"));
  });

  it("wakes the current default agent of an owning scope, or of the nearest scope above", () => {
    expect(route({ owner: byScope("team") })).toEqual(byAgent("team-lead"));
    expect(route({ owner: byScope("team"), mention: true })).toEqual(
      byAgent("team-lead"),
    );
    expect(route({ owner: byScope("solo") })).toEqual(byAgent("lead"));
    expect(
      route({
        owner: byScope("team"),
        scopes: scopes.map((scope) =>
          scope.id === "team" ? { ...scope, defaultAgentId: "dev" } : scope,
        ),
      }),
    ).toEqual(byAgent("dev"));
    expect(
      route({
        owner: byScope("team"),
        scopes: scopes.map((scope) =>
          scope.id === "team" ? { ...scope, defaultAgentId: "gone" } : scope,
        ),
      }),
    ).toEqual(byAgent("lead"));
  });

  it("falls back to the default agent of an archived owner's scope", () => {
    expect(route({ owner: byAgent("gone") })).toEqual(byAgent("team-lead"));
    expect(route({ owner: byAgent("loner") })).toEqual(byAgent("lead"));
    expect(route({ owner: byAgent("deleted") })).toEqual(byAgent("lead"));
  });

  it("drops unknown senders unless the integration allows them", () => {
    expect(route({ known: false, owner: byAgent("dev") })).toEqual({
      type: "unknown sender",
    });
    expect(
      route({
        known: false,
        owner: byAgent("dev"),
        integration: {
          agentId: null,
          scopeId: "team",
          allowUnknownSenders: true,
        },
      }),
    ).toEqual(byAgent("team-lead"));
  });

  it("follows owners for any sender when the kind asks for it", () => {
    const allowed = {
      agentId: null,
      scopeId: "team",
      allowUnknownSenders: true,
    };
    expect(
      route({
        known: false,
        owner: byAgent("dev"),
        integration: allowed,
        ownersForAnySender: true,
      }),
    ).toEqual(byAgent("dev"));
    expect(
      route({
        known: false,
        owner: byAgent("dev"),
        ownersForAnySender: true,
      }),
    ).toEqual(byAgent("dev"));
    expect(
      route({ known: false, owner: undefined, ownersForAnySender: true }),
    ).toEqual({ type: "unknown sender" });
  });

  it("reports a missing default agent", () => {
    expect(
      route({
        scopes: scopes.map((scope) => ({ ...scope, defaultAgentId: null })),
      }),
    ).toEqual({ type: "no receiver" });
  });

  it("drops owned-only events that nobody owns", () => {
    expect(route({ ownedOnly: true })).toEqual({ type: "not owned" });
    expect(route({ ownedOnly: true, owner: byAgent("dev") })).toEqual(
      byAgent("dev"),
    );
    expect(route({ ownedOnly: true, owner: byScope("team") })).toEqual(
      byAgent("team-lead"),
    );
    expect(route({ ownedOnly: true, mention: true })).toEqual(byAgent("lead"));
    expect(
      route({
        ownedOnly: true,
        known: false,
        owner: byAgent("dev"),
        integration: {
          agentId: null,
          scopeId: "root",
          allowUnknownSenders: true,
        },
      }),
    ).toEqual({ type: "not owned" });
  });
});

describe("ownerChain", () => {
  it("lists the object, its parent and its ancestors, and only the object for owned-only events", () => {
    expect(
      ownerChain({
        objectRef: "discussion:d",
        parentRef: "page:p",
        ancestorRefs: ["page:q", "database:x"],
      }),
    ).toEqual(["discussion:d", "page:p", "page:q", "database:x"]);
    expect(
      ownerChain({
        objectRef: "page:p",
        parentRef: "page:q",
        ancestorRefs: ["database:x"],
        ownedOnly: true,
      }),
    ).toEqual(["page:p"]);
  });
});

describe("nearestOwner", () => {
  const owners = [
    { objectRef: "page:top", agentId: "lead", scopeId: null },
    { objectRef: "page:mid", agentId: "dev", scopeId: null },
    { objectRef: "discussion:own", agentId: "helper", scopeId: null },
    { objectRef: "database:tasks", agentId: null, scopeId: "team" },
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
    expect(chain("discussion:own", "page:mid", ["page:top"])).toEqual(
      byAgent("helper"),
    );
    expect(chain("discussion:new", "page:mid", ["page:top"])).toEqual(
      byAgent("dev"),
    );
    expect(chain("discussion:new", "page:sub", ["page:x", "page:top"])).toEqual(
      byAgent("lead"),
    );
    expect(
      chain("discussion:new", "page:sub", ["page:mid", "database:tasks"]),
    ).toEqual(byAgent("dev"));
    expect(chain("discussion:new", "page:sub", ["database:tasks"])).toEqual(
      byScope("team"),
    );
    expect(chain("discussion:new", "page:sub", ["page:x"])).toBeUndefined();
    expect(chain("discussion:new")).toBeUndefined();
  });
});
