import { describe, expect, it } from "vite-plus/test";

import {
  nearestOwner,
  ownerChain,
  type RouteInput,
  routeEvent,
} from "./routing";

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
  ].map((item) => [item.id, item]),
);

const byAgent = (agentId: string) => ({ type: "agent" as const, agentId });

function route(input: Partial<RouteInput>) {
  return routeEvent({
    integration: {
      agentId: null,
      fallbackAgentId: "team-lead",
      scopeId: "team",
      allowUnknownSenders: false,
    },
    known: true,
    mention: false,
    ownedOnly: false,
    ownerId: undefined,
    agents,
    ...input,
  });
}

describe("routeEvent", () => {
  it("wakes the owner of an owned object, also for a mention", () => {
    expect(route({ ownerId: "dev" })).toEqual(byAgent("dev"));
    expect(route({ ownerId: "dev", mention: true })).toEqual(byAgent("dev"));
  });

  it("wakes the fallback agent for unowned objects and unowned mentions", () => {
    expect(route({})).toEqual(byAgent("team-lead"));
    expect(route({ mention: true })).toEqual(byAgent("team-lead"));
    expect(
      route({
        integration: {
          agentId: "dev",
          fallbackAgentId: null,
          scopeId: "team",
          allowUnknownSenders: false,
        },
      }),
    ).toEqual(byAgent("dev"));
  });

  it("uses the connection fallback for archived, missing or foreign owners", () => {
    expect(route({ ownerId: "gone" })).toEqual(byAgent("team-lead"));
    expect(route({ ownerId: "lead" })).toEqual(byAgent("team-lead"));
    expect(route({ ownerId: "deleted" })).toEqual(byAgent("team-lead"));
  });

  it("drops unknown senders unless the integration allows them", () => {
    expect(route({ known: false, ownerId: "dev" })).toEqual({
      type: "unknown sender",
    });
    expect(
      route({
        known: false,
        ownerId: "dev",
        integration: {
          agentId: null,
          fallbackAgentId: "team-lead",
          scopeId: "team",
          allowUnknownSenders: true,
        },
      }),
    ).toEqual(byAgent("team-lead"));
  });

  it("follows owners for any sender when the kind asks for it", () => {
    const allowed = {
      agentId: null,
      fallbackAgentId: "team-lead",
      scopeId: "team",
      allowUnknownSenders: true,
    };
    expect(
      route({
        known: false,
        ownerId: "dev",
        integration: allowed,
        ownersForAnySender: true,
      }),
    ).toEqual(byAgent("dev"));
    expect(
      route({
        known: false,
        ownerId: "dev",
        ownersForAnySender: true,
      }),
    ).toEqual(byAgent("dev"));
    expect(
      route({ known: false, ownerId: undefined, ownersForAnySender: true }),
    ).toEqual({ type: "unknown sender" });
  });

  it.each([null, "gone", "deleted"])(
    "reports no receiver for unavailable fallback %s",
    (fallbackAgentId) => {
      expect(
        route({
          integration: {
            agentId: null,
            scopeId: "team",
            fallbackAgentId,
            allowUnknownSenders: false,
          },
        }),
      ).toEqual({ type: "no receiver" });
    },
  );

  it("drops owned-only events that nobody owns", () => {
    expect(route({ ownedOnly: true })).toEqual({ type: "not owned" });
    expect(route({ ownedOnly: true, ownerId: "dev" })).toEqual(byAgent("dev"));
    expect(route({ ownedOnly: true, mention: true })).toEqual(
      byAgent("team-lead"),
    );
    expect(
      route({
        ownedOnly: true,
        known: false,
        ownerId: "dev",
        integration: {
          agentId: null,
          fallbackAgentId: "team-lead",
          scopeId: "team",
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
    { objectRef: "page:top", agentId: "lead" },
    { objectRef: "page:mid", agentId: "dev" },
    { objectRef: "discussion:own", agentId: "helper" },
    { objectRef: "database:tasks", agentId: "writer" },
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
    expect(chain("discussion:own", "page:mid", ["page:top"])).toEqual("helper");
    expect(chain("discussion:new", "page:mid", ["page:top"])).toEqual("dev");
    expect(chain("discussion:new", "page:sub", ["page:x", "page:top"])).toEqual(
      "lead",
    );
    expect(
      chain("discussion:new", "page:sub", ["page:mid", "database:tasks"]),
    ).toEqual("dev");
    expect(chain("discussion:new", "page:sub", ["database:tasks"])).toEqual(
      "writer",
    );
    expect(chain("discussion:new", "page:sub", ["page:x"])).toBeUndefined();
    expect(chain("discussion:new")).toBeUndefined();
  });
});
