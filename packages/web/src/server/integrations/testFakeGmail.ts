import { GMAIL_API } from "./gmail";

type FakeMessage = {
  id: string;
  threadId: string;
  labelIds: string[];
  headers: Record<string, string>;
  body: string;
  html?: boolean;
  attachments?: { name: string; size: number }[];
};

const SYSTEM_LABELS = ["INBOX", "UNREAD", "STARRED", "TRASH", "SENT"];

function encode(text: string): string {
  return Buffer.from(text).toString("base64url");
}

export function startFakeGmail(
  tokenFor: (token: string) => string | undefined,
) {
  const labels = [
    ...SYSTEM_LABELS.map((id) => ({ id, name: id, type: "system" })),
    { id: "Label_1", name: "Invoices", type: "user" },
  ];
  const messages = new Map<string, FakeMessage>();
  const sent: { account: string; raw: string; threadId?: string }[] = [];
  const calls: string[] = [];
  const failures: { status: number; body: object }[] = [];
  const history: { id: number; messageId: string }[] = [];
  const watches: { account: string; body: object }[] = [];
  const stops: string[] = [];
  const state = {
    historyId: 1000,
    expiredBelow: 0,
    pageSize: 500,
    watchFailure: undefined as { status: number; body: object } | undefined,
    unreadable: false,
  };

  function json(status: number, body: object) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  function resource(message: FakeMessage, format: string) {
    const headers = Object.entries(message.headers).map(([name, value]) => ({
      name,
      value,
    }));
    return {
      id: message.id,
      threadId: message.threadId,
      labelIds: message.labelIds,
      snippet: message.body.slice(0, 40),
      ...(format === "minimal"
        ? {}
        : {
            payload: {
              mimeType: "multipart/mixed",
              headers,
              parts:
                format === "metadata"
                  ? []
                  : [
                      {
                        mimeType: message.html ? "text/html" : "text/plain",
                        body: { data: encode(message.body) },
                      },
                      ...(message.attachments ?? []).map((item) => ({
                        mimeType: "application/octet-stream",
                        filename: item.name,
                        body: { size: item.size, attachmentId: "a" },
                      })),
                    ],
            },
          }),
    };
  }

  function modify(
    message: FakeMessage,
    change: { addLabelIds?: string[]; removeLabelIds?: string[] },
  ) {
    message.labelIds = [
      ...new Set([...message.labelIds, ...(change.addLabelIds ?? [])]),
    ].filter((id) => !(change.removeLabelIds ?? []).includes(id));
  }

  async function handle(request: Request): Promise<Response> {
    if (!request.url.startsWith(GMAIL_API))
      return new Response("", { status: 404 });
    const url = new URL(request.url);
    const path = url.pathname.replace(new URL(GMAIL_API).pathname, "");
    calls.push(`${request.method} ${path}`);
    const account = tokenFor(
      request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "",
    );
    if (account === undefined)
      return json(401, { error: { status: "UNAUTHENTICATED" } });
    const failure = failures.shift();
    if (failure) return json(failure.status, failure.body);
    const format = url.searchParams.get("format") ?? "full";
    if (state.unreadable && path.startsWith("/messages/"))
      return json(503, { error: { message: "Unavailable" } });
    if (path === "/watch") {
      if (state.watchFailure)
        return json(state.watchFailure.status, state.watchFailure.body);
      watches.push({ account, body: (await request.json()) as object });
      return json(200, {
        historyId: String(state.historyId),
        expiration: String(Date.now() + 7 * 24 * 60 * 60_000),
      });
    }
    if (path === "/stop") {
      stops.push(account);
      return new Response(null, { status: 204 });
    }
    if (path === "/profile")
      return json(200, {
        emailAddress: account,
        historyId: String(state.historyId),
      });
    if (path === "/history") {
      const start = Number(url.searchParams.get("startHistoryId"));
      if (start < state.expiredBelow)
        return json(404, {
          error: { message: "Requested entity was not found." },
        });
      const offset = Number(url.searchParams.get("pageToken") ?? "0");
      const after = history.filter((entry) => entry.id > start);
      const page = after.slice(offset, offset + state.pageSize);
      const more = offset + state.pageSize < after.length;
      return json(200, {
        history: page.map((entry) => {
          const message = messages.get(entry.messageId);
          return {
            id: String(entry.id),
            messagesAdded: [
              {
                message: {
                  id: entry.messageId,
                  threadId: message?.threadId ?? entry.messageId,
                  labelIds: message?.labelIds ?? [],
                },
              },
            ],
          };
        }),
        historyId: String(state.historyId),
        ...(more ? { nextPageToken: String(offset + state.pageSize) } : {}),
      });
    }
    if (path === "/labels") return json(200, { labels });
    if (path === "/messages" && request.method === "GET") {
      const query = url.searchParams.get("q") ?? "";
      const found = [...messages.values()].filter(
        (message) =>
          query === "" ||
          Object.values(message.headers).some((value) => value.includes(query)),
      );
      return json(200, {
        messages: found.map(({ id, threadId }) => ({ id, threadId })),
      });
    }
    if (path === "/messages/send") {
      const body = (await request.json()) as { raw: string; threadId?: string };
      sent.push({ account, ...body });
      return json(200, {
        id: `sent-${String(sent.length)}`,
        threadId: body.threadId ?? `thread-sent-${String(sent.length)}`,
      });
    }
    if (path === "/messages/batchModify") {
      const body = (await request.json()) as {
        ids: string[];
        addLabelIds?: string[];
        removeLabelIds?: string[];
      };
      for (const id of body.ids) {
        const message = messages.get(id);
        if (message) modify(message, body);
      }
      return new Response(null, { status: 204 });
    }
    const thread = /^\/threads\/([^/]+)(\/modify)?$/.exec(path);
    if (thread) {
      const id = decodeURIComponent(thread[1] ?? "");
      const inThread = [...messages.values()].filter(
        (message) => message.threadId === id,
      );
      if (inThread.length === 0)
        return json(404, { error: { message: "Not Found" } });
      if (thread[2] !== undefined) {
        const body = (await request.json()) as {
          addLabelIds?: string[];
          removeLabelIds?: string[];
        };
        for (const message of inThread) modify(message, body);
      }
      return json(200, {
        id,
        messages: inThread.map((message) => resource(message, format)),
      });
    }
    const single = /^\/messages\/([^/]+)$/.exec(path);
    if (single) {
      const message = messages.get(decodeURIComponent(single[1] ?? ""));
      return message
        ? json(200, resource(message, format))
        : json(404, { error: { message: "Not Found" } });
    }
    return json(404, { error: { message: "Not Found" } });
  }

  return {
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      handle(new Request(input, init)),
    messages,
    sent,
    calls,
    failures,
    history,
    watches,
    stops,
    state,
    add(message: FakeMessage) {
      messages.set(message.id, message);
    },
    receive(message: FakeMessage) {
      messages.set(message.id, message);
      state.historyId += 1;
      history.push({ id: state.historyId, messageId: message.id });
      return String(state.historyId);
    },
  };
}

export type FakeGmail = ReturnType<typeof startFakeGmail>;
