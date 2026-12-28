/**
 * Merchant clean-up and category rules.
 * CIB truncates merchant names (~15 chars) and prefixes payment gateways (PAYMOB, GEIDEA, ...),
 * so we strip gateways first, then match on the cleaned name.
 */

export const CATEGORIES = [
  'Food & Drinks', 'Food Delivery', 'Groceries', 'Transport', 'Shopping', 'Clothing', 'Subscriptions',
  'Bills & Phone', 'Entertainment', 'Shipping', 'Government & Fees', 'Bank Fees',
  'Health', 'Charity', 'Investing', 'Cash', 'Sent via InstaPay', 'Wallet top-ups', 'Family', 'Household', 'Paid back by friends', 'Uncategorized',
] as const;
export type Category = (typeof CATEGORIES)[number];

const GATEWAYS = /^(?:(?:PAYMOBS?|GEIDEA|OPAY_PF|FAWRYPF|KASHIER|PAYTABS|Accept)[\s-]*|(?:PAYPAL|PP|DLO|DLOCAL|PADDLE(?:\.NET)?|SQ|SUMUP|EBANX|2CO(?:\.COM)?)\s*\*\s*|WWW\.)/i;
// Statement lines end with city / terminal codes: "TEST CAFE CAIRO", "NETFLIX.COM Amsterdam", "Btech Qena"
const LOCATION = /\s+(?:NEW CAIRO|CAIRO|GIZA|SHEIKH ZAYED|NASR CITY|HELIOPOLIS|HURGHADA|SHARM EL SHEIKH?|LUXOR|ASWAN|MANSOURA|TANTA|ISMAILIA|PORT SAID|SUEZ|ASSIUT|MINYA|ZAGAZIG|DAMIETTA|FAYOUM|BENI SUEF|SOHAG|DUBLIN|LONDON|LUXEMBOURG|SINGAPORE|SAN FRANCISCO|ALEX(?:ANDRIA)?|MAADI|DOWNTOWN|MARSA MATROH|6TH OCT|QENA|MOUNTAIN VIEW|STOCKHOLM|AMSTERDAM|CORK|PHOENIX|GENEVA|NULL|EPP)\b.*$/i;

/**
 * [pattern on the cleaned name, display name, category] — first match wins.
 * Only chains and services everyone shares belong here. A person's own places (their canteen, a local shop) are
 * place rules in D1 (`state.rules.places`, More → Places), with patterns for spellings that vary.
 */
const RULES: [RegExp, string, Category][] = [
  [/^uber/i, 'Uber', 'Transport'],
  [/^line \d|metro(?! ?(?:market|mkt|store|super))/i, 'Cairo Metro', 'Transport'],
  [/talabat/i, 'Talabat', 'Food Delivery'],
  [/breadfast/i, 'Breadfast', 'Groceries'],
  [/rabbit/i, 'Rabbit', 'Groceries'],
  [/gomla/i, 'Gomla Market', 'Groceries'],
  [/^bim/i, 'BIM', 'Groceries'],
  [/nada ma/i, 'Nada Market', 'Groceries'],
  [/butcher(?!'?s? ?burger)/i, 'Butchers', 'Groceries'],
  [/carrefour|spinneys|seoudi|metro market|kazyon/i, '$&', 'Groceries'],
  [/beat elkabab|shawerma|shawarma|ibnalsham|mataeim|smoothie|teds |etoile|starbucks|costa|cilantro/i, '$&', 'Food & Drinks'],
  [/apple\.com/i, 'Apple (App Store)', 'Subscriptions'],
  [/youtube super/i, 'YouTube Super Chat', 'Entertainment'],
  [/youtube/i, 'YouTube Premium', 'Subscriptions'],
  [/netflix/i, 'Netflix', 'Subscriptions'],
  [/amazon prime/i, 'Amazon Prime', 'Subscriptions'],
  [/spotify/i, 'Spotify', 'Subscriptions'],
  [/spaceship\.com/i, 'Spaceship (domains)', 'Subscriptions'],
  [/vodafone|bill payment vo|mobile recharge|instapay topup/i, 'Vodafone / Mobile recharge', 'Bills & Phone'],
  [/vox cinemas/i, 'VOX Cinemas', 'Entertainment'],
  [/elcinema|ticketsmarche/i, '$&', 'Entertainment'],
  [/^ea swiss/i, 'EA (games)', 'Entertainment'],
  [/amazon marketpl/i, 'Amazon', 'Shopping'],
  [/dubai phone/i, 'Dubai Phone', 'Shopping'],
  [/^btech|b\.tech/i, 'B.TECH', 'Shopping'],
  [/thebasi/i, 'The Basics', 'Clothing'],
  [/shipblu|bosta/i, '$&', 'Shipping'],
  [/customs/i, 'Egyptian Customs', 'Government & Fees'],
  [/^bgov/i, 'Government payment', 'Government & Fees'],
  [/^CIB \(/, '$&', 'Bank Fees'],
  [/thndr/i, 'Thndr', 'Investing'],
];

/**
 * More chains and services in Egypt, by category: tried after the rules above. Each is matched as a whole word, so
 * a neighbourhood shop with a similar name isn't taken for one.
 */
const CHAINS: [Category, [RegExp, string][]][] = [
  ['Subscriptions', [
    [/\bdisney ?(?:plus|\+)|disneyplus/i, 'Disney+'], [/\bshahid\b/i, 'Shahid'], [/^watch ?it\b/i, 'Watch iT'], [/^osn\b/i, 'OSN'], [/\btod ?tv\b|^tod\b|\bbein\b/i, 'TOD / beIN'],
    [/anghami/i, 'Anghami'], [/deezer/i, 'Deezer'], [/^icloud/i, 'iCloud'], [/google ?(?:one|storage)/i, 'Google One'], [/google ?\*? ?play/i, 'Google Play'],
    [/openai|chatgpt/i, 'ChatGPT'], [/anthropic|claude\.ai/i, 'Claude'], [/midjourney/i, 'Midjourney'], [/^cursor\b/i, 'Cursor'], [/^canva\b/i, 'Canva'], [/^adobe\b/i, 'Adobe'], [/^notion\b/i, 'Notion'],
    [/^github\b/i, 'GitHub'], [/microsoft.*(?:365|office)|office ?365/i, 'Microsoft 365'], [/^dropbox/i, 'Dropbox'], [/^linkedin/i, 'LinkedIn'], [/^audible/i, 'Audible'], [/crunchyroll/i, 'Crunchyroll'],
    [/duolingo/i, 'Duolingo'], [/^zoom\.(?:us|com)/i, 'Zoom'], [/^twitch/i, 'Twitch'], [/^patreon/i, 'Patreon'], [/nordvpn|expressvpn|surfshark/i, 'VPN'], [/^tinder/i, 'Tinder'], [/^bumble/i, 'Bumble'], [/^strava/i, 'Strava'],
    [/hostinger|namecheap|godaddy/i, 'Domains and hosting']]],
  ['Food Delivery', [[/el ?menus/i, 'elmenus'], [/\botlob\b/i, 'Otlob'], [/mrsool/i, 'Mrsool']]],
  ['Groceries', [
    [/metro ?(?:market|mkt|store|super)/i, 'Metro Market'], [/kheir ?zaman/i, 'Kheir Zaman'], [/^oscar\b/i, 'Oscar'], [/gourmet (?:egypt|food)|^gourmet\b/i, 'Gourmet Egypt'], [/hyper ?one/i, 'HyperOne'], [/ragab (?:sons|and)|awlad ragab|ragab aulad/i, 'Awlad Ragab'],
    [/^lulu\b/i, 'Lulu'], [/^alfa ?market/i, 'Alfa Market'], [/fath ?alla?h?\b/i, 'Fathalla'], [/insta ?shop/i, 'InstaShop'], [/circle ?k\b/i, 'Circle K'], [/on the run/i, 'On the Run']]],
  ['Food & Drinks', [
    [/\bmc ?donald/i, "McDonald's"], [/^kfc\b/i, 'KFC'], [/burger king/i, 'Burger King'], [/pizza hut/i, 'Pizza Hut'], [/domino'?s/i, "Domino's"], [/papa ?john/i, "Papa John's"], [/hardee/i, "Hardee's"], [/cook ?door/i, 'Cook Door'],
    [/^mo'?men\b/i, "Mo'men"], [/buffalo burger/i, 'Buffalo Burger'], [/^bazooka/i, 'Bazooka'], [/butcher'?s? ?burger/i, "Butcher's Burger"], [/^zooba/i, 'Zooba'], [/^gad\b/i, 'Gad'], [/tseppas/i, 'Tseppas'], [/la poire/i, 'La Poire'],
    [/simonds/i, 'Simonds'], [/^tbs\b|bakery shop/i, 'TBS'], [/^paul\b/i, 'Paul'], [/chili'?s/i, "Chili's"], [/koshary el ?tahrir/i, 'Koshary El Tahrir'], [/abou? tarek/i, 'Abou Tarek'], [/^subway\b/i, 'Subway'], [/baskin/i, 'Baskin Robbins'],
    [/cinnabon/i, 'Cinnabon'], [/beano'?s/i, "Beano's"], [/caribou/i, 'Caribou Coffee'], [/dunkin/i, 'Dunkin'], [/krispy/i, 'Krispy Kreme'], [/^greco\b/i, 'Greco'], [/primo'?s pizza/i, "Primo's Pizza"], [/texas chicken/i, 'Texas Chicken'],
    [/pizza king/i, 'Pizza King'], [/^arabiata/i, 'Arabiata'], [/^tabali/i, 'Tabali'], [/willy'?s kitchen/i, "Willy's Kitchen"]]],
  ['Health', [
    [/el ?ezaby|\bezaby\b/i, 'El Ezaby Pharmacy'], [/^seif ?(?:pharm|$)/i, 'Seif Pharmacy'], [/\b19011\b/, '19011 Pharmacy'], [/misr pharm/i, 'Misr Pharmacies'], [/roshdy/i, 'Roshdy Pharmacy'], [/chefaa/i, 'Chefaa'], [/yodawy/i, 'Yodawy'], [/vezeeta/i, 'Vezeeta'],
    [/al ?-?borg (?:lab|scan)/i, 'Al Borg'], [/mokhtabar/i, 'Al Mokhtabar'], [/cairo ?scan/i, 'Cairo Scan'], [/gold'?s gym/i, "Gold's Gym"]]],
  ['Transport', [
    [/careem/i, 'Careem'], [/in ?drive\b/i, 'inDrive'], [/^didi\b/i, 'DiDi'], [/^swvl/i, 'Swvl'], [/go ?bus\b/i, 'Go Bus'], [/blue ?bus\b/i, 'Blue Bus'], [/egyptian national rail|^enr\b/i, 'Egyptian Railways'], [/egypt ?air\b/i, 'EgyptAir'],
    [/^total ?energies|^total\b/i, 'TotalEnergies'], [/^shell\b/i, 'Shell'], [/exxon|\bmobil\b/i, 'Mobil'], [/wat+an[iy]+a/i, 'Wataniya'], [/misr petrol/i, 'Misr Petroleum']]],
  ['Shopping', [
    [/^amazon\b(?! ?prime)/i, 'Amazon'], [/^noon\b/i, 'Noon'], [/^jumia/i, 'Jumia'], [/^ikea/i, 'IKEA'], [/^raya\b/i, 'Raya'], [/tradeline/i, 'Tradeline'], [/^2 ?b\b/i, '2B'], [/virgin mega/i, 'Virgin Megastore'], [/^diwan\b/i, 'Diwan'],
    [/^miniso/i, 'Miniso'], [/^mumuso/i, 'Mumuso'], [/decathlon/i, 'Decathlon'], [/^temu\b/i, 'Temu'], [/ali ?express/i, 'AliExpress']]],
  ['Clothing', [
    [/^zara\b/i, 'Zara'], [/^h ?& ?m\b|^h and m\b/i, 'H&M'], [/pull ?(?:&|and|n)? ?bear/i, 'Pull&Bear'], [/bershka/i, 'Bershka'], [/stradivarius/i, 'Stradivarius'], [/waikiki/i, 'LC Waikiki'], [/^defacto/i, 'DeFacto'], [/^max fashion/i, 'Max'],
    [/town team/i, 'Town Team'], [/american eagle/i, 'American Eagle'], [/^adidas/i, 'Adidas'], [/^nike\b/i, 'Nike'], [/^mobaco/i, 'Mobaco'], [/^ravin\b/i, 'Ravin'], [/cottonil/i, 'Cottonil'], [/daly ?dress/i, 'Dalydress'], [/center ?point|centrepoint/i, 'Centrepoint'],
    [/^lefties/i, 'Lefties'], [/^mango\b/i, 'Mango'], [/massimo/i, 'Massimo Dutti'], [/^shein\b/i, 'SHEIN'], [/^carina\b/i, 'Carina']]],
  ['Bills & Phone', [
    [/^orange(?: (?:egypt|eg|money|cash|recharge|top ?up|bill|telecom).*)?$/i, 'Orange'], [/etisalat|^e ?& ?(?:egypt|money)/i, 'e& (Etisalat)'], [/telecom egypt|^te ?data|^we (?:pay|internet|mobile|store|bill)/i, 'WE'], [/^fawry/i, 'Fawry'],
    [/petrotrade/i, 'Petrotrade (gas)'], [/town ?gas/i, 'Town Gas'], [/electricity/i, 'Electricity']]],
  ['Entertainment', [[/^steam(?:games| games|powered)?\b/i, 'Steam'], [/playstation|^psn\b/i, 'PlayStation'], [/^xbox/i, 'Xbox'], [/tazkarti/i, 'Tazkarti'], [/\bimax\b/i, 'IMAX']]],
  ['Charity', [[/\bresala\b/i, 'Resala'], [/food ?bank/i, 'Egyptian Food Bank'], [/\b57357\b/, '57357 Hospital'], [/magdi ya[ck]oub/i, 'Magdi Yacoub'], [/misr el ?kheir/i, 'Misr El Kheir'], [/\borman\b/i, 'Orman'], [/^mersal\b/i, 'Mersal']]],
  ['Shipping', [[/^aramex/i, 'Aramex'], [/^dhl\b/i, 'DHL'], [/^fedex/i, 'FedEx'], [/r2s\b/i, 'R2S']]],
];

export interface MerchantInfo { name: string; category: Category }

export function cleanMerchant(raw: string): string {
  return raw.replace(GATEWAYS, '').replace(/\s+/g, ' ').trim().replace(LOCATION, '').trim();
}

export function categorize(raw?: string, amount?: number): MerchantInfo {
  if (!raw) return { name: 'Unknown', category: 'Uncategorized' };
  const name = cleanMerchant(raw);
  for (const [re, display, category] of RULES) {
    // '$&' = keep the merchant's own (cleaned) name, only the category is known
    if (re.test(name)) return { name: display === '$&' ? titleCase(name) : display, category };
  }
  for (const [category, chains] of CHAINS) for (const [re, display] of chains) if (re.test(name)) return { name: display, category };
  return { name: titleCase(name), category: 'Uncategorized' };
}

/** A branch or terminal number the bank adds to a name: "9", "07A", "N12". ("Wa2tak" is a word, not a number.) */
const CODE = /[\s\-#*.,]+(?:(?:no|br|branch|pos)\.?\s*)?\p{L}?\d+\p{L}?$/iu;
/** The name without its branch numbers: "Test - Canteen 9" → "Test Canteen". */
export function withoutCodes(name: string): string {
  let s = name.replace(/\s+[-–_*#.]+\s+/g, ' ').replace(/^\d{3,}\s+(?=\p{L})/u, '');
  for (let t = s; ; s = t) { t = s.replace(CODE, ''); if (t === s || !/\p{L}{2}/u.test(t)) return s.trim(); }
}
/**
 * One name for a place that has many branches or terminals. A single word keeps a short number, because it may be the
 * name itself ("Pier 88").
 */
export function tidyName(name: string): string {
  const s = withoutCodes(name);
  return s !== name && (/\s/.test(s) || /\d{3,}\p{L}?$/u.test(name)) ? s : name;
}

function titleCase(s: string) {
  return s.toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase()).trim();
}
