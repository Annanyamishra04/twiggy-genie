/**
 * All database access for commerce. Uses the service-role client, which bypasses row level security,
 * so every per-user query here filters by user_id explicitly.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DishRecord, RestaurantRecord } from "@/domain/dataset";
import type { z } from "zod";
import type { addressSchema, constraintsSchema, Profile } from "./schemas";

/** Restaurant as the server exposes it. Descriptions are deliberately never loaded. */
export type Restaurant = Omit<RestaurantRecord, "description">;
export type Dish = DishRecord;
export type CartConstraints = z.infer<typeof constraintsSchema>;
export type Address = z.output<typeof addressSchema> & { id: string };

export interface CartRow {
  version: number;
  restaurant_id: string | null;
  constraints: CartConstraints;
  items: { dish_id: string; quantity: number }[];
}

export interface PreviewRow {
  user_id: string;
  cart_id: string;
  cart_version: number;
  snapshot: unknown;
  total: number;
  token_hash: string;
  expires_at: string;
}

export interface StoredPreview {
  id: string;
  cart_id: string;
  cart_version: number;
  total: number;
  approvals: number;
  expires_at: string;
  consumed_at: string | null;
  rejected_at: string | null;
  snapshot: {
    restaurant: { name: string };
    items: { name: string; quantity: number }[];
    address: Address;
    eta_minutes: number;
  };
}

export interface OrderRow {
  id: string;
  restaurant_id: string;
  total: number;
  eta_minutes: number;
  placed_at: string;
  cancelled_at: string | null;
  restaurants: { name: string };
  order_items: { dish_id: string; name: string; unit_price: number; quantity: number; dishes: { prep_minutes: number } }[];
}

const ORDER_COLUMNS =
  "id,restaurant_id,total,eta_minutes,placed_at,cancelled_at,restaurants(name),order_items(dish_id,name,unit_price,quantity,dishes(prep_minutes))";
const RESTAURANT_COLUMNS = "id,name,city,cuisine,lat,lng,rating,open_hours,is_open,price_band";
const ADDRESS_COLUMNS = "id,label,line,city,lat,lng,is_default";
/** Supabase returns at most 1000 rows per request by default. */
const PAGE = 1000;

function unwrap<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(`Database error: ${res.error.message}`);
  return res.data;
}

export class CommerceStore {
  constructor(private readonly db: SupabaseClient) {}

  async getProfile(userId: string): Promise<Profile> {
    const row = unwrap(await this.db.from("profiles").select("diet,allergens,city,budget").eq("user_id", userId).maybeSingle());
    return (row as Profile | null) ?? { diet: null, allergens: [], city: null, budget: null };
  }

  async saveProfile(userId: string, profile: Profile): Promise<void> {
    unwrap(await this.db.from("profiles").upsert({ user_id: userId, ...profile }));
  }

  async listRestaurants(city: string | null): Promise<Restaurant[]> {
    let q = this.db.from("restaurants").select(RESTAURANT_COLUMNS).order("id");
    if (city) q = q.eq("city", city);
    return unwrap(await q) as unknown as Restaurant[];
  }

  async getRestaurant(id: string): Promise<Restaurant | null> {
    const row = unwrap(await this.db.from("restaurants").select(RESTAURANT_COLUMNS).eq("id", id).maybeSingle());
    return row as unknown as Restaurant | null;
  }

  async dishesByRestaurants(ids: string[]): Promise<Dish[]> {
    const out: Dish[] = [];
    if (!ids.length) return out;
    for (let from = 0; ; from += PAGE) {
      const rows = unwrap(
        await this.db.from("dishes").select("*").in("restaurant_id", ids).order("id").range(from, from + PAGE - 1),
      ) as Dish[];
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }

  async dishesByIds(ids: string[]): Promise<Dish[]> {
    if (!ids.length) return [];
    return unwrap(await this.db.from("dishes").select("*").in("id", ids)) as Dish[];
  }

  async getCart(userId: string): Promise<CartRow & { id: string | null }> {
    // One request, so the version and items come from the same snapshot.
    const row = unwrap(
      await this.db.from("carts").select("id,version,restaurant_id,constraints,cart_items(dish_id,quantity)").eq("user_id", userId).maybeSingle(),
    ) as (Omit<CartRow, "items"> & { id: string; cart_items: CartRow["items"] }) | null;
    if (!row) return { id: null, version: 1, restaurant_id: null, constraints: {}, items: [] };
    const { cart_items, ...cart } = row;
    return { ...cart, items: [...cart_items].sort((a, b) => a.dish_id.localeCompare(b.dish_id)) };
  }

  /** Returns false if the cart changed since `expected.version` was read. */
  async saveCart(userId: string, next: CartRow): Promise<boolean> {
    const version = unwrap(
      await this.db.rpc("commerce_save_cart", {
        p_user_id: userId,
        p_expected_version: next.version,
        p_restaurant_id: next.restaurant_id,
        p_constraints: next.constraints,
        p_items: next.items,
      }),
    );
    return version !== null;
  }

  async listAddresses(userId: string): Promise<Address[]> {
    return unwrap(await this.db.from("addresses").select(ADDRESS_COLUMNS).eq("user_id", userId).order("created_at")) as Address[];
  }

  async addAddress(userId: string, address: Omit<Address, "id">): Promise<Address> {
    // The database allows one default per user, so clear the old one first.
    if (address.is_default) unwrap(await this.db.from("addresses").update({ is_default: false }).eq("user_id", userId));
    return unwrap(await this.db.from("addresses").insert({ ...address, user_id: userId }).select(ADDRESS_COLUMNS).single()) as Address;
  }

  async insertPreview(row: PreviewRow): Promise<string> {
    return (unwrap(await this.db.from("order_previews").insert(row).select("id").single()) as { id: string }).id;
  }

  async findPreview(userId: string, tokenHash: string): Promise<StoredPreview | null> {
    const row = unwrap(
      await this.db
        .from("order_previews")
        .select("id,cart_id,cart_version,total,approvals,expires_at,consumed_at,rejected_at,snapshot")
        .eq("user_id", userId)
        .eq("token_hash", tokenHash)
        .maybeSingle(),
    );
    return row as StoredPreview | null;
  }

  /** Changes an unused preview of this user. Returns false if none matched. */
  private async updateOpenPreview(userId: string, previewId: string, patch: object, secondHash?: string): Promise<boolean> {
    let q = this.db.from("order_previews").update(patch).eq("id", previewId).eq("user_id", userId).is("consumed_at", null);
    if (secondHash) q = q.eq("second_token_hash", secondHash);
    return (unwrap(await q.select("id")) as unknown[]).length === 1;
  }

  recordApprovals(userId: string, previewId: string, approvals: 1 | 2) {
    return this.updateOpenPreview(userId, previewId, { approvals });
  }

  /** Replaces any earlier second id, so only the newest one works. */
  setSecondConfirmation(userId: string, previewId: string, hash: string) {
    return this.updateOpenPreview(userId, previewId, { second_token_hash: hash });
  }

  redeemSecondConfirmation(userId: string, previewId: string, hash: string) {
    return this.updateOpenPreview(userId, previewId, { approvals: 2 }, hash);
  }

  rejectPreview(userId: string, previewId: string, now: Date) {
    return this.updateOpenPreview(userId, previewId, { rejected_at: now.toISOString(), consumed_at: now.toISOString() });
  }

  async placeOrder(userId: string, previewId: string, profile: Profile, approvalAbove: number, now: Date) {
    return unwrap(
      await this.db.rpc("commerce_place_order", {
        p_user_id: userId,
        p_preview_id: previewId,
        p_profile: profile,
        p_approval_above: approvalAbove,
        p_now: now.toISOString(),
      }),
    ) as { code: string; order_id?: string };
  }

  async orderIdForPreview(userId: string, previewId: string): Promise<string | null> {
    const row = unwrap(await this.db.from("orders").select("id").eq("user_id", userId).eq("preview_id", previewId).maybeSingle());
    return (row as { id: string } | null)?.id ?? null;
  }

  /** The given order, or the most recent one. Always scoped to the user. */
  async getOrder(userId: string, orderId?: string): Promise<OrderRow | null> {
    let q = this.db.from("orders").select(ORDER_COLUMNS).eq("user_id", userId);
    if (orderId) q = q.eq("id", orderId);
    const row = unwrap(await q.order("placed_at", { ascending: false }).limit(1).maybeSingle());
    return row as unknown as OrderRow | null;
  }

  /** Returns false if the order was already cancelled or is not the user's. */
  async cancelOrder(userId: string, orderId: string, now: Date): Promise<boolean> {
    const rows = unwrap(
      await this.db
        .from("orders")
        .update({ cancelled_at: now.toISOString() })
        .eq("id", orderId)
        .eq("user_id", userId)
        .is("cancelled_at", null)
        .select("id"),
    ) as unknown[];
    return rows.length === 1;
  }

  // --- personal API tokens (only hashes are stored) ----------------------------------------

  async insertApiToken(userId: string, name: string, tokenHash: string, createdAt: Date, expiresAt: Date): Promise<void> {
    unwrap(
      await this.db.from("api_tokens").insert({
        user_id: userId,
        name,
        token_hash: tokenHash,
        created_at: createdAt.toISOString(),
        expires_at: expiresAt.toISOString(),
      }),
    );
  }

  /** The owner of a live (not expired, not revoked) token, recording the use. Otherwise null. */
  async useApiToken(tokenHash: string, now: Date): Promise<string | null> {
    const rows = unwrap(
      await this.db
        .from("api_tokens")
        .update({ last_used_at: now.toISOString() })
        .eq("token_hash", tokenHash)
        .is("revoked_at", null)
        .gt("expires_at", now.toISOString())
        .select("user_id"),
    ) as { user_id: string }[];
    return rows[0]?.user_id ?? null;
  }

  async countApiTokensSince(name: string, since: Date): Promise<number> {
    const res = await this.db.from("api_tokens").select("id", { count: "exact", head: true }).eq("name", name).gt("created_at", since.toISOString());
    if (res.error) throw new Error(`Database error: ${res.error.message}`);
    return res.count ?? 0;
  }
}
