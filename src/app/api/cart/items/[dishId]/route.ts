import { handle, jsonBody } from "@/commerce/http";
import { updateItemSchema } from "@/commerce/schemas";
import * as commerce from "@/commerce/service";

type Params = { params: Promise<{ dishId: string }> };

export const PATCH = (request: Request, { params }: Params) =>
  handle(request, async ({ store, userId, now }) => {
    const { quantity } = updateItemSchema.parse(await jsonBody(request));
    return commerce.updateItem(store, userId, (await params).dishId, quantity, now);
  });

export const DELETE = (request: Request, { params }: Params) =>
  handle(request, async ({ store, userId, now }) => commerce.removeItem(store, userId, (await params).dishId, now));
