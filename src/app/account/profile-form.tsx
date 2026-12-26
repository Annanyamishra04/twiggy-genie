"use client";
import Link from "next/link";
import { useState } from "react";
import { ALLERGENS, CITIES, DIETS, type City } from "@/domain/constants";

// Delivery times are estimated from the city centre; the app does not geocode addresses.
const CENTRE: Record<City, [number, number]> = { Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209], Hyderabad: [17.385, 78.4867], Chennai: [13.0827, 80.2707], Pune: [18.5204, 73.8567] };

type Profile = { diet: string | null; allergens: string[] | null; city: string | null; budget: number | null } | null;

export function ProfileForm({ profile }: { profile: Profile }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const city = f.get("city") as City;
    const line = String(f.get("line")).trim();
    const send = async (url: string, method: string, body: object) => {
      const res = await fetch(url, { method, body: JSON.stringify(body) });
      if (!res.ok) throw new Error((await res.json()).error.message);
    };
    setBusy(true);
    setNote("");
    try {
      await send("/api/profile", "PUT", { diet: f.get("diet") || null, allergens: f.getAll("allergens"), city, budget: Number(f.get("budget")) || null });
      if (line) await send("/api/addresses", "POST", { label: "Home", line, city, lat: CENTRE[city][0], lng: CENTRE[city][1], is_default: true });
      setNote("saved");
    } catch (err) {
      setNote((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <form className="card stack" onSubmit={save}>
      <h2>Food profile</h2>
      <label>Diet<select name="diet" defaultValue={profile?.diet ?? ""}><option value="">Not set</option>{DIETS.map((d) => <option key={d}>{d}</option>)}</select></label>
      <div className="row" role="group" aria-label="Allergens to avoid">
        {ALLERGENS.map((a) => <label key={a} className="chip row"><input type="checkbox" name="allergens" value={a} defaultChecked={profile?.allergens?.includes(a)} />{a.replace("_", " ")}</label>)}
      </div>
      <label>City<select name="city" defaultValue={profile?.city ?? CITIES[0]}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
      <label>Budget per order (₹)<input name="budget" type="number" min={1} defaultValue={profile?.budget ?? ""} /></label>
      <label>New delivery address<input name="line" maxLength={300} placeholder="Flat, street, area (leave blank to keep the current one)" /></label>
      <button disabled={busy}>{busy ? "Saving…" : "Save profile"}</button>
      {note === "saved" ? <p role="status" className="notice">Saved. <Link href="/chat">Order with Genie →</Link></p> : note && <p role="alert" className="error">{note}</p>}
    </form>
  );
}
