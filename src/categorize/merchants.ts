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

const GATEWAYS = /^(?:PAYMOBS?|GEIDEA|OPAY_PF|FAWRYPF|KASHIER|Accept)[\s-]*/i;
// Statement lines end with city / terminal codes: "TEST CAFE CAIRO", "NETFLIX.COM Amsterdam", "Btech Qena"
const LOCATION = /\s+(?:CAIRO|GIZA|ALEX(?:ANDRIA)?|MAADI|DOWNTOWN|MARSA MATROH|6TH OCT|QENA|MOUNTAIN VIEW|STOCKHOLM|AMSTERDAM|CORK|PHOENIX|GENEVA|NULL|EPP)\b.*$/i;

/**
 * [pattern on the cleaned name, display name, category] — first match wins.
 * Only chains and services everyone shares belong here. A person's own places (their canteen, a local shop) are
 * place rules in D1 (`state.rules.places`, More → Places), with patterns for spellings that vary.
 */
const RULES: [RegExp, string, Category][] = [
  [/^uber/i, 'Uber', 'Transport'],
  [/^line \d|metro/i, 'Cairo Metro', 'Transport'],
  [/talabat/i, 'Talabat', 'Food Delivery'],
  [/breadfast/i, 'Breadfast', 'Groceries'],
  [/rabbit/i, 'Rabbit', 'Groceries'],
  [/gomla/i, 'Gomla Market', 'Groceries'],
  [/^bim/i, 'BIM', 'Groceries'],
  [/nada ma/i, 'Nada Market', 'Groceries'],
  [/butcher/i, 'Butchers', 'Groceries'],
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
  return { name: titleCase(name), category: 'Uncategorized' };
}

function titleCase(s: string) {
  return s.toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase()).trim();
}
