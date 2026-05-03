import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync
} from "node:crypto";

const encryptionVersion = "v1";
const keySalt = "sandpilot-provider-credentials";

export const encryptProviderCredential = (plaintext: string, secret: string) => {
  const key = scryptSync(secret, keySalt, 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();

  return [
    encryptionVersion,
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url")
  ].join(":");
};

export const decryptProviderCredential = (encryptedBlob: string, secret: string) => {
  const [version, ivValue, tagValue, encryptedValue] = encryptedBlob.split(":");

  if (
    version !== encryptionVersion ||
    !ivValue ||
    !tagValue ||
    !encryptedValue
  ) {
    throw new Error("Unsupported provider credential format");
  }

  const key = scryptSync(secret, keySalt, 32);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivValue, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));

  return Buffer.concat([
    decipher.update(Buffer.from(encryptedValue, "base64url")),
    decipher.final()
  ]).toString("utf8");
};
