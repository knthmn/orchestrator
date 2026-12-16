import { generateKeyPairSync, sign } from "node:crypto";

import { GOOGLE_CERTS_URL } from "./googlePush";

export function startFakeGooglePush() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const kid = "fake-kid-1";
  const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256" };
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return {
    certsFetches: 0,
    fetch(this: { certsFetches: number }, input: string) {
      if (input !== GOOGLE_CERTS_URL) return undefined;
      this.certsFetches += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ keys: [jwk] }), {
          headers: { "content-type": "application/json" },
        }),
      );
    },
    token(claims: Record<string, unknown>, header: object = {}) {
      const now = Math.floor(Date.now() / 1000);
      const head = encode({ alg: "RS256", kid, typ: "JWT", ...header });
      const body = encode({
        iss: "https://accounts.google.com",
        iat: now,
        exp: now + 3600,
        email_verified: true,
        ...claims,
      });
      const signature = sign(
        "RSA-SHA256",
        Buffer.from(`${head}.${body}`),
        privateKey,
      ).toString("base64url");
      return `Bearer ${head}.${body}.${signature}`;
    },
    body(emailAddress: string, historyId: string) {
      return {
        message: {
          data: Buffer.from(
            JSON.stringify({ emailAddress, historyId: Number(historyId) }),
          ).toString("base64"),
          messageId: "pubsub-1",
        },
        subscription: "projects/fake-project/subscriptions/gmail",
      };
    },
  };
}

export type FakeGooglePush = ReturnType<typeof startFakeGooglePush>;
