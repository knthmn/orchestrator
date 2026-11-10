import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const FILE_NAME = "model-provider-device-id";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

async function readId(path: string): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
  const id = text.trim();
  if (!UUID_PATTERN.test(id)) {
    throw new Error(`${path} does not contain an installation UUID`);
  }
  return id.toLowerCase();
}

export async function installationId(dataDir: string): Promise<string> {
  const path = join(dataDir, FILE_NAME);
  const existing = await readId(path);
  if (existing !== undefined) return existing;

  await mkdir(dataDir, { recursive: true });
  const id = randomUUID();
  const draft = `${path}.${id}.tmp`;
  await writeFile(draft, `${id}\n`, { flag: "wx", mode: 0o600 });
  try {
    await link(draft, path);
    return id;
  } catch (error) {
    if (!hasCode(error, "EEXIST")) throw error;
  } finally {
    await rm(draft, { force: true });
  }
  const winner = await readId(path);
  if (winner === undefined) {
    throw new Error(`${path} disappeared while it was created`);
  }
  return winner;
}
