import {
  defineExtension,
  defineTool,
  type Extension,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";

import { INTEGRATION_FIELD_MAX_LENGTH } from "@/definitions/integration.defn";
import type { Cradle } from "@/server/cradle";
import type { ObjectError } from "@/server/services/IntegrationService";

import { sessionAgent } from "./sessionAgent";
import { failure, json } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "integrations">;

export const ObjectRefSchema = Type.Object({
  kind: Type.String({
    minLength: 1,
    description: "The integration kind, for example github or notion.",
  }),
  object: Type.String({
    minLength: 1,
    maxLength: INTEGRATION_FIELD_MAX_LENGTH,
    description:
      "The object reference, in the same form as the objectRef of the integration's events.",
  }),
});

export function objectErrorMessage(error: ObjectError): string {
  switch (error.type) {
    case "NO_INTEGRATION":
      return `Your scope has no ${error.data.kind} integration.`;
    case "OWNED_BY_OTHER":
      return `${error.data.name} (#${error.data.address}) owns this object. Ask it to hand the object over to you with hand_over_object.`;
    case "OWNED_BY_SCOPE":
      return `The scope ${error.data.slug} owns this object. An agent that manages that scope can claim it or hand it over.`;
    case "SCOPE_NOT_FOUND":
      return "No scope has that slug. Use list_scopes to see the slugs.";
    case "NOT_MANAGED":
      return `You do not manage the scope ${error.data.slug}, so you cannot claim objects for it.`;
    case "NOT_OWNED":
      return "Nobody owns this object. Claim it first with claim_object.";
    case "NOT_ALLOWED":
      return `${error.data.owner} owns this object. Only the owner, or an agent that manages the owner's scope, can hand it over.`;
    case "AGENT_ARCHIVED":
      return "The agent is archived.";
    case "OTHER_SCOPE":
      return "Objects can be handed over only to an agent in the owner's scope.";
    case "OTHER_INTEGRATION":
      return "The new owner uses a different integration of this kind, so events would not reach it through this one.";
    case "INVALID_REF":
      return `That is not a ${error.data.kind} object reference, so events would never match it. Write it in the form ${error.data.example}.`;
  }
}

export function createObjectsExtension(deps: Deps): Extension {
  const claimObject = defineTool({
    name: "claim_object",
    description:
      "Become the owner of an external object: a PR you opened with gh, a page you created another way, or a container such as a repository (owner/repo), a Notion database (database:<id>), or with kind gmail a Gmail thread (gmail:<connection id>/thread/<thread id>) or mailbox (gmail:<connection id>). Events on an object you own wake you, and so do events inside a container you own that no nearer owner has. With scope, the scope owns it instead: its events wake the scope's current default agent; only agents that manage the scope can do this. Integration tools record ownership themselves, so claim only what you created outside them. You cannot claim an object another active agent or a scope you do not manage owns.",
    parameters: Type.Object({
      ...ObjectRefSchema.properties,
      scope: Type.Optional(
        Type.String({
          description:
            "The slug of a scope you manage, to make the scope the owner instead of you.",
        }),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await sessionAgent(deps.agents, api, context);
      if (agent === undefined) {
        return failure("This session is not an agent's desk.");
      }
      const claimed = await deps.integrations.claim(
        agent,
        args.kind,
        args.object,
        args.scope,
      );
      return claimed.isOk()
        ? json(claimed.value)
        : failure(objectErrorMessage(claimed.error));
    },
  });

  const handOverObject = defineTool({
    name: "hand_over_object",
    description:
      "Hand an external object you own, or one owned by a scope you manage, over to another agent in the owner's scope. Its later events wake that agent.",
    parameters: Type.Object({
      ...ObjectRefSchema.properties,
      agent: Type.String({
        description: "The address of the new owner, for example #9a058e.",
      }),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const caller = await sessionAgent(deps.agents, api, context);
      if (caller === undefined) {
        return failure("This session is not an agent's desk.");
      }
      const target = await deps.agents.resolve(args.agent);
      if (target.isErr()) {
        return failure(
          "No agent has that address. Use list_agents to find the agent.",
        );
      }
      const handed = await deps.integrations.handOver(
        caller,
        args.kind,
        args.object,
        target.value,
      );
      return handed.isOk()
        ? json({ ...handed.value, owner: `#${target.value.address}` })
        : failure(objectErrorMessage(handed.error));
    },
  });

  const listObjects = defineTool({
    name: "list_objects",
    description:
      "List the external objects you own and those owned by your scope or a scope above it, newest first. Objects of a scope name it in scope.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const agent = await sessionAgent(deps.agents, api, context);
      if (agent === undefined) {
        return failure("This session is not an agent's desk.");
      }
      return json(await deps.integrations.ownedBy(agent));
    },
  });

  const listPeople = defineTool({
    name: "list_people",
    description:
      "List the people of Settings > Integrations > People: each person's name and their accounts in outside services, such as their Notion user ID. Use an ID to mention the person, for example <@id> in notion_comment.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async () => {
      const people = new Map<
        string,
        {
          name: string;
          accounts: { kind: string; id: string; handle?: string }[];
        }
      >();
      for (const identity of await deps.integrations.identities()) {
        const person = people.get(identity.user.id) ?? {
          name: identity.user.name,
          accounts: [],
        };
        person.accounts.push({
          kind: identity.kind,
          id: identity.externalUserId,
          ...(identity.handle === null ? {} : { handle: identity.handle }),
        });
        people.set(identity.user.id, person);
      }
      return json([...people.values()]);
    },
  });

  return defineExtension({
    name: "integration-objects",
    tools: [claimObject, handOverObject, listObjects, listPeople],
  });
}
