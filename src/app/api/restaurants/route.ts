import { handle, query } from "@/commerce/http";
import { searchSchema } from "@/commerce/schemas";
import * as commerce from "@/commerce/service";

export const GET = (request: Request) =>
  handle(request, ({ store, userId, now }) => commerce.searchRestaurants(store, userId, searchSchema.parse(query(request)), now));
