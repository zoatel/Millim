/**
 * A category guessed from a word in a place's name ("... Pharmacy" → Health), in English, Arabic and Arabic written in
 * Latin letters. Offered to the person, or one of the votes when Millim sorts places (ai.ts): a word alone can mislead. Chains that are certain are
 * in chains.ts; merchants.ts which also uses these words to tell a chain from another kind of place with its name ("Orange Pharmacy").
 */
import type { Category } from './merchants.ts';

// Kinds of place whose other words mislead ("Pharmacy College", "Hotel Restaurant"): offered only when nothing else in the name disagrees.
const KINDS: [Category | undefined, RegExp][] = [
  ['Education', /\bschool|academ|universit|\bcolleges?\b|\bfaculty|\binstitute|kinder ?garten|nurser(?:y|ies)|\bmadrasa|مدرسة|مدارس|جامعة|أكاديمية|اكاديمية|كلية|معهد|حضانة/i],
  ['Travel', /\bhotels?\b|\bhostel|\bresorts?\b|travel|\btours?\b|\btourism|air ?lines?\b|\bairways\b|فندق|سياحة|للطيران/i],
  ['Beauty & Care', /\bsalons?\b|barber|coiffeur|hair ?(?:dress|styl|cut)|كوافير|حلاق|صالون/i],
  ['Clothing', /laundr|dry ?clean|مغسلة|تنظيف جاف/i],
  [undefined, /\bbanks?\b|\batm\b|real estate|\bequipments?\b|بنك|عقارات/i],   // no category fits these
];

// the first line that fits wins: what can't be anything else comes first ("Coffee Machine Clinic", "Books Juice Bookstore")
const WORDS: [Category, RegExp][] = [
  ['Health', /pharmac|\bphar(?:m|ma|maci?|mc)?\b|saydal|saidal|sydal|(?<!auto |car )clinic|\bclini?\b|\bhospi?t?a?\b|eye cent|hosp[iy]?tal|hosbital|must?ashfa|mostashfa|(?<!coffee |espresso |['’])\blabs?\b|laborator|\bscan\b|radiolog|x ?-?rays?\b|\bdent(?:al|ist|istry|o|s)?\b|orthodon|\bmedical (?:cent|care|group|park|complex)|\bmedicare\b|poly ?clinic|\boptic(?:s|al|als)?\b|optician|eye ?wear|eye ?glass|phy?i?sio?(?:cal)? ?therap|\bphysio\b|\byoga\b|\bpilates\b|\bvitamins?\b|\bdermat|\bgyms?\b|fitness|cross ?fit|صيدل|صيديل|مركز طب[يى]|المركز الطب[يى]|الوحدة الصحية|للعيون|مستشف|عياد(?:ة|ات)|معامل|تحاليل|(?:^| )[أا]شعة|بصريات|نظارات|[أا]سنان|(?:^| )جيم(?: |$)|(?:ال|لل)ت[أا]مين الصحي/i],
  ['Groceries', /super ?mar[ck]et|\bsuper ?ma?r?k?e?\b|super ?mkt|hyper ?mar[ck]et|\bhyper\b|mini ?mar(?:t|ket)|\bgrocer|سوبر ?م(?:ا)?ركت|هايبر|بقال/i],
  ['Shopping', /book ?(?:s|shops?|stores?)\b|\bmaktab(?:a|et|at)\b|stationa?er|مكتبة|مكتبه|\bpets?\b|jewel|مجوهرات/i],
  ['Transport', /\bpetrol|\bfuel\b|gas ?station|\bbenz(?:in|ine|ina)\b|\bgarage\b|\bgarag\b|\bparking\b|car ?(?:park|wash|care|service|rent|repair)|\btaxi\b|\bcab\b|\bscooters?\b|\btaxis\b|\blimousine|bus ?(?:station|stop|ticket)|\brailways?\b|\btyres?\b|\btires?\b|\b(?:auto|car) clinic|\bauto ?(?:service|repair|care|parts|motive)|\bmechanic|\bservice cent(?:er|re)\b|\btoll\b|بنزين|محطة وقود|للوقود|جراج|باركنج|سيارات|كاوتش|تاكسي|ليموزين|طيران|(?:^| )قطار|السكة الحديد|غسيل عرب|ميكانيكي/i],
  ['Food & Drinks', /caff?[eé]s?\b|\bkafe\b|\bcoff?ees?\b|\bcoffe?\b|coffee ?shop|\b[kq]a?hwa|\bahwa\b|resta?u?ra?u?nt|\bresta(?:u|ur|ura|uran)?\b|resturant|restaurante|\brest\b|\bresto\b|\bmat[a']?3?am\b|\bmata[ae]?em\b|mataeim|grill|\bbbq\b|barbe[cq]ue|mashw[iy]|\bmashawy|pizz[ae]|burger|\bburge?\b|kou?sh[ae]?r[iy]|koushary|kushar[iy]|\bfoul\b|fal[ae]fel|\bta3?a?mm?eya|baker(?:y|ies)|\bbaker?\b|\bbakes\b|\bbaguette|\bbread\b|\bpancakes?\b|\bspaghetti|\bsam[ae]k\b|\basmak\b|makhbaz|\bfurn\b|pat+iss?er|pastr(?:y|ies)|\bhala?w(?:any|ani|iyat|eyat|yat)\b|\bsweets\b|desserts?|\bkunaf|\bkonaf|\bbasbousa|\btort[ae]t?\b|\bkahk\b|\bcocoa\b|\bchocolat|\bbreakfast\b|\bbrunch\b|\bbake ?shop\b|\bsalads?\b|\bmana[qk]ish|\bmano?u?sheh?\b|\bbubble tea\b|\b[kq]?ahwet\b|\bfat?att?r[iy]\b|\bfate?yer\b|\bft[ei]+ra\b|\bsobia\b|\bmeshw[ei]|\bhaty\b|\bpopcorn\b|\bcakes?\b|cup ?cake|do(?:ugh)?nuts?\b|\bcookies?\b|waffle|cr[eê]pes?\b|\bjuices?\b|\b3?aseer\b|smoothie|ice ?cream|gelat[oe]|\bkitchen\b|canteen|\bmensa\b|cafet[eé]ria|chicken|\bfried\b|broast|sushi|\bk[ae]b+a?[bp]|\bkofta|hawawsh[iy]|fet+[ei]+r|shaw[ae]?rma|shawirma|sand[wo]w?itch|sandwich|\broaster[ys]?|\bnoodles?\b|\bpasta\b|\bsteak|sea ?food|\bdiner\b|\bbistro\b|hot ?dogs?\b|\btea ?house|\bfood ?court|fast ?foods?\b|\bkebd[ae]|مطعم|مطاعم|كافي(?:ه|ة)|كافيه|كوفي|قهوة|مقهى|مخبز|مخابز|مخبوزات|[أا]سماك|(?:^| )سمك|مسمط|(?:^| )حات[يى]|(?:^| )فرن(?: |$)|[أا]فران|حلوان[يى]|حلويات|كشر[يى]|بيتزا|برجر|(?:^| )فول(?: |$)|فلافل|طعمية|كباب|كبابجي|كفتة|مشويات|مشوي|حواوشي|فطير|فطاطري|شاورما|سندوتش|ساندوتش|كريب|وافل|عصير|عصائر|[آأا]يس كريم|جيلاتي|كافتيريا|كافتريا|دجاج|فراخ|سوشي|ماكولات|م[أا]كولات/i],
  ['Groceries', /mar[ck]ets?\b|\bmarke?\b|\bmarkt\b|\bmkt\b|\bmart\b|\bfoods\b|\bfruits?\b|vegetables?|\bveg\b|\bmeats?\b|\bkhod(?:ar|ra)\b|\bfak(?:ha|a?ha)ny\b|butcher|\bg[ae]zz?ar(?:a|et)?\b|\bjazz?ar(?:a|et)?\b|\bpoultry\b|\bdair(?:y|ies)\b|\balban\b|\bba[kq2]+ala\b|\bspices?\b|\b[a3]*t+ara\b|convenience|co ?-?op (?:market|store)|ماركت|خضار|خضروات|خضراوات|فاكهة|فواكه|فاكهانى|فكهانى|فكهاني|فاكهاني|جزار|لحوم|طيور|دواجن|[أا]لبان|عطارة|مقلة|بقاله/i],
  ['Clothing', /fashion|\bfash(?:i|io)\b|\bcloth(?:es|ing)\b|wear\b|\bshoes?\b|sneaker|boutique|\bjeans\b|\bdenim\b|tailor|textile|lingerie|\bhijabs?\b|\babayas?\b|\bfabrics?\b|\bsuits\b|\bscarf|scarves|\bsocks\b|ملابس|[أا]زياء|[أا]حذية|شوز|(?:^| )شنط|[أا]قمشة|حجاب|عبايات|ترزي/i],
  ['Entertainment', /cinema|theat(?:re|er)s?\b|\bgaming\b|\bgames?\b|play ?station|play ?ground|kids ?area|billiard|bowling|\bmuseum|\baqua ?park|water ?park|\bzoo\b|escape (?:the )?room|\b(?:go ?)?kart(?:ing|s)?\b|trampoline|\bconcerts?\b|sporting club|\bpadel\b|\btickets?\b|سينما|مسرح|متحف|ملاهي|بلايستيشن/i],
  ['Government & Fees', /ministry|\bgov\b|government|\btraffic\b|\bcustoms\b|notary|passports?\b|\bcourt of|prosecution|\btax(?:es)? (?:auth|dep|off)|municipal|consulate|embassy|visa ?(?:center|centre|appl)|وزارة|(?:^| )مرور(?: |$)|(?:إ|ا)دارة المرور|شهر عقاري|الشهر العقاري|الجوازات|ضرائب|محكمة|نيابة|جمارك|سفارة|قنصلية/i],
  ['Bills & Phone', /telecom|recharge|top ?-?up|\binternet\b|\badsl\b|electric(?:ity)? (?:co|dist|bill)|electricity|\bwater (?:co|bill|and)|\bgas (?:bill|co)\b|bill ?pay|\bbills?\b|\binsurance\b|\btakaful\b|شركة كهرباء|كهرباء (?:مصر|شمال|جنوب|القاهرة|الاسكندرية)|شحن رصيد|فواتير|فاتورة|اتصالات|شركة مياه|مياه الشرب|غاز طبيعي|ت[أا]مين/i],
  ['Charity', /charit|\bfoundation\b|donat|\bmosque\b|\bmasjid\b|\bchurch\b|\bzakat\b|\bsadaqa|orphan|جمعية .*خير|خيرية|تبرع|زكاة|صدقة|مسجد|كنيسة|[أا]يتام/i],
  ['Shipping', /shipping|courier|express ?post|\bpost office|\bcargo\b|\blogistics\b|شحنات|للشحن|مكتب بريد/i],
  ['Beauty & Care', /perfum|parfum|cosmetic|make ?up\b|\bbeauty\b|skin ?care|\bspa\b|\bnails?\b|\blash(?:es)?\b|\bhair\b|make ?over\b|\boud\b|\bskin\b|عطور|تجميل/i],
  ['Shopping', /electronics?\b|\belectric(?:al)? (?:app|tool|sup|store)|appliance|\bmobiles?\b|\bphones?\b|computers?\b|laptops?\b|furnitures?\b|\bfurnish|home ?ware|house ?ware|mattress|\bflowers?\b|florist|\btoys?\b|\bgifts?\b|souvenir|bazaa?r\b|\bvapes?\b|\btobacco|\bsmoking\b|\bwatches\b|hard ?ware|\bpaints?\b|ceramics?\b|\bcarpets?\b|curtain|\blighting\b|\bcamera|sport(?:s|ing) (?:goods|store|shop)|موبايل|محمول|كمبيوتر|[أا]جهزة كهربائية|[أا]دوات (?:كهربائية|منزلية|صحية)|[أا]ثاث|موبيليا|مفروشات|(?:^| )زهور|هدايا|لعب (?:[أا]طفال|ال)|سجاد|ستائر|سيراميك|بويات|دهانات|خردوات|بازار/i],
  // what's left, when nothing else in the name says more
  ['Education', /\blearning\b|\btraining\b|\bcourses?\b/i],
  ['Food & Drinks', /\blounge\b/i],
  ['Health', /^dr\b|\bdoctors?\b|^د\.|(?:^| )دكتور/i],
];

/** Another kind of place than its name's other words say. */
export const otherKind = (text: string) => KINDS.some(([, re]) => re.test(text));

export function suggestCategory(...names: (string | undefined)[]): Category | undefined {
  const text = names.filter(Boolean).join(' ').replace(/[_*]+/g, ' '), word = WORDS.find(([, re]) => re.test(text))?.[0], kinds = KINDS.filter(([, re]) => re.test(text));
  if (!kinds.length) return word;
  return kinds.length === 1 && (!word || word === kinds[0][0]) ? kinds[0][0] : undefined;
}
