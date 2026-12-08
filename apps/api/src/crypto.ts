import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { CardSecret } from "@faka/shared";

export function hashPassphrase(passphrase: string, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(passphrase, salt, 32).toString("hex");
  return { salt, hash };
}

export function checkPassphrase(passphrase: string, salt: string, expected: string) {
  const actual = scryptSync(passphrase, salt, 32);
  const stored = Buffer.from(expected, "hex");
  if (actual.length !== stored.length) return false;
  return timingSafeEqual(actual, stored);
}

export function encryptCard(card: CardSecret, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(card), "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptCard(payload: { ciphertext: string; iv: string; tag: string }, key: Buffer): CardSecret {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(payload.iv, "base64"));
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plaintext) as CardSecret;
}
