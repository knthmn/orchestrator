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
    add(message: FakeMessage) {
      messages.set(message.id, message);
    },
  };
}

export type FakeGmail = ReturnType<typeof startFakeGmail>;
