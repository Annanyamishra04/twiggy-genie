import { browseRestaurants } from "@/commerce/catalogue";
import { handle } from "@/commerce/http";

export const GET = (request: Request) => handle(request, ({ store, userId, now }) => browseRestaurants(store, userId, now));
