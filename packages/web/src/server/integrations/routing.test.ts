import { describe, expect, it } from "vite-plus/test";

import {
  chainOwners,
  ownerChain,
  type RouteInput,
  routeEvent,
} from "./routing";

const agent = (id: string, archived = false) => ({
  id,
  archivedAt: archived ? new Date() : null,
});
const agents = new Map(
  [agent("lead"), agent("team-lead"), agent("dev"), agent("gone", true)].map(
    (item) => [item.id, item],
  ),
);
const usable = new Set(["team-lead", "dev", "gone"]);

const byAgent = (agentId: string) => ({ type: "agent" as const, agentId });

function connection(
  eventAgentId: string | null = "team-lead",
  allowUnknownSenders = false,
) {
  return { eventAgentId, allowUnknownSenders };
}

function route(input: Partial<RouteInput>) {
  return routeEvent({
    integration: connection(),
    usable,
    known: true,
    mention: false,
    ownedOnly: false,
    ownerIds: [],
    agents,
    ...input,
  });
}

describe("routeEvent", () => {
  it("wakes the owner of an owned object, also for a mention", () => {
    expect(route({ ownerIds: ["dev"] })).toEqual(byAgent("dev"));
    expect(route({ ownerIds: ["dev"], mention: true })).toEqual(byAgent("dev"));
  });

  it("wakes the event agent for unowned objects and unowned mentions", () => {
    expect(route({})).toEqual(byAgent("team-lead"));
    expect(route({ mention: true })).toEqual(byAgent("team-lead"));
    expect(route({ integration: connection("dev") })).toEqual(byAgent("dev"));
  });

  it("wakes the event agent instead of archived, missing or ungranted owners", () => {
    expect(route({ ownerIds: ["gone"] })).toEqual(byAgent("team-lead"));
    expect(route({ ownerIds: ["lead"] })).toEqual(byAgent("team-lead"));
    expect(route({ ownerIds: ["deleted"] })).toEqual(byAgent("team-lead"));
  });

  it("skips an owner whose native grant was removed", () => {
    expect(
      route({ ownerIds: ["dev"], usable: new Set(["team-lead"]) }),
    ).toEqual(byAgent("team-lead"));
    expect(
      route({
        ownerIds: ["dev"],
        usable: new Set(),
        integration: connection(null),
      }),
    ).toEqual({ type: "no receiver" });
  });

  it("passes over skipped owners to the next owner in the chain", () => {
    expect(route({ ownerIds: ["gone", "dev"] })).toEqual(byAgent("dev"));
    expect(route({ ownerIds: ["lead", "gone"] })).toEqual(byAgent("team-lead"));
  });

  it("drops an owned-only event whose owner is skipped, unless it is a mention", () => {
    expect(route({ ownedOnly: true, ownerIds: ["lead"] })).toEqual({
      type: "not owned",
    });
    expect(
      route({ ownedOnly: true, mention: true, ownerIds: ["lead"] }),
    ).toEqual(byAgent("team-lead"));
  });

  it("wakes an event agent that holds no grant", () => {
    expect(
      route({ usable: new Set(), integration: connection("lead") }),
    ).toEqual(byAgent("lead"));
  });

  it("drops unknown senders unless the integration allows them", () => {
    expect(route({ known: false, ownerIds: ["dev"] })).toEqual({
      type: "unknown sender",
    });
    expect(
      route({
        known: false,
        ownerIds: ["dev"],
        integration: connection("team-lead", true),
      }),
    ).toEqual(byAgent("team-lead"));
  });

  it("follows owners for any sender when the kind asks for it", () => {
    expect(
      route({
        known: false,
        ownerIds: ["dev"],
        integration: connection("team-lead", true),
        ownersForAnySender: true,
      }),
    ).toEqual(byAgent("dev"));
    expect(
      route({
        known: false,
        ownerIds: ["dev"],
        ownersForAnySender: true,
      }),
    ).toEqual(byAgent("dev"));
    expect(
      route({ known: false, ownerIds: [], ownersForAnySender: true }),
    ).toEqual({ type: "unknown sender" });
  });

  it("tells an archived event agent from an unset one", () => {
    expect(route({ integration: connection("gone") })).toEqual({
      type: "no receiver",
      reason: "archived",
    });
  });

  it.each([null, "deleted"])(
    "reports no receiver for unavailable event agent %s",
    (eventAgentId) => {
      expect(route({ integration: connection(eventAgentId) })).toEqual({
        type: "no receiver",
      });
    },
  );

  it("drops owned-only events that nobody owns", () => {
    expect(route({ ownedOnly: true })).toEqual({ type: "not owned" });
    expect(route({ ownedOnly: true, ownerIds: ["dev"] })).toEqual(
      byAgent("dev"),
    );
    expect(route({ ownedOnly: true, mention: true })).toEqual(
      byAgent("team-lead"),
    );
    expect(
      route({
        ownedOnly: true,
        known: false,
        ownerIds: ["dev"],
        integration: connection("team-lead", true),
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

describe("chainOwners", () => {
  const owners = [
    { objectRef: "page:top", agentId: "lead" },
    { objectRef: "page:mid", agentId: "dev" },
    { objectRef: "discussion:own", agentId: "helper" },
    { objectRef: "database:tasks", agentId: "writer" },
  ];

  it("lists the owners of the object, then of its parent and ancestors in order", () => {
    const chain = (
      objectRef: string,
      parentRef?: string,
      ancestorRefs?: string[],
    ) =>
      chainOwners(
        ownerChain({
          objectRef,
          ...(parentRef === undefined ? {} : { parentRef }),
          ...(ancestorRefs === undefined ? {} : { ancestorRefs }),
        }),
        owners,
      );
    expect(chain("discussion:own", "page:mid", ["page:top"])).toEqual([
      "helper",
      "dev",
      "lead",
    ]);
    expect(chain("discussion:new", "page:sub", ["page:x", "page:top"])).toEqual(
      ["lead"],
    );
    expect(
      chain("discussion:new", "page:sub", ["page:mid", "database:tasks"]),
    ).toEqual(["dev", "writer"]);
    expect(chain("discussion:new", "page:sub", ["page:x"])).toEqual([]);
    expect(chain("discussion:new")).toEqual([]);
  });
});
