// Product categories, grouped like idealo.de's main departments.
//
// Each product is placed in exactly one category. If idealo tells us the
// product's own category name (e.g. "Kopfhörer"), we match that first,
// because it is the most reliable signal. Otherwise we match the product
// title. Keywords are German and English, since idealo's catalogue names
// mix both.

export const CATEGORIES = [
  {
    slug: 'phones',
    name: 'Phones & smartwatches',
    de: 'Handys & Smartwatches',
    icon: '📱',
    keywords: [
      'smartphone', 'handy', 'iphone', 'galaxy s', 'galaxy z', 'galaxy a', 'pixel', 'xiaomi', 'redmi',
      'oneplus', 'fairphone', 'motorola', 'smartwatch', 'apple watch', 'galaxy watch', 'fitness tracker',
      'fitnesstracker', 'garmin forerunner', 'garmin fenix', 'mobiltelefon', 'telefon',
    ],
  },
  {
    slug: 'computers',
    name: 'Computers & tablets',
    de: 'Computer & Tablets',
    icon: '💻',
    keywords: [
      'laptop', 'notebook', 'macbook', 'ipad', 'tablet', 'chromebook', 'thinkpad', 'monitor', 'pc ',
      'desktop', 'grafikkarte', 'graphics card', 'geforce', 'radeon', 'rtx', 'ssd', 'festplatte',
      'prozessor', 'cpu', 'ryzen', 'intel core', 'mainboard', 'ram', 'arbeitsspeicher', 'tastatur',
      'keyboard', 'maus', 'mouse', 'drucker', 'printer', 'router', 'fritz!box', 'webcam', 'kindle', 'e-reader',
    ],
  },
  {
    slug: 'tv-audio',
    name: 'TV, audio & cameras',
    de: 'TV, Audio & Foto',
    icon: '🎧',
    keywords: [
      'fernseher', 'tv', 'oled', 'qled', 'zoll', 'soundbar', 'kopfhörer', 'headphones', 'earbuds', 'airpods',
      'in-ear', 'over-ear', 'wh-1000', 'wf-1000', 'lautsprecher', 'speaker', 'sonos', 'bose', 'jbl', 'beamer', 'projector',
      'kamera', 'camera', 'objektiv', 'lens', 'gopro', 'drohne', 'drone', 'dji', 'hifi', 'plattenspieler',
      'turntable', 'receiver', 'streaming', 'fire tv', 'chromecast', 'apple tv',
    ],
  },
  {
    slug: 'gaming',
    name: 'Gaming',
    de: 'Gaming',
    icon: '🎮',
    keywords: [
      'playstation', 'ps5', 'ps4', 'xbox', 'nintendo', 'switch', 'steam deck', 'konsole', 'console',
      'controller', 'gamepad', 'dualsense', 'gaming', 'videospiel', 'video game', 'vr-brille', 'meta quest',
    ],
  },
  {
    slug: 'home',
    name: 'Home appliances',
    de: 'Haushalt',
    icon: '🏠',
    keywords: [
      'staubsauger', 'vacuum', 'saugroboter', 'robot vacuum', 'dyson', 'roborock', 'waschmaschine',
      'washing machine', 'trockner', 'dryer', 'kühlschrank', 'fridge', 'refrigerator', 'geschirrspüler',
      'dishwasher', 'bügeleisen', 'iron', 'luftreiniger', 'air purifier', 'ventilator', 'fan',
      'heizlüfter', 'heater', 'klimaanlage', 'air conditioner', 'luftentfeuchter', 'dehumidifier',
    ],
  },
  {
    slug: 'kitchen',
    name: 'Kitchen',
    de: 'Küche',
    icon: '☕',
    keywords: [
      'kaffeevollautomat', 'kaffeemaschine', 'coffee', 'espresso', 'nespresso', 'delonghi', "de'longhi",
      'airfryer', 'air fryer', 'heißluftfritteuse', 'fritteuse', 'mixer', 'blender', 'küchenmaschine', 'thermomix',
      'kitchenaid', 'wasserkocher', 'kettle', 'toaster', 'mikrowelle', 'microwave', 'pfanne', 'pan',
      'topf', 'messer', 'knife', 'backofen', 'oven', 'herd', 'induktion', 'sodastream',
    ],
  },
  {
    slug: 'diy-garden',
    name: 'DIY & garden',
    de: 'Heimwerken & Garten',
    icon: '🛠️',
    keywords: [
      'akkuschrauber', 'drill', 'bohrmaschine', 'bosch professional', 'makita', 'dewalt', 'werkzeug',
      'tool', 'säge', 'saw', 'rasenmäher', 'lawn mower', 'mähroboter', 'robotic mower', 'hochdruckreiniger',
      'pressure washer', 'kärcher', 'grill', 'weber', 'gartenschlauch', 'garden', 'garten', 'leiter',
    ],
  },
  {
    slug: 'sports',
    name: 'Sports & outdoor',
    de: 'Sport & Outdoor',
    icon: '🚲',
    keywords: [
      'fahrrad', 'bike', 'e-bike', 'ebike', 'laufschuh', 'running shoe', 'zelt', 'tent', 'schlafsack',
      'sleeping bag', 'rucksack', 'backpack', 'hantel', 'dumbbell', 'laufband', 'treadmill', 'yoga',
      'ski', 'snowboard', 'scooter', 'e-scooter', 'kickboard', 'trinkflasche', 'helm', 'helmet',
    ],
  },
  {
    slug: 'beauty-health',
    name: 'Beauty & health',
    de: 'Drogerie & Gesundheit',
    icon: '🧴',
    keywords: [
      'zahnbürste', 'toothbrush', 'oral-b', 'philips sonicare', 'rasierer', 'shaver', 'razor', 'braun series',
      'haartrockner', 'hair dryer', 'föhn', 'glätteisen', 'straightener', 'airwrap', 'parfum', 'perfume',
      'eau de', 'creme', 'cream', 'blutdruck', 'blood pressure', 'waage', 'scale', 'epilierer', 'ipl',
    ],
  },
  {
    slug: 'fashion',
    name: 'Fashion & accessories',
    de: 'Mode & Accessoires',
    icon: '👟',
    keywords: [
      'sneaker', 'schuh', 'shoe', 'jacke', 'jacket', 'jeans', 'hoodie', 'uhr', 'watch', 'sonnenbrille',
      'sunglasses', 'tasche', 'bag', 'koffer', 'suitcase', 'samsonite', 'rimowa', 'nike', 'adidas', 'new balance',
    ],
  },
  {
    slug: 'baby-toys',
    name: 'Baby & toys',
    de: 'Baby & Spielzeug',
    icon: '🧸',
    keywords: [
      'lego', 'playmobil', 'spielzeug', 'toy', 'puppe', 'doll', 'brettspiel', 'board game', 'puzzle',
      'kinderwagen', 'stroller', 'pram', 'kindersitz', 'car seat', 'babyphone', 'baby monitor', 'windel',
      'diaper', 'tonies', 'toniebox',
    ],
  },
  {
    slug: 'auto',
    name: 'Car & motorbike',
    de: 'Auto & Motorrad',
    icon: '🚗',
    keywords: [
      'reifen', 'tyre', 'tire', 'winterreifen', 'sommerreifen', 'dashcam', 'navi', 'navigation',
      'autobatterie', 'car battery', 'motoröl', 'motor oil', 'starthilfe', 'jump starter', 'wallbox',
    ],
  },
  {
    slug: 'other',
    name: 'Everything else',
    de: 'Sonstiges',
    icon: '📦',
    keywords: [],
  },
];

const BY_SLUG = new Map(CATEGORIES.map((c) => [c.slug, c]));

export function getCategory(slug) {
  return BY_SLUG.get(slug) || BY_SLUG.get('other');
}

function normalise(text) {
  return ` ${String(text || '').toLowerCase().replace(/[\s_/,.()+-]+/g, ' ').trim()} `;
}

function keywordHit(haystack, keyword) {
  const k = normalise(keyword).trim();
  if (!k) return false;
  // Short keywords ("tv", "pc", "ram", "fan") must match a whole word,
  // otherwise "tv" would match "tvs" in a brand name, or "fan" would match "fantasy".
  if (k.length <= 4) return haystack.includes(` ${k} `);
  return haystack.includes(k);
}

function bestMatch(text) {
  const haystack = normalise(text);
  let best = null;
  for (const cat of CATEGORIES) {
    let hits = 0;
    let longest = 0;
    for (const kw of cat.keywords) {
      if (keywordHit(haystack, kw)) {
        hits += 1;
        longest = Math.max(longest, kw.length);
      }
    }
    if (!hits) continue;
    // More hits wins; a longer (more specific) keyword breaks a tie.
    const score = hits * 100 + longest;
    if (!best || score > best.score) best = { slug: cat.slug, score };
  }
  return best;
}

/**
 * Place a product in one category.
 * @param {{title?: string, idealoCategory?: string}} product
 * @returns {{slug: string, matchedBy: 'idealo-category'|'title'|'fallback'}}
 */
export function categorize(product) {
  const fromIdealo = product.idealoCategory ? bestMatch(product.idealoCategory) : null;
  if (fromIdealo) return { slug: fromIdealo.slug, matchedBy: 'idealo-category' };
  const fromTitle = bestMatch(product.title);
  if (fromTitle) return { slug: fromTitle.slug, matchedBy: 'title' };
  return { slug: 'other', matchedBy: 'fallback' };
}

/** Count products per category, keeping idealo's department order. */
export function categoryCounts(products) {
  const counts = new Map();
  for (const p of products) counts.set(p.category, (counts.get(p.category) || 0) + 1);
  return CATEGORIES.map(({ keywords, ...c }) => ({ ...c, count: counts.get(c.slug) || 0 }));
}
