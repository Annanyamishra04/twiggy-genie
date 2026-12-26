/**
 * Every restaurant, for people browsing. Ordering rules are enforced on the menu, cart and order;
 * the agent and MCP search (searchRestaurants) stay filtered by the user's restrictions.
 */
import type { CatalogueEntry } from "@/domain/catalogue";
import { etaMinutes } from "@/domain/eta";
import { isOpenNow } from "@/domain/hours";
import { location } from "./service";
import type { CommerceStore, Dish } from "./store";

export async function browseRestaurants(store: CommerceStore, userId: string, now: Date) {
  const [restaurants, home] = await Promise.all([store.listRestaurants(null), location(store, userId)]);
  const dishes = await store.dishesByRestaurants(restaurants.map((r) => r.id));
  const menus = new Map<string, Dish[]>();
  for (const d of dishes) menus.set(d.restaurant_id, [...(menus.get(d.restaurant_id) ?? []), d]);
  const entries: CatalogueEntry[] = restaurants.map((r) => {
    const menu = menus.get(r.id) ?? [];
    return {
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating, price_band: r.price_band,
      open_now: isOpenNow(r, now),
      // Only meaningful within the city of the saved address.
      eta_minutes: home && home.city === r.city && menu.length ? Math.min(...menu.map((d) => etaMinutes([d.prep_minutes], r, home))) : null,
      dish_names: menu.map((d) => d.name),
    };
  });
  entries.sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id));
  return { restaurants: entries };
}
