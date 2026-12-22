import "server-only";
import crypto from "node:crypto";

/**
 * Encryption for small secrets kept in the database (two-step sign-in secrets).
 * AES-256-GCM with a key derived from APP_SECRET. Production refuses to run without a real APP_SECRET,
 * so a database leak alone never reveals the secrets.
 */
function key(): Buffer {
  const secret = process.env.APP_SECRET;
  if (!secret || secret.length < 32) {
    if (process.env.NODE_ENV === "production") throw new Error("APP_SECRET is not set (need 32+ random characters).");
    // Development and tests only: a fixed key so local data keeps working between restarts.
    return crypto.createHash("sha256").update("dev-only-app-secret").digest();
  }
  return crypto.createHash("sha256").update(secret).digest();
}

/** True when stored secrets can be encrypted safely in this environment. */
export function encryptionReady() {
  return process.env.NODE_ENV !== "production" || (process.env.APP_SECRET?.length ?? 0) >= 32;
}

/** Encrypts to "v1.<iv>.<tag>.<ciphertext>" (base64url parts). */
export function seal(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

/** Decrypts a value from `seal`. Returns null if it was tampered with or the key changed. */
export function open(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !body) return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
