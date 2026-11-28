// A sample catalogue so Snag runs before you sign in to idealo.
// Product names are real products; every price here is generated example
// data, and the site labels it "Sample prices" everywhere it appears.

import { COUNTRY_CODES, round2 } from './countries.mjs';
import { categorize } from './categories.mjs';
import { slugify } from './lookup.mjs';

// [title, typical German price in €, offers on idealo.de (example)]
export const SAMPLE_PRODUCTS = [
  ['Apple iPhone 16 128GB', 829, 160],
  ['Samsung Galaxy S25 128GB', 749, 140],
  ['Google Pixel 9a', 449, 95],
  ['Apple Watch Series 10 GPS 42mm', 389, 120],
  ['Garmin Forerunner 265 Smartwatch', 299, 85],
  ['Apple MacBook Air 13 M3 16GB', 1099, 110],
  ['Apple iPad Air 11 M2 128GB', 599, 130],
  ['Lenovo ThinkPad E14 Gen 6 Laptop', 789, 45],
  ['Samsung Odyssey G5 27 Monitor', 229, 70],
  ['Logitech MX Master 3S Maus', 89, 150],
  ['Sony WH-1000XM5 Kopfhörer', 279, 190],
  ['Apple AirPods Pro 2', 219, 210],
  ['LG OLED55C47LA 55 Zoll OLED TV', 1199, 90],
  ['Sonos Era 100 Lautsprecher', 199, 80],
  ['DJI Mini 4 Pro Drohne', 799, 60],
  ['Sony PlayStation 5 Slim', 449, 120],
  ['Nintendo Switch 2', 469, 100],
  ['Xbox Wireless Controller', 49, 170],
  ['Meta Quest 3 128GB', 499, 65],
  ['Dyson V15 Detect Staubsauger', 599, 75],
  ['Roborock S8 Saugroboter', 549, 60],
  ['Bosch Serie 6 Waschmaschine WGG244F10', 579, 55],
  ['Philips Series 3200 Kaffeevollautomat EP3246', 379, 110],
  ['Ninja Foodi Dual Zone Air Fryer AF300EU', 159, 95],
  ['KitchenAid Artisan Küchenmaschine 5KSM175', 549, 70],
  ['Nespresso Vertuo Pop Kaffeemaschine', 79, 85],
  ['Bosch Professional GSR 18V-55 Akkuschrauber', 159, 120],
  ['Kärcher K5 Premium Hochdruckreiniger', 349, 90],
  ['Weber Spirit E-325 Gasgrill', 699, 50],
  ['Husqvarna Automower 305 Mähroboter', 999, 40],
  ['Garmin Edge 840 Fahrrad Navi', 399, 55],
  ['Deuter Futura 32 Rucksack', 139, 60],
  ['Xiaomi Electric Scooter 4 Pro E-Scooter', 549, 45],
  ['Oral-B iO Series 9 Zahnbürste', 229, 100],
  ['Philips OneBlade Pro 360 Rasierer', 69, 120],
  ['Dyson Airwrap Multi-Styler', 499, 50],
  ['Nike Air Force 1 07 Sneaker', 119, 75],
  ['Samsonite Proxis Spinner 55 Koffer', 329, 40],
  ['LEGO Technic Ferrari Daytona SP3 42143', 349, 85],
  ['Toniebox Starterset', 79, 110],
  ['Cybex Priam Kinderwagen', 1099, 30],
  ['Michelin CrossClimate 2 205/55 R16 Reifen', 109, 140],
  ['Garmin Dash Cam 67W Dashcam', 199, 60],
];

function seeded(seedText) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    return h / 4294967296;
  };
}

export function buildSampleBank(today = new Date()) {
  const products = SAMPLE_PRODUCTS.map(([title, dePrice, deOffers]) => {
    const id = `sample-${slugify(title)}`;
    const rand = seeded(id);
    const prices = {};
    for (const c of COUNTRY_CODES) {
      // Germany is the reference; other countries land between 8% cheaper and 18% dearer.
      const factor = c === 'DE' ? 1 : 0.92 + rand() * 0.26;
      // Smaller marketplaces have fewer shops; some products are missing in some countries.
      if (c !== 'DE' && rand() < 0.08) continue;
      prices[c] = {
        price: round2(Math.round(dePrice * factor) - (dePrice > 100 ? 0.01 : 0.05)),
        offers: c === 'DE' ? deOffers : Math.max(2, Math.round(deOffers * (0.15 + rand() * 0.5))),
      };
    }
    const { slug, matchedBy } = categorize({ title });
    return {
      id,
      query: title,
      title,
      image: null,
      idealoCategory: null,
      category: slug,
      categoryMatchedBy: matchedBy,
      prices,
      history30: {},
      stats30: {},
      fetchedAt: today.toISOString(),
      source: 'sample',
    };
  });
  return { source: 'sample', generatedAt: today.toISOString(), products };
}
