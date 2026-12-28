/**
 * A category guessed from a word in a place's name ("... Pharmacy" → Health). Only ever offered to the person, never
 * applied by itself: a word can mislead. Chains that are certain are in merchants.ts.
 */
import type { Category } from './merchants.ts';

const WORDS: [Category, RegExp][] = [
  ['Health', /pharm|saydal|clinic|hospital|\blabs?\b|laborator|dental|dentist|medical|optic|\bgym\b|fitness|صيدل|مستشف|عياد|معمل/i],
  ['Food & Drinks', /caf[eé]\b|coffee|restaurant|\brest\b|grill|pizza|burger|koshary|kushari|foul|falafel|bakery|patisser|pastry|sweets|dessert|juice|kitchen|canteen|mensa|cafeteria|chicken|sushi|kebab|kabab|hawawshi|feteer|donut|ice ?cream|gelato|roastery|مطعم|كافيه|قهوة|مخبز|حلوا|كشري/i],
  ['Groceries', /super ?market|\bmarket\b|\bmart\b|hyper|grocer|\bfoods\b|fruit|butcher|dairy|بقال|سوبر|ماركت|خضار|جزار/i],
  ['Transport', /petrol|\bfuel\b|gas ?station|\bgarage\b|parking|\btaxi\b|\bbus\b|railway|airline|airways|بنزين|جراج/i],
  ['Clothing', /fashion|clothing|\bwear\b|shoes|footwear|textile|boutique|jeans|tailor|ملابس|أحذية/i],
  ['Entertainment', /cinema|theat(?:re|er)|\bgames?\b|playground|billiard|bowling|museum|سينما/i],
  ['Government & Fees', /ministry|\bgov\b|traffic|customs|notary|passport|وزارة|مرور|شهر عقاري/i],
  ['Bills & Phone', /telecom|recharge|top ?up|internet|\bwater co|كهرباء|شحن/i],
  ['Charity', /charity|foundation|donat|mosque|church|جمعية|تبرع|زكاة/i],
  ['Shipping', /shipping|courier|express ?post|شحنات/i],
  ['Shopping', /book ?(?:s|shop|store)\b|librar|stationer|electronic|mobile ?(?:shop|store)|phone|furniture|\bhome\b|\bstore\b|\bshop\b|perfume|cosmetic|flowers|toys|مكتبة/i],
];

export function suggestCategory(...names: (string | undefined)[]): Category | undefined {
  const text = names.filter(Boolean).join(' ');
  return WORDS.find(([, re]) => re.test(text))?.[0];
}
