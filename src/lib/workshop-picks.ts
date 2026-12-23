/**
 * "Latest from the workshop" on the home page: one recent piece from each category, in an order
 * that changes once a day. Everyone sees the same picks on the same day (Tanzania time), so the
 * server-rendered page and the browser agree.
 */

type Pickable = { id: string; created_at: string; category_id?: string | null };

/** How many of each category's newest uploads take turns being shown. */
export const RECENT_PER_CATEGORY = 3;

/** Today's date in Tanzania as YYYY-MM-DD. */
export function tanzaniaDay(now: Date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(now);
}

/** Small, stable pseudo-random generator: the same day always gives the same sequence. */
function seededRandom(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], random: () => number) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Up to `count` products, never two from the same category, picked for `day`. */
export function workshopPicks<T extends Pickable>(products: T[], count: number, day: string = tanzaniaDay()): T[] {
  const byCategory = new Map<string, T[]>();
  const newestFirst = [...products].sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const product of newestFirst) {
    const key = product.category_id ?? "none";
    const pool = byCategory.get(key) ?? [];
    if (pool.length < RECENT_PER_CATEGORY) pool.push(product);
    byCategory.set(key, pool);
  }
  const random = seededRandom(day);
  const picks = [...byCategory.keys()]
    .sort()
    .map((key) => {
      const pool = byCategory.get(key) ?? [];
      return pool[Math.floor(random() * pool.length)] as T;
    });
  return shuffled(picks, random).slice(0, count);
}
