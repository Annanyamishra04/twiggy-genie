import { createHash } from "node:crypto";

/** For high-entropy random secrets only (API tokens, confirmation ids), never passwords. */
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
