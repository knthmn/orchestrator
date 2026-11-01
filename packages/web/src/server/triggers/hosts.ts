import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";

import { Agent, fetch as undiciFetch } from "undici";

import { TriggerHost } from "@/definitions/trigger.defn";

const INTERNAL_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home.arpa",
];

export function checkHost(value: string): string | undefined {
  const parsed = TriggerHost.safeParse(value);
  if (!parsed.success) return undefined;
  const host = parsed.data;
  if (isIP(host) !== 0) return undefined;
  if (!host.includes(".")) return undefined;
  if (host === "localhost") return undefined;
  if (INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return undefined;
  }
  return host;
}

export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPublicIPv4(address);
  if (version === 6) return isPublicIPv6(address);
  return false;
}

function isPublicIPv4(address: string): boolean {
  const [a = 0, b = 0] = address.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a >= 224) return false;
  return true;
}

function hextets(address: string): number[] | undefined {
  let text = address.toLowerCase().split("%")[0] ?? "";
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted?.[1] !== undefined) {
    const [a = 0, b = 0, c = 0, d = 0] = dotted[1].split(".").map(Number);
    text =
      text.slice(0, -dotted[1].length) +
      `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 0) return undefined;
  const parts = [...left, ...Array<string>(missing).fill("0"), ...right];
  const values = parts.map((part) => Number.parseInt(part, 16));
  return values.some((value) => Number.isNaN(value)) ? undefined : values;
}

function embeddedIPv4(high: number, low: number): string {
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
}

function isPublicIPv6(address: string): boolean {
  const parts = hextets(address);
  if (parts === undefined) return false;
  const [p0 = 0, p1 = 0, p2 = 0, p3 = 0, p4 = 0, p5 = 0, p6 = 0, p7 = 0] =
    parts;
  if (parts.every((part) => part === 0)) return false;
  if (p0 === 0 && p1 === 0 && p2 === 0 && p3 === 0 && p4 === 0) {
    if (p5 === 0xffff || p5 === 0) {
      return isPublicIPv4(embeddedIPv4(p6, p7));
    }
  }
  if (p0 === 0x64 && p1 === 0xff9b) return isPublicIPv4(embeddedIPv4(p6, p7));
  if (p0 === 0x2002) return isPublicIPv4(embeddedIPv4(p1, p2));
  if ((p0 & 0xfe00) === 0xfc00) return false;
  if ((p0 & 0xffc0) === 0xfe80) return false;
  if ((p0 & 0xff00) === 0xff00) return false;
  return true;
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

function publicLookup(
  hostname: string,
  options: { all?: boolean | undefined },
  callback: LookupCallback,
) {
  dnsLookup(hostname, { all: true }, (error, addresses) => {
    if (error !== null) {
      callback(error, []);
      return;
    }
    if (
      addresses.length === 0 ||
      addresses.some((entry) => !isPublicAddress(entry.address))
    ) {
      callback(
        Object.assign(
          new Error(
            `fetch to ${hostname} is refused: it resolves to a private or local address.`,
          ),
          { code: "EPRIVATE" },
        ),
        [],
      );
      return;
    }
    if (options.all === true) {
      callback(null, addresses);
      return;
    }
    const [first] = addresses;
    callback(null, first?.address ?? "", first?.family ?? 4);
  });
}

const publicAgent = new Agent({ connect: { lookup: publicLookup } });

export async function publicFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url = input instanceof Request ? input.url : input;
  const response = await undiciFetch(url, {
    ...(init as Parameters<typeof undiciFetch>[1]),
    dispatcher: publicAgent,
  });
  return response as unknown as Response;
}
