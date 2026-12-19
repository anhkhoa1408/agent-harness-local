import { SessionLimits } from "../../application/sessions";
import { contentHash } from "../utils/content-hash";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { SessionCryptoPort } from "../../application/sessions";
export const sessionCrypto: SessionCryptoPort = {
  token: () => randomBytes(SessionLimits.TOKEN_BYTES).toString("hex"),
  hash: contentHash,
  equal: (left, right) =>
    timingSafeEqual(Buffer.from(left), Buffer.from(right)),
};
