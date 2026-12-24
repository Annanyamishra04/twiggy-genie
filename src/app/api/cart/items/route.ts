import { handle, jsonBody } from "@/commerce/http";
import { addItemSchema } from "@/commerce/schemas";
import * as commerce from "@/commerce/service";

export const POST = (request: Request) =>
  handle(request, async ({ store, userId, now }) =>
    commerce.addItem(store, userId, addItemSchema.parse(await jsonBody(request)), now),
  );
