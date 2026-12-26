/** Filtering for the Discover page. Browsing only: no diet, allergen or budget filter is applied here. */
export interface CatalogueEntry {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  price_band: number;
  open_now: boolean;
  eta_minutes: number | null;
  dish_names: string[];
}
export interface CatalogueFilter { city: string; cuisine: string; q: string; openOnly: boolean }

export function filterCatalogue(all: CatalogueEntry[], f: CatalogueFilter): CatalogueEntry[] {
  const q = f.q.trim().toLowerCase();
  return all.filter(
    (r) =>
      (!f.city || r.city === f.city) &&
      (!f.cuisine || r.cuisine === f.cuisine) &&
      (!f.openOnly || r.open_now) &&
      (!q || r.name.toLowerCase().includes(q) || r.dish_names.some((d) => d.toLowerCase().includes(q))),
  );
}
