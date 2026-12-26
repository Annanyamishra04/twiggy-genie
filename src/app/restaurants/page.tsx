"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { filterCatalogue, type CatalogueEntry } from "@/domain/catalogue";
import { CITIES } from "@/domain/constants";

type Restaurant = { id: string; name: string; cuisine: string; rating: number; open_now: boolean };
type Dish = { id: string; name: string; price: number; veg_type: string; allergens: string[]; allowed: boolean };
const ICON: Record<string, string> = { "South Indian": "🥞", Chinese: "🥡", Biryani: "🍛", "Street Food": "🌮", Healthy: "🥗", Desserts: "🍨", "North Indian": "🫓", Seafood: "🦐" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error.message);
  return data as T;
}

export default function Restaurants() {
  const [all, setAll] = useState<CatalogueEntry[] | null>(null);
  const [city, setCity] = useState("");
  const [shown, setShown] = useState(24);
  const [cuisine, setCuisine] = useState("");
  const [q, setQ] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [menu, setMenu] = useState<{ restaurant: Restaurant; dishes: Dish[] } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const fail = (err: Error) => setError(err.message);

  useEffect(() => {
    api<{ restaurants: CatalogueEntry[] }>("/api/catalogue").then((d) => setAll(d.restaurants)).catch((e) => { fail(e); setAll([]); });
  }, []);
  const list = all && filterCatalogue(all, { city, cuisine, q, openOnly });
  // A new filter starts again from the first page.
  const filter = <T,>(set: (value: T) => void) => (value: T) => { set(value); setShown(24); };

  const open = (id: string) => { setNote(""); setError(""); api<{ restaurant: Restaurant; dishes: Dish[] }>(`/api/restaurants/${id}/menu`).then((m) => { setMenu(m); scrollTo(0, 0); }).catch(fail); };
  const add = (dish: Dish) => { setNote(""); setError(""); api("/api/cart/items", { method: "POST", body: JSON.stringify({ dish_id: dish.id }) }).then(() => setNote(`Added ${dish.name}.`)).catch(fail); };
  const clear = () => api("/api/cart", { method: "DELETE" }).then(() => { setError(""); setNote("Cart cleared."); }).catch(fail);

  const messages = <>
    {note && <p className="notice" role="status">{note} <Link href="/chat">View cart and order →</Link></p>}
    {error && <p className="error" role="alert">{error} <button className="chip" onClick={clear}>Clear cart</button></p>}
  </>;

  if (menu) return (
    <div className="stack">
      <div className="row"><button className="secondary" onClick={() => setMenu(null)}>← All restaurants</button></div>
      <h1>{menu.restaurant.name}</h1>
      <p className="muted">{menu.restaurant.cuisine} · ★ {menu.restaurant.rating} · {menu.restaurant.open_now ? "Open now" : "Closed now"}</p>
      {messages}
      <div className="grid">
        {menu.dishes.map((d) => (
          <div key={d.id} className="card stack lift">
            <span><span className={`badge ${d.veg_type === "veg" ? "veg" : ""}`}>{d.veg_type}</span></span>
            <h3>{d.name}</h3>
            <p className="muted">{d.allergens.length ? `Contains ${d.allergens.join(", ")}` : "No listed allergens"}</p>
            <div className="line"><strong>₹{d.price}</strong><button disabled={!d.allowed} onClick={() => add(d)}>{d.allowed ? "Add" : "Not for you"}</button></div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="stack">
      <h1>Discover</h1>
      <input aria-label="Search" placeholder="Search dishes or restaurants" value={q} maxLength={80} onChange={(e) => filter(setQ)(e.target.value)} />
      <label>City
        <select value={city} onChange={(e) => filter(setCity)(e.target.value)}>
          <option value="">All Cities</option>
          {CITIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      <div className="row">
        {["", ...Object.keys(ICON)].map((c) => <button key={c} className="chip" aria-pressed={cuisine === c} onClick={() => filter(setCuisine)(c)}>{c ? `${ICON[c]} ${c}` : "All"}</button>)}
        <button className="chip" aria-pressed={openOnly} onClick={() => filter(setOpenOnly)(!openOnly)}>Open now</button>
      </div>
      {messages}
      {list && !list.length && !error && <p className="card muted">Nothing matches. Try another city, cuisine or search.</p>}
      {list && <p className="muted" role="status">Showing {Math.min(shown, list.length)} of {list.length} restaurants</p>}
      <div className="grid">
        {!list ? [1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="skeleton" />) : list.slice(0, shown).map((r) => (
          <article key={r.id} className="card stack lift">
            <div className="tile" aria-hidden>{ICON[r.cuisine] ?? "🍽️"}</div>
            <h3>{r.name}</h3>
            <p className="muted">★ {r.rating} · {r.cuisine} · {"₹".repeat(r.price_band)}{r.eta_minutes !== null && ` · ${r.eta_minutes} min`}</p>
            <p className="row muted">{r.city} <span className={`badge ${r.open_now ? "veg" : ""}`}>{r.open_now ? "Open" : "Closed"}</span></p>
            <button className="secondary" onClick={() => open(r.id)}>View menu</button>
          </article>
        ))}
      </div>
      {list && shown < list.length && <div className="row"><button className="secondary" onClick={() => setShown(shown + 24)}>Load more</button></div>}
    </div>
  );
}
