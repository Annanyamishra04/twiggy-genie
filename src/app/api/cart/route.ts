import { handle } from "@/commerce/http";
import * as commerce from "@/commerce/service";

export const GET = (request: Request) => handle(request, ({ store, userId, now }) => commerce.getCart(store, userId, now));
export const DELETE = (request: Request) => handle(request, ({ store, userId, now }) => commerce.clearCart(store, userId, now));
