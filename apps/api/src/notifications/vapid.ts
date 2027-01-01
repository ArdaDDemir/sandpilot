import { createECDH, hkdfSync } from "node:crypto";

export type VapidKeys = {
  privateKey: string;
  publicKey: string;
};

// The order of the P-256 group. Private keys are between 1 and this number minus 1.
const groupOrder = BigInt(
  "0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"
);

/**
 * Push services identify this installation by a key pair. It is derived from AUTH_SECRET,
 * so there is nothing to set up or store. Changing AUTH_SECRET changes the pair, and the
 * dashboard then subscribes again on the next visit.
 */
export const deriveVapidKeys = (authSecret: string): VapidKeys => {
  // 16 bytes more than the key keep the distribution even after the modulo.
  const seed = Buffer.from(
    hkdfSync("sha256", authSecret, "", "sandpilot-web-push-vapid", 48)
  );
  const scalar = (BigInt(`0x${seed.toString("hex")}`) % (groupOrder - 1n)) + 1n;
  const privateKey = Buffer.from(scalar.toString(16).padStart(64, "0"), "hex");
  const ecdh = createECDH("prime256v1");

  ecdh.setPrivateKey(privateKey);

  return {
    privateKey: privateKey.toString("base64url"),
    publicKey: ecdh.getPublicKey("base64url")
  };
};
