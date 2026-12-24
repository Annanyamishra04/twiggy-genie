import { handle, jsonBody } from "@/commerce/http";
import { profileSchema } from "@/commerce/schemas";

export const GET = (request: Request) => handle(request, ({ store, userId }) => store.getProfile(userId));

export const PUT = (request: Request) =>
  handle(request, async ({ store, userId }) => {
    const profile = profileSchema.parse(await jsonBody(request));
    await store.saveProfile(userId, profile);
    return profile;
  });
