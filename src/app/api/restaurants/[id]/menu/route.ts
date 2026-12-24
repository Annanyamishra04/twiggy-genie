import { handle, query } from "@/commerce/http";
import { menuSchema, restaurantId } from "@/commerce/schemas";
import * as commerce from "@/commerce/service";

export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  handle(request, async ({ store, userId, now }) =>
    commerce.getMenu(store, userId, restaurantId.parse((await params).id), menuSchema.parse(query(request)).only_allowed ?? false, now),
  );
