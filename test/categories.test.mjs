import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categorize, categoryCounts, CATEGORIES } from '../src/categories.mjs';
import { SAMPLE_PRODUCTS } from '../src/sample.mjs';

const cases = [
  ['Apple iPhone 16 128GB', 'phones'],
  ['Apple Watch Series 10 GPS', 'phones'],
  ['Sony WH-1000XM5', 'tv-audio'],
  ['LG OLED55C47LA 55 Zoll', 'tv-audio'],
  ['Nintendo Switch 2', 'gaming'],
  ['Apple MacBook Air 13 M3', 'computers'],
  ['Philips Series 3200 Kaffeevollautomat', 'kitchen'],
  ['Dyson V15 Detect', 'home'],
  ['Bosch Professional GSR 18V-55', 'diy-garden'],
  ['LEGO Technic 42143', 'baby-toys'],
  ['Michelin CrossClimate 2 205/55 R16', 'other'],
  ['Michelin CrossClimate 2 Reifen', 'auto'],
  ['Something nobody sells', 'other'],
];

for (const [title, slug] of cases) {
  test(`"${title}" → ${slug}`, () => assert.equal(categorize({ title }).slug, slug));
}

test('idealo’s own category name wins over the title', () => {
  const r = categorize({ title: 'Sony WH-1000XM5', idealoCategory: 'Kopfhörer' });
  assert.deepEqual(r, { slug: 'tv-audio', matchedBy: 'idealo-category' });
  // A bare product code only matches through idealo's category.
  assert.equal(categorize({ title: 'XYZ-123', idealoCategory: 'Kaffeevollautomaten' }).slug, 'kitchen');
});

test('short keywords match whole words only', () => {
  // "tv" must not match inside "TVision", "fan" not inside "Fantasy".
  assert.equal(categorize({ title: 'Fantasy Novel TVision' }).slug, 'other');
});

test('every sample product lands in a real category', () => {
  for (const [title] of SAMPLE_PRODUCTS) assert.notEqual(categorize({ title }).slug, 'other', title);
});

test('category counts keep idealo department order and cover every category', () => {
  const counts = categoryCounts([{ category: 'gaming' }, { category: 'gaming' }, { category: 'kitchen' }]);
  assert.deepEqual(counts.map((c) => c.slug), CATEGORIES.map((c) => c.slug));
  assert.equal(counts.find((c) => c.slug === 'gaming').count, 2);
  assert.equal(counts.find((c) => c.slug === 'phones').count, 0);
  assert.ok(!('keywords' in counts[0]));
});
