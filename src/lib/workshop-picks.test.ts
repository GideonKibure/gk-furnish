import assert from "node:assert/strict";
import test from "node:test";
import { RECENT_PER_CATEGORY, tanzaniaDay, workshopPicks } from "./workshop-picks.ts";

function catalogue() {
  const rows: { id: string; created_at: string; category_id: string }[] = [];
  const cats = { tv: 16, cupboards: 11, beds: 6, custom: 6, chairs: 4 };
  let n = 0;
  for (const [cat, total] of Object.entries(cats)) {
    for (let i = 0; i < total; i++) {
      n++;
      rows.push({ id: `${cat}-${i}`, category_id: cat, created_at: `2026-12-${String((n % 28) + 1).padStart(2, "0")}T0${i % 10}:00:00Z` });
    }
  }
  return rows;
}

test("never shows two pieces from the same category", () => {
  for (const day of ["2026-12-01", "2026-12-02", "2026-12-23", "2027-01-15"]) {
    const picks = workshopPicks(catalogue(), 4, day);
    assert.equal(picks.length, 4);
    assert.equal(new Set(picks.map((p) => p.category_id)).size, 4);
  }
});

test("each pick is one of its category's newest uploads", () => {
  const rows = catalogue();
  const picks = workshopPicks(rows, 4, "2026-12-23");
  for (const pick of picks) {
    const newest = rows
      .filter((r) => r.category_id === pick.category_id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, RECENT_PER_CATEGORY)
      .map((r) => r.id);
    assert.ok(newest.includes(pick.id), `${pick.id} is not among the newest in ${pick.category_id}`);
  }
});

test("the same day gives the same picks; different days change them", () => {
  const rows = catalogue();
  const key = (day: string) => workshopPicks(rows, 4, day).map((p) => p.id).join(",");
  assert.equal(key("2026-12-23"), key("2026-12-23"));
  const week = new Set(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"].map(key));
  assert.ok(week.size >= 5, `only ${week.size} different line-ups in a week`);
});

test("fewer categories than slots shows one piece per category", () => {
  const rows = catalogue().filter((r) => r.category_id === "beds" || r.category_id === "chairs");
  assert.equal(workshopPicks(rows, 4, "2026-12-23").length, 2);
  assert.deepEqual(workshopPicks([], 4, "2026-12-23"), []);
});

test("the day follows Tanzania time, not the server's clock", () => {
  assert.equal(tanzaniaDay(new Date("2026-12-22T21:30:00Z")), "2026-12-23");
  assert.equal(tanzaniaDay(new Date("2026-12-22T20:30:00Z")), "2026-12-22");
});
