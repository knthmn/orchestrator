import { Redactor } from "@/server/secrets/Redactor";

const OUTPUT_LIMIT = 50_000;

export function commandOutput() {
  let text = "";
  let truncated = false;
  return {
    push(chunk: string) {
      const room = OUTPUT_LIMIT - text.length;
      if (chunk.length > room) truncated = true;
      text += chunk.slice(0, room);
    },
    finish() {
      return truncated
        ? `Output truncated at 50,000 characters. The output below is incomplete.\n${text}`
        : text;
    },
  };
}

export function githubCommandOutput(token: string) {
  const redactor = new Redactor();
  redactor.add("connection credential", token);
  redactor.add(
    "connection credential",
    Buffer.from(`x-access-token:${token}`).toString("base64"),
  );
  const buffer = commandOutput();
  let failed = false;
  const stream = redactor.stream((chunk) => {
    buffer.push(chunk);
  });
  return {
    push(chunk: string) {
      if (failed) return;
      try {
        stream.push(chunk);
      } catch {
        failed = true;
      }
    },
    finish() {
      if (!failed) {
        try {
          stream.flush();
          return buffer.finish();
        } catch {
          failed = true;
        }
      }
      return "Output withheld because credential redaction failed.";
    },
  };
}
