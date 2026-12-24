import { handle, jsonBody } from "@/commerce/http";
import { previewSchema } from "@/commerce/schemas";
import * as commerce from "@/commerce/service";

export const POST = (request: Request) =>
  handle(request, async ({ store, userId, now }) => {
    const { address_id } = previewSchema.parse(await jsonBody(request));
    return commerce.previewOrder(store, userId, address_id, now);
  });
