import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;

export class CredentialUnreadableError extends Error {
  constructor(options?: ErrorOptions) {
    super("The stored credential cannot be decrypted", options);
    this.name = "CredentialUnreadableError";
  }
}

export class CredentialCipher {
  readonly #key: Buffer;

  constructor(secret: string | Buffer, info = "model-credentials") {
    this.#key = Buffer.from(
      hkdfSync("sha256", secret, Buffer.alloc(0), info, 32),
    );
  }

  encrypt(plaintext: string, context: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.#key, iv);
    cipher.setAAD(Buffer.from(context));
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    return [
      VERSION,
      iv.toString("base64url"),
      ciphertext.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
    ].join(".");
  }

  decrypt(sealed: string, context: string): string {
    const [version, iv, ciphertext, tag] = sealed.split(".");
    if (
      version !== VERSION ||
      iv === undefined ||
      ciphertext === undefined ||
      tag === undefined
    ) {
      throw new CredentialUnreadableError();
    }
    try {
      const decipher = createDecipheriv(
        ALGORITHM,
        this.#key,
        Buffer.from(iv, "base64url"),
      );
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertext, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    } catch (error) {
      throw new CredentialUnreadableError({ cause: error });
    }
  }
}
