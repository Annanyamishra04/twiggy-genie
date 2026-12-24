import { handle, jsonBody } from "@/commerce/http";
import { addressSchema } from "@/commerce/schemas";

export const GET = (request: Request) => handle(request, ({ store, userId }) => store.listAddresses(userId));

export const POST = (request: Request) =>
  handle(request, async ({ store, userId }) => store.addAddress(userId, addressSchema.parse(await jsonBody(request))));
