"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

type Restaurant = { id: string; name: string; city: string; cuisine: string; rating: number; price_band: number; open_now: boolean; eta_minutes: number | null };
type Dish = { id: string; name: string; price: number; veg_type: string; allergens: string[]; allowed: boolean };
const ICON: Record<string, string> = { "South Indian": "🥞", Chinese: "🥡", Biryani: "🍛", "Street Food": "🌮", Healthy: "🥗", Desserts: "🍨", "North Indian": "🫓", Seafood: "🦐" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error.message);
  return data as T;
}

export default function Restaurants() {
  const [list, setList] = useState<Restaurant[] | null>(null);
  const [cuisine, setCuisine] = useState("");
  const [q, setQ] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [menu, setMenu] = useState<{ restaurant: Restaurant; dishes: Dish[] } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const fail = (err: Error) => setError(err.message);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ ...(cuisine && { cuisine }), ...(q.trim() && { q: q.trim() }), ...(openOnly && { open_now: "true" }) });
      setError("");
      api<{ restaurants: Restaurant[] }>(`/api/restaurants?${params}`).then((d) => !stale && setList(d.restaurants)).catch((e) => { if (!stale) { fail(e); setList([]); } });
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [cuisine, q, openOnly]);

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
      <input aria-label="Search" placeholder="Search dishes or restaurants" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} />
      <div className="row">
        {["", ...Object.keys(ICON)].map((c) => <button key={c} className="chip" aria-pressed={cuisine === c} onClick={() => setCuisine(c)}>{c ? `${ICON[c]} ${c}` : "All"}</button>)}
        <button className="chip" aria-pressed={openOnly} onClick={() => setOpenOnly(!openOnly)}>Open now</button>
      </div>
      {messages}
      {list && !list.length && !error && <p className="card muted">Nothing matches. Try another filter, or check your city and diet in <Link href="/account">your profile</Link>.</p>}
      <div className="grid">
        {!list ? [1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="skeleton" />) : list.map((r) => (
          <article key={r.id} className="card stack lift">
            <div className="tile" aria-hidden>{ICON[r.cuisine] ?? "🍽️"}</div>
            <h3>{r.name}</h3>
            <p className="muted">★ {r.rating} · {r.cuisine} · {"₹".repeat(r.price_band)}{r.eta_minutes !== null && ` · ${r.eta_minutes} min`}</p>
            <p className="muted">{r.city} · {r.open_now ? "Open now" : "Closed now"}</p>
            <button className="secondary" onClick={() => open(r.id)}>View menu</button>
          </article>
        ))}
      </div>
    </div>
  );
}
