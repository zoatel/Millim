/**
 * People's names in English letters, for showing: the bank often writes them only in Arabic ("محمد ا**** سمير" → "Mohamed A.
 * Samir"). Worked out here, by a table of Egyptian names and then by the letters. No name is sent anywhere. What the bank wrote
 * stays what a person is known by (rules.ts), and is still found by searching.
 */
import { titleCase } from '../categorize/merchants.ts';
import { isWhole } from '../categorize/names.ts';
import { bareName, mayBeCut, nameLetters } from './rules.ts';

const ARABIC = /[ء-ي]/;
/** One spelling of each Arabic letter: "أحمد" and "احمد", "هبة" and "هبه", "على" and "علي". */
const letters = (w: string) => w.normalize('NFKC').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ـ\u064b-\u0652\u0670]/g, '');

/** Names many Egyptians have, by the alphabet, as they usually write them. Two words on one side are for names of two words ("عبد الله"). */
const TABLE = `ابتسام Ebtsam ابراهيم Ibrahim ابياري Ebiary احلام Ahlam احمد Ahmed ادم Adam ادهم Adham اروي Arwa اسامه Osama اسحاق Isaac اسراء Esraa اسلام Eslam
  اسماء Asmaa اسماعيل Ismail اشرف Ashraf اعتماد Etmad اكرم Akram الاء Alaa الدين Eldin اماني Amany امجد Amgad امل Amal امنيه Omnia امير Amir اميره Amira
  اميمه Omayma امين Amin انجي Engy انس Anas انور Anwar اياد Eyad ايمان Eman ايمن Ayman ايناس Enas ايه Aya ايهاب Ehab ايوب Ayoub باسل Bassel باسم Bassem
  بثينه Bothayna بحيري Beheiry بدر Badr بدوي Badawy برعي Borai بسمه Basma بسنت Bassant بطرس Botros بكر Bakr بكري Bakry بلال Belal بنا Banna بهاء Bahaa
  بول Paul بيتر Peter بيشوي Bishoy بيومي Bayoumy تادرس Tadros تامر Tamer تسنيم Tasneem تقي Toka توفيق Tawfik تيمور Taymour جابر Gaber جاد Gad
  جادالله Gadallah جبر Gabr جرجس Girgis جلال Galal جمال Gamal جمعه Gomaa جمل Gamal جميل Gamil جميله Gamila جنا Jana جندي Gendy جني Jana جودي Judy
  جورج George جون John جوهري Gohary جيهان Gihan حاتم Hatem حازم Hazem حافظ Hafez حامد Hamed حبشي Habashy حبيبه Habiba حجاج Haggag حجازي Hegazy
  حداد Haddad حسام Hossam حسان Hassan حسن Hassan حسني Hosny حسنين Hassanein حسونه Hassouna حسين Hussein حسيني Husseiny حشمت Heshmat حفني Hefny حلمي Helmy
  حلواني Halawany حماد Hammad حماده Hamada حمدان Hamdan حمدي Hamdy حمزه Hamza حنان Hanan حنفي Hanafy حنين Haneen حيدر Haidar خالد Khaled خديجه Khadija
  خضر Khedr خطيب Khatib خلاف Khallaf خلف Khalaf خلفالله Khalafallah خلود Kholoud خليفه Khalifa خليل Khalil خميس Khamis خولي Kholy خيري Khairy
  دارين Darine داليا Dalia داود Dawoud درويش Darwish دسوقي Dessouky دعاء Doaa دمرداش Demerdash دمنهوري Damanhoury دنيا Donia دويدار Dowidar دياب Diab
  ديب Deeb ديك Deek دينا Dina رءوف Raouf رؤوف Raouf رؤي Roaa راشد Rashed راضي Rady راغب Ragheb رافت Raafat رامي Ramy رانيا Rania راويه Rawya ربيع Rabie
  رجب Ragab رحاب Rehab رحمه Rahma رزق Rizk رزقالله Rizkallah رشاد Rashad رشدي Roshdy رشيد Rashid رضا Reda رغد Raghad رفاعي Refaei رفعت Refaat رقيه Rokaya
  رمضان Ramadan رنا Rana رنيم Raneem روان Rawan رياض Riad ريم Reem ريهام Riham زاهر Zaher زغلول Zaghloul زكريا Zakaria زكي Zaki زهران Zahran زهره Zahra
  زيات Zayat زياد Ziad زيد Zaid زيدان Zidan زين Zein زينب Zeinab ساره Sara ساري Sary سالم Salem سامح Sameh سامي Samy سباعي Sebaei سحر Sahar سراج Serag
  سرحان Sarhan سرور Sorour سعاد Soad سعد Saad سعدي Saady سعود Saoud سعيد Said سقا Sakka سلام Sallam سلامه Salama سلطان Sultan سلمان Salman سلمي Salma
  سلوي Salwa سليم Selim سليمان Soliman سماح Samah سمره Samra سمير Samir سميره Samira سميه Somaya سناء Sanaa سنباطي Sonbaty سند Sanad سندس Sondos
  سهام Seham سهي Soha سهير Soheir سوزان Suzan سوسن Sawsan سويلم Sweilam سيد Sayed سيسي Sisi سيف Seif شادي Shady شاذلي Shazly شاعر Shaer شافعي Shafei
  شاكر Shaker شاهر Shaher شاهين Shahin شتا Sheta شحاته Shehata شديد Shedid شذي Shaza شربيني Sherbiny شرف Sharaf شرقاوي Sharkawy شروق Shorouk شريف Sherif
  شعبان Shaaban شفيق Shafik شكري Shoukry شلبي Shalaby شمس Shams شناوي Shennawy شنوده Shenouda شهاب Shehab شهد Shahd شوقي Shawky شيخ Sheikh شيرين Sherine
  شيماء Shimaa شيمي Shimy صادق Sadek صالح Saleh صاوي Sawy صباح Sabah صبحي Sobhy صبري Sabry صديق Sedik صعيدي Saidy صفاء Safaa صفوت Safwat صلاح Salah
  صليب Salib صياد Sayad ضياء Diaa ضيفالله Deifallah طارق Tarek طاهر Taher طلبه Tolba طلعت Talaat طنطاوي Tantawy طه Taha طيب Tayeb عائشه Aisha
  عابدين Abdeen عادل Adel عارف Aref عاصم Assem عاطف Atef عامر Amer عايشه Aisha عباس Abbas عبد Abd عبدالله Abdullah عبده Abdou عبود Abboud عبيد Ebeid
  عبير Abeer عثمان Osman عجمي Agamy عدوي Adawy عراقي Eraky عربي Araby عرفات Arafat عرفه Arafa عزام Azzam عزب Azab عزت Ezzat عزمي Azmy عزه Azza عزيز Aziz
  عسال Assal عشري Ashry عشماوي Ashmawy عصام Essam عطا Atta عطاالله Atallah عطار Attar عطوه Atwa عطيه Attia عفاف Afaf عفيفي Afifi علا Ola علاء Alaa
  علي Ali عليا Alia عماد Emad عمار Ammar عماره Emara عمر Omar عمران Omran عمرو Amr عناني Anany عنتر Antar عواد Awwad عوض Awad عوضالله Awadallah
  عويس Ewais عيد Eid عيسي Eissa غاده Ghada غازي Ghazy غالي Ghaly غانم Ghanem غريب Gharib غزالي Ghazaly غنيم Ghoneim غنيمي Ghoneimy فؤاد Fouad فادي Fady
  فار Far فارس Fares فاروق Farouk فاضل Fadel فاطمه Fatma فايز Fayez فايزه Fayza فتحالله Fathallah فتحي Fathy فتوح Fattouh فخراني Fakharany فرج Farag
  فرح Farah فرماوي Faramawy فريد Farid فريده Farida فقي Feky فكري Fekry فهد Fahd فهمي Fahmy فواد Fouad فوده Fouda فوزي Fawzy فيروز Fayrouz فيومي Fayoumy
  قاسم Kassem قاضي Kady قرشي Korashy قصاص Kassas قطب Kotb قنديل Kandil كارما Karma كاشف Kashef كامل Kamel كردي Kordy كرم Karam كريم Karim كساب Kassab
  كمال Kamal كنزي Kenzy كوثر Kawthar كيرلس Kyrillos لؤي Loay لبني Lobna لبيب Labib لجين Logain لطفي Lotfy لمي Lama لمياء Lamiaa لوي Loay لويس Louis
  ليث Laith ليثي Leithy ليلي Laila لينا Lina مؤمن Moamen ماجد Maged ماجده Magda مازن Mazen مالك Malek مامون Mamoun ماهر Maher مايا Maya مبارك Mubarak
  متولي Metwally مجاهد Megahed مجدي Magdy محروس Mahrous محسن Mohsen محمد Mohamed محمدي Mohamady محمود Mahmoud محي Mohy محيي Mohy مختار Mokhtar
  مدحت Medhat مديحه Madiha مراد Mourad مرسي Morsy مرشدي Morshedy مرفت Mervat مرقس Markos مروان Marwan مروه Marwa مريم Mariam مسعد Mosaad مسعود Massoud
  مشرف Moshref مصباح Mosbah مصري Masry مصطفي Mostafa معاذ Moaz معتز Moataz معتصم Moatassem مغربي Maghraby مكاوي Mekkawy مكرم Makram مكي Makky ملاك Malak
  ملك Malak ممدوح Mamdouh منار Manar منال Manal منشاوي Menshawy منصور Mansour منعم Moneim منه Menna منهالله Mennatallah مني Mona
  منياوي Meniawy منير Mounir مها Maha مهاب Mohab مهدي Mahdy مهند Mohanad موريس Maurice موسي Moussa مومن Moamen مي Mai ميار Mayar ميخائيل Mikhail
  ميرفت Mervat ميشيل Michel ميلاد Milad مينا Mina ناجي Nagy نادر Nader نادي Nady ناديه Nadia ناصر Nasser ناهد Nahed نبيل Nabil نجاح Nagah نجار Naggar
  نجلاء Naglaa نجم Negm نجوي Nagwa نجيب Naguib نحاس Nahas ندي Nada نرمين Nermine نسرين Nesreen نسمه Nesma نسيم Nessim نصار Nassar نصر Nasr
  نصرالله Nasrallah نصير Noseir نعمه Neama نعيم Naeem نمر Nemr نها Noha نهله Nahla نهي Noha نوال Nawal نوح Nouh نور Nour نورا Noura نوران Nouran
  نوره Noura نورهان Nourhan نيره Nayera نيفين Niveen هاجر Hagar هارون Haroun هاله Hala هاني Hany هايدي Heidi هبه Heba هبهالله Hebatallah هدي Hoda
  هشام Hisham هلال Helal همام Hammam هنا Hana هناء Hanaa هند Hend هواري Hawary هيثم Haitham هيكل Heikal وائل Wael واصف Wassef وجدي Wagdy وجيه Wagih
  وحيد Wahid وديع Wadie ورداني Wardany ورده Warda وسام Wessam وسيم Wassim وفاء Wafaa وكيل Wakil ولاء Walaa وليد Walid وهبه Wahba يارا Yara ياسر Yasser
  ياسمين Yasmine ياسين Yassin يحيي Yehia يس Yassin يسرا Yosra يسري Yousry يسين Yassin يعقوب Yacoub يمني Yomna يوسف Youssef يونس Younes`;
/** Word, name, word, name… as a table. */
const table = (text: string) => { const t = text.split(/\s+/), out = new Map<string, string>(); for (let i = 0; i + 1 < t.length; i += 2) out.set(letters(t[i]), t[i + 1]); return out; };
const KNOWN = table(TABLE);
/** What follows "عبد ال": the servant of the Merciful, the Mighty… as it's written after "Abdel". */
const AFTER_ABD = table('رحمن rahman رحيم rehim عزيز aziz مجيد meguid حميد hamid فتاح fattah سلام salam حليم halim كريم karim لطيف latif ناصر nasser هادي hady وهاب wahab غني ghany قادر kader منعم moneim مقصود maksoud محسن mohsen رازق razek رزاق razek جواد gawad جليل galil حكيم hakim خالق khalek رءوف raouf رؤوف raouf ستار sattar سميع samie شافي shafy صبور sabour صمد samad ظاهر zaher عال aal عاطي aaty عظيم azim عليم alim غفار ghaffar فضيل fadil قوي kawy مالك malek ملك malek مطلب motaleb معبود maabood معز moez معطي moaty مولي mawla نبي naby نعيم naeem واحد wahed وارث wares ودود wadoud باري bary باقي baky باسط baset بديع badie تواب tawab جابر gaber حافظ hafez حفيظ hafiz حق hak حي hay رشيد rashid رافع rafea');

const CONSONANT: Record<string, string> = { ب: 'b', ت: 't', ث: 'th', ج: 'g', ح: 'h', خ: 'kh', د: 'd', ذ: 'z', ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z', غ: 'gh', ف: 'f', ق: 'k', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', پ: 'p', چ: 'g', ڤ: 'v' };
/** A name nobody put in the table, letter by letter. Short vowels aren't written in Arabic, so an "a" goes where one is needed to say it. */
function spelled(word: string): string {
  const w = letters(word), hard = (x = '') => x in CONSONANT;
  let out = '', run = 0, vowel = false;                   // run: consonants in a row, without a vowel between them
  const say = (x: string, isVowel: boolean) => { out += x; vowel = isVowel; run = isVowel ? 0 : run + 1; };
  for (let i = 0; i < w.length; i++) {
    const c = w[i], first = !i, next = w[i + 1], last = next === undefined, after = w[i + 2];
    if (c === 'ه' && last) { if (!vowel) say('a', true); }                                       // the end of "حمزه"
    else if (hard(c)) { say(CONSONANT[c], false); if (hard(next) ? first || run > 1 || after === undefined : first && /[وي]/.test(next ?? '') && after === 'ا') say('a', true); }
    else if (c === 'ا') { if (!vowel) say('a', true); }
    else if (c === 'و') {
      if (!vowel && !first && next === 'ي' && after === undefined) say('aw', false);               // "بدوي"
      else if (first || vowel || /[اي]/.test(next ?? '')) { say('w', false); if (first && hard(next)) say('a', true); } else say('ou', true);
    } else if (c === 'ي') {
      if (last) say('y', true); else if (first || vowel || /[او]/.test(next)) { say('y', false); if (first && hard(next)) say('a', true); } else say('i', true);
    } else if (c === 'ع') { if (!vowel && !/[او]/.test(next ?? '')) say(first && next === 'ي' ? 'e' : 'a', next !== 'ي'); }
    else if (c === 'ؤ') say('o', true);
  }
  return out;
}
const cap = (s: string) => s && s[0].toUpperCase() + s.slice(1);

const done = new Map<string, string>();
/** How a word is spelled in the person's own other names (`own`), or in anyone's (`like`): better than working it out. */
export interface Spelled { own?: (word: string) => string | undefined; like?: (word: string) => string | undefined }
/** One Arabic word of a name. */
function word(w: string, { own, like }: Spelled = {}): string {
  const s = letters(w), known = own?.(w) ?? KNOWN.get(s) ?? like?.(w); if (known) return known;
  let out = done.get(s);
  if (out === undefined) {
    const abd = s.match(/^عبدال(.{2,})$/)?.[1], the = s.match(/^ال(.{2,})$/)?.[1], father = s.match(/^ابو(.{3,})$/)?.[1];
    out = abd ? `Abdel${AFTER_ABD.get(abd) ?? (KNOWN.get(abd) ?? spelled(abd)).toLowerCase()}` : the ? `El ${KNOWN.get(the) ?? cap(spelled(the))}` : father ? `Abou ${word(father)}` : cap(spelled(s));
    if (done.size > 5000) done.clear();
    done.set(s, out);
  }
  return out;
}

/** "م****" is someone whose name begins with M. */
function initial(w: string): string {
  const c = letters(w).replace(/^\*+/, '')[0]; if (!c) return '';
  return `${/[a-z]/i.test(c) ? c.toUpperCase() : c === 'ا' || c === 'ع' ? 'A' : c === 'و' ? 'W' : c === 'ي' ? 'Y' : cap(CONSONANT[c] ?? '')}.`;
}

/** Words that go with the next one: "عبد الرحمن", "ابو بكر". And the one that goes with the word before it: "هبة الله". */
function joined(name: string): string[] {
  const out: string[] = [];
  for (const w of name.split(/[\s.,_\-]+/).filter(Boolean)) {
    const before = out.at(-1);
    if (before && /^عبد$/.test(letters(before)) && /^ال/.test(letters(w))) out[out.length - 1] = before + w;
    else if (before && /^الله$/.test(letters(w)) && ARABIC.test(before) && !before.includes('*')) out[out.length - 1] = before + w;
    else if (before && /^(?:ابو|ال)$/.test(letters(before))) out[out.length - 1] = before + w;
    else out.push(w);
  }
  return out;
}

// ---- the last word of a name in English letters, where the bank may have stopped ----
/** What's left of a name when only its sounds count: "Tawfek" and "Tawfik" are one. */
const sounds = (w: string) => w.replace(/(.)\1/g, '$1').replace(/(?<=.)[aeiouy]/g, '');
const LATIN = [...new Set([...KNOWN.values()].map(w => w.toLowerCase()).filter(w => !/^(?:abd|eldin)$/.test(w)))], SAID = new Set(LATIN.map(sounds)), SERVANT = new Set([...AFTER_ABD.values()].map(sounds));
/** The word if it's a whole one, finished if it can only be one name ("Ibrahi"), and nothing when it can't be told ("Shah"). */
function ending(w: string): string | undefined {
  if (isWhole.has(w.toUpperCase())) return w;
  const s = w.toLowerCase(), abd = s.match(/^abd[aeu]l(.{4,})$/)?.[1], [, the = '', x] = abd ? ['', '', ''] : s.match(/^((?:el|al)(?=.{4}))?(.*)$/)!;
  if (abd) return SERVANT.has(sounds(abd)) ? w : undefined;
  const longer = LATIN.filter(k => k.startsWith(x) && k !== x);
  if (LATIN.includes(x) ? x.length > 4 || !longer.length : x.length > 4 && SAID.has(sounds(x))) return w;
  return x.length > 3 && longer.length === 1 ? the + longer[0] : undefined;
}

/**
 * A person's name in English letters, each word with a capital. `cut`: leave out a last word the bank may have cut short
 * (when there's enough without it), unless it's a whole name everybody knows.
 */
export function inEnglish(name: string, { cut = false, ...how }: { cut?: boolean } & Spelled = {}): string {
  const bare = bareName(name); if (!ARABIC.test(bare) && !bare.includes('*')) {
    const w = bare.split(/\s+/); if (cut && mayBeCut(bare) && w.length > 2) { const end = ending(w.pop()!); if (end) w.push(end); }
    return titleCase(w.join(' '));
  }
  const words = joined(bare).map(w => (letters(w) === 'عبدا' ? 'عبدالله' : w)), last = letters(words.at(-1) ?? '');   // (a PDF loses the one sign that "لله" is printed with)
  const whole = (w: string) => KNOWN.has(w) || AFTER_ABD.has(w.replace(/^عبدال/, '')) && w.startsWith('عبدال');
  if (ARABIC.test(last) && mayBeCut(bare) && words.length > 1 && !whole(letters(words.at(-1)!)) && !last.includes('*')) {
    const could = last.length > 3 ? [...KNOWN.keys()].filter(k => k.startsWith(last)) : [];
    if (could.length === 1) words[words.length - 1] = could[0]; else if (words.length > 2 || last.length < 4) words.pop();   // "ابراهي" is Ibrahim; "الج" is anybody's
  }
  return words.map(w => (w.includes('*') && !/^\*+[ء-ي]{3,}$/.test(w) ? initial(w) : ARABIC.test(w) ? word(w.replace(/\*/g, ''), how) : titleCase(w.replace(/\*/g, '')))).filter(Boolean).join(' ') || titleCase(bare);
}
/** A transfer with someone nobody has named yet, with their name in English letters and without a word the bank cut; what it wrote stays in `counterparty`. */
export const readablePerson = <T extends { merchant: string; counterparty?: string }>(e: T): T =>
  (e.counterparty && (ARABIC.test(e.merchant) || mayBeCut(e.merchant)) && nameLetters(e.merchant) === nameLetters(e.counterparty) ? { ...e, merchant: inEnglish(e.merchant, { cut: true }) } : e);
