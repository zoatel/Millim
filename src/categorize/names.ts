/**
 * A place's name as people say it: "GEIDEA EL RAYAH SUPE ALEX 02F" → "El Rayah Supermarket".
 * The bank's line holds more than the name: the payment company, the card machine, the kind of company, the country, and
 * often only the first letters of the last word. All of that goes here, without AI, and only for showing: rules still know a
 * place by what merchants.ts makes of the bank's text. The AI's names (ai.ts) go through `tidyEnd` too.
 */
import { PLAIN } from './chains.ts';
import { beforeArea, filled, isArea, isChain, ownText, RECHARGE, tidyName, titleCase, UNFINISHED, wasCut, wordsOf } from './merchants.ts';
import { otherKind, suggestCategory } from './suggest.ts';

/** Payment companies, as a word in front of a name. */
export const PAYS = /^(?:PAYMOBS?|GEIDEA|KASHIER|PAYTABS|PAYSKY|XPAY|FAWATERK|MYFATOORAH|EASYKASH|PAYPAL|SUMUP|OPAY|ACCEPT|STRIPE|POS|MPOS|SOFTPOS)$/;
/** The card machine, in front or behind: "POS 2 Corner Cafe", "Corner Perfumes - Terminal 01". */
const MACHINE = String.raw`(?:M?POS|SOFT\s?POS|SMART\s?POS|TERMINAL|TID|MID|CASHIER|CASH\s?DESK|E-?COM(?:MERCE)?|TAP TO PAY|(?:APPLE|GOOGLE|SAMSUNG) PAY|QR(?: CODE)?)`;
const MACHINE_FIRST = new RegExp(String.raw`^${MACHINE}(?:[\s\-#_.:]*\d+)?[\s\-_:]+(?=\p{L}{2})`, 'iu'), MACHINE_LAST = new RegExp(String.raw`[\s\-_:(]+${MACHINE}(?:[\s\-#_.:]*\d+)?\)?$`, 'iu');
/** What kind of company it is, and the country: nobody says "Corner Bakery LLC". */
const COMPANY = /[\s,\-]+(?:L\.?L\.?C|LTD|LIMITED|INC|S\.?A\.?E|S\.?A\.?R\.?L|GMBH|PLC|CORP|EST|FZ-?(?:E|CO|LLC)|JSC|PTY)\.?$/i, ALSO_NAMES = /[\s,\-]+(?:CO|EG|EGY|EGYPT)\.?$/i;
/** A word that needs the next one. */
const OPEN = /[\s\-]+(?:AND|&|N|W|OF|FOR|THE|BY|WITH|IN|AT|EL|AL|DE|DI|DU|LA|LE|ABOU?|ABU|NEW)$/i;

/** Words that say what kind of place it is, to finish one the bank cut ("SUPE", "COSMETI"). */
const WHOLE = `RESTAURANT PATISSERIE BAKERY BAKESHOP COFFEE CAFETERIA SANDWICHES PANCAKES BURGER BURGERS PIZZA PIZZERIA CHICKEN SHAWERMA SEAFOOD SWEETS CHOCOLATE JUICE ROASTERY KITCHEN KITCHENS DESSERTS CREAMERY WAFFLE BREAKFAST CATERING
 SUPERMARKET HYPERMARKET MARKET GROCERY BUTCHERY POULTRY VEGETABLES FRUITS DAIRY PHARMACY HOSPITAL CLINIC CLINICS MEDICAL LABORATORY LABORATORIES DENTAL DERMATOLOGY OPTICS OPTICAL PHYSIOTHERAPY FITNESS SPECIALIZED COSMETICS PERFUMES BEAUTY BARBERSHOP SALON
 FASHION CLOTHING CLOTHES TEXTILES ACCESSORIES JEWELRY ELECTRONICS ELECTRICAL APPLIANCES COMPUTER COMPUTERS FURNITURE STATIONERY BOOKSTORE STORE GALLERY FLOWERS LIGHTING EQUIPMENT STATION PETROLEUM PETROL SERVICE SERVICES PARKING GARAGE RENTAL TRANSPORT
 CINEMA CINEMAS THEATER PLAYGROUND TRAMPOLINE ENTERTAINMENT HOTEL HOTELS RESORT TRAVEL TOURS TOURISM AIRLINES SCHOOL UNIVERSITY ACADEMY INSTITUTE NURSERY EDUCATION TRAINING LANGUAGE FOUNDATION ASSOCIATION CHARITY INSURANCE INTERNET TELECOM COMPANY COMMUNICATIONS
 TRADING GENERAL INTERNATIONAL SUPPLIES LAUNDRY LOGISTICS EXPRESS COURIER DELIVERY CENTER ENGINEERING TECHNOLOGY SOLUTIONS DISTRIBUTION INVESTMENT DEVELOPMENT SHOP HOME HOUSE CAFE GRILL SUSHI BOOKS SHOES MOBILE PHONE FOOD FOODS GARDEN SPORTS CLUB STUDIO SPA GYM BAR CAR TOYS KIDS GIFTS PARK WEAR WASH CARE AREA APP HYPER MINI SWEET TEXTILE FRUIT FLOWER GIFT TOY BOOK SHOE PET PETS PHONES MOBILES TEA ICE CREAM FISH MEAT HAIR NAIL NAILS SKIN EYE LAB LABS SCAN AUTO GAS OIL TOLL TAXI BUS HOUSE GROUP TRADE ART ARTS MUSIC DANCE POOL LAND WORLD ZONE CITY POINT CORNER LOUNGE BISTRO CAKE CAKES DONUT DONUTS PASTA NOODLES WRAP ROLL ROLLS`.split(/\s+/);
export const isWhole = new Set(WHOLE);
/** Ways a whole word is shortened, whether the bank cut it there or the shop did. */
const SHORT: Record<string, string> = { PHARM: 'Pharmacy', PHARMA: 'Pharma', HOSP: 'Hospital', CTR: 'Center', CNTR: 'Center', REST: 'Restaurant', RESTO: 'Resto', SUPERMKT: 'Supermarket', MKT: 'Market' };
/** The one word these letters can only be the beginning of: "SUPE" → Supermarket, but "STATIO" is a station or stationery. */
function finished(part: string): string | undefined {
  if (part.length < 3) return undefined;
  const all = WHOLE.filter(w => w.startsWith(part)), [first] = all;
  return first && all.every(w => w === first || w === `${first}S` || w === first.replace(/Y$/, 'IES')) ? titleCase(first) : undefined;
}

const small = (w: string) => /^(?:EL|AL|THE|AND|\p{L})$/u.test(w);
/** Words that are a place's own, not its kind or its area: "Rose" in "Rose Pharmacy Maadi". */
export const ownWords = (words: string[]) => words.filter(w => /\p{L}{2}/u.test(w) && !small(w) && !isWhole.has(w) && !isArea(w) && !PAYS.test(w) && !suggestCategory(w) && !otherKind(w));
/** Is this enough to call a place by: a word of its own, or two that say what it is ("Burger Co" needs its "Co")? */
const enough = (s: string) => { const w = wordsOf(s); return ownWords(w).length > 0 || w.filter(x => /\p{L}{2}/u.test(x) && !small(x) && !isArea(x)).length > 1; };
const lastWord = (s: string) => s.match(/[\p{L}\p{M}'’]+$/u)?.[0] ?? '';

/**
 * A name without what the bank added at its end. `cut`: the bank may have stopped inside the last word, so it's finished when
 * it can only be one word, and left out when it's a letter or two. A longer piece stays: it may be the whole word.
 */
export function tidyEnd(name: string, cut: boolean): string {
  let s = name.trim();
  if (cut) {
    const last = lastWord(s), part = wordsOf(last).join(''), rest = s.slice(0, s.length - last.length).replace(/[\s\-–_.,*#&]+$/, '');
    if (part && rest && !isWhole.has(part)) {
      const word = SHORT[part] ?? finished(part), open = rest.replace(OPEN, '');
      if (word) s = `${rest} ${word}`; else if (part.length < 3 && enough(open)) s = open;
    }
  } else { const last = lastWord(s), word = SHORT[last.toUpperCase()]; if (word && /\s/.test(s)) s = s.slice(0, s.length - last.length) + word; }
  for (let t = s; ; s = t) {
    t = s.replace(MACHINE_LAST, '').replace(/[\s\-–_.,*#(&]+$/, '');
    for (const end of [COMPANY, ALSO_NAMES]) { const less = t.replace(end, '').replace(/[\s,\-]+$/, ''); if (less !== t && (end === COMPANY ? /\p{L}{3}/u.test(less) : enough(less)) && !OPEN.test(` ${less}`)) t = less; }
    const shut = t.replace(OPEN, ''); if (shut !== t && enough(shut)) t = shut;
    if (t === s || !t) break;
  }
  return s;
}

/** What's the shop's in the bank's text, and whether the bank stopped inside its last word, or right after it. Worked out once for each text: it's asked for many times. */
const parts = new Map<string, { own: string; cut: boolean }>();
function partOf(raw: string): { own: string; cut: boolean } {
  let p = parts.get(raw);
  if (!p) {
    const whole = filled(raw), text = whole ?? ownText(raw), own = text.replace(/^FAWRY\s*\*\s*/i, '').replace(MACHINE_FIRST, '');
    p = { own, cut: whole ? /\p{L}$/u.test(own) : wasCut(raw) === 'word' && raw.replace(/\s+/g, ' ').trim().endsWith(text) };
    if (parts.size > 5000) parts.clear();
    parts.set(raw, p);
  }
  return p;
}
/** The bank's text without the payment company and the machine in front of it. */
export const ownPart = (raw: string) => partOf(raw).own;
export const cutShort = (raw: string) => partOf(raw).cut;
/** Does the bank's text say anything about a shop ("GEIDEA 0099321" doesn't)? */
export const saysNothing = (raw: string) => !wordsOf(ownPart(raw)).some(w => /\p{L}{2}/u.test(w) && !PAYS.test(w));

/** A chain as people call it. Credit for a phone is only Vodafone's when the bank says so. */
export const plainChain = (name: string, raw = '') => (PLAIN[name] === 'Vodafone' && /top ?-?up|recharge/i.test(raw) && !/voda/i.test(raw) ? RECHARGE : PLAIN[name] ?? name);
/** What a place is called on screen when nobody named it: from the name Millim kept, and the bank's text when there is one. */
export function shownName(name: string, raw?: string): string {
  const tidy = tidyName(name); if (isChain(tidy) || tidy in PLAIN) return plainChain(tidy, raw); if (saysNothing(tidy)) return tidy;
  const same = !!raw && wordsOf(ownText(raw)).join('') === wordsOf(tidy).join('');   // (a closed month may keep an older name for it)
  const own = same ? titleCase(tidyName(ownPart(raw!))) : tidy.replace(/^FAWRY\s*\*\s*/i, '').replace(MACHINE_FIRST, '');
  return tidyEnd(own, same && cutShort(raw!)) || tidy;
}

/** Malls and streets a branch is named after, which have words of other names in them; also cut short. */
const MALL = /[\s\-–_]+(?:MALL OF (?:E|A)\p{L}*|MOE|MOA|CITY ST(?:A|AR|ARS)?|CITY CENT\p{L}*(?: \p{L}+)?|(?:CAIRO )?FEST(?:I|IV|IVAL)?(?: C\p{L}*)?|DANDY(?: ME\p{L}*)?(?: MA\p{L}*)?|ARKAN(?: PL\p{L}*)?|POINT 90|HYDE P\p{L}*|PARK ST(?:REET)?|DISTRICT \d+|U VENUES|9 ST|90 ST(?:REET)?|MARASSI.*|NORTH CO(?:A|AS|AST)?)$/iu;
// areas whose names are words of their own: "Little Stars", "Vape Point"
const ALSO_WORDS = new Set('STARS FESTIVAL POINT MIRAGE GALLERIA ARABIA MARINA STANLEY MIAMI SPORTING RAMADAN DAHAB HYDE TIVOLI PARK PLAZA CLUB CENTER CENTRE TOWER GATE WALK'.split(' '));
const TOKEN = /[\p{L}\p{M}'’`´]+|\d+|[&+]/gu;
/** Without the area or the mall a branch is in: "Corner Bakery Nasr City" → "Corner Bakery". Only when a name of its own is left. `cut`: its last word may be the beginning of an area. */
export function withoutBranch(name: string, cut = false): string {
  const open = (s: string) => UNFINISHED.test(s) || OPEN.test(` ${s}`), mall = name.replace(MALL, ''); if (mall !== name && enough(mall) && !open(mall)) return mall;
  const w = wordsOf(name), k = beforeArea(w, !cut); if (!k || w.slice(k.length).every(x => ALSO_WORDS.has(x) || x.length < 3)) return name;
  const last = [...name.matchAll(TOKEN)][k.length - 1], s = last ? name.slice(0, last.index + last[0].length) : name;
  // ("Super Market Maadi" keeps its area: it's all that tells it from the one in Dokki. Half an area tells nothing)
  return !open(s) && (ownWords(wordsOf(s)).length || cut && !isArea(w.at(-1)!) && enough(s)) ? s : name;
}
