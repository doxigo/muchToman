// The catalogue a cold colo starts from: every brand /cars lists and each one's models, written to
// src/carCatalog.json. Asked of the Worker itself, so the source is read by the one parser there is.
//
//   pnpm run car-catalog [origin]      (default https://rates.muchtoman.com)
//
// Run it before a deploy when the list has drifted far; between runs the Worker brings its own copy
// up to date a few brands at a time (see "the catalogue" in src/index.ts).
import { writeFileSync } from 'node:fs';

const origin = process.argv[2] ?? 'https://rates.muchtoman.com';
const get = async (path) => {
  const res = await fetch(origin + path, { signal: AbortSignal.timeout(30_000) });
  return res.ok ? res.json() : null;
};

const listed = (await get('/cars'))?.brands;
if (!listed?.length) throw new Error('no brands from ' + origin);
const brands = [];
// One at a time: a cold colo fetches a page of the source for each.
for (const { id, name } of listed) {
  const models = (await get('/cars/' + encodeURIComponent(id)))?.models ?? [];
  // A brand the source has no page for, or no models under, has nothing to pick.
  if (models.length) brands.push({ id, name, models: models.map((m) => ({ id: m.id, name: m.name })) });
  else console.warn('skipped', id);
}
const out = new URL('../src/carCatalog.json', import.meta.url);
writeFileSync(out, JSON.stringify({ at: Date.now(), brands }) + '\n');
console.log(`${brands.length} brands, ${brands.reduce((n, b) => n + b.models.length, 0)} models`);
