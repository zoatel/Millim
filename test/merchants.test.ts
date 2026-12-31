import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAINS } from '../src/categorize/chains.ts';
import { categorize, cleanMerchant, tidyName } from '../src/categorize/merchants.ts';
import { suggestCategory } from '../src/categorize/suggest.ts';

// Made up, in the shapes the bank uses: cut at 15 letters in an SMS and at 20 to 25 on a statement, a payment company in front,
// the city and its area code behind, branch and terminal numbers, legal endings.
const RIGHT: Record<string, string> = {
  Subscriptions: `APPLE.COM/BILL = Apple (App Store); APPLE.COM BILL CORK = Apple (App Store); ITUNES.COM/BILL = Apple (App Store); GOOGLE *YouTubePremium = YouTube Premium; Google YouTube Mountain View = YouTube Premium; NETFLIX.COM 866-579 = Netflix; NETFLIX INTERNATIONAL B.V Amsterdam = Netflix
    DISNEY+ = Disney+; DISNEYPLUS 8887 = Disney+; DLO*Disney Plus = Disney+; SHAHID VIP DUBAI = Shahid; MBC SHAHID = Shahid; WATCH IT CAIRO = Watch iT; OSN+ DUBAI = OSN; ANGHAMI.COM = Anghami; PAYPAL *SPOTIFYAB = Spotify; SPOTIFY P1A2B3 Stockholm = Spotify; AMAZON PRIME EG CAIRO S 07E = Amazon Prime; AMZNPRIME EG = Amazon Prime
    OPENAI *CHATGPT SUBSCR SAN FRANCISCO = ChatGPT; ANTHROPIC SAN FRANCISCO = Claude; CLAUDE.AI SUBSCRIPTION = Claude; CURSOR, AI POWERED IDE = Cursor; PERPLEXITY AI INC = Perplexity; MIDJOURNEY INC. = Midjourney; ELEVENLABS.IO = ElevenLabs; X CORP. PAID FEATURES = X Premium
    GOOGLE *Google One = Google One; GOOGLE*GOOGLE STORAGE = Google One; GOOGLE *Google Play App = Google Play; iCloud+ 200GB = iCloud; MICROSOFT*MICROSOFT 365 P = Microsoft 365; MSBILL MICROSOFT*OFFICE 365 = Microsoft 365; Canva* I0123-456 = Canva; ADOBE *CREATIVE CLOUD = Adobe; NOTION LABS, INC. = Notion; FIGMA MONTHLY RENEWAL = Figma; GITHUB, INC. = GitHub
    LINKEDIN PRE 123456 = LinkedIn; DROPBOX*1A2B3C = Dropbox; DUOLINGO.COM = Duolingo; DISCORD* NITROMONTHLY = Discord; PATREON* MEMBERSHIP = Patreon; TWITCHINTERACTIVE = Twitch; NORDVPN.COM = VPN; HOSTINGER INTERNATIONAL = Domains and hosting; GODADDY.COM = Domains and hosting; NAME-CHEAP.COM = Domains and hosting; DIGITALOCEAN.COM = DigitalOcean; AWS EMEA aws.amazon.co = Amazon Web Services; VERCEL INC. = Vercel; COURSERA.ORG = Coursera; TINDER GOLD = Tinder; BUMBLE.COM = Bumble`,
  'Food Delivery': `talabat.com Cairo = Talabat; PAYMOB- Talabat CAIRO = Talabat; TALABAT DMCC = Talabat; ELMENUS.COM = elmenus; EL MENUS CAIRO = elmenus; MRSOOL = Mrsool; UBER *EATS = Uber Eats`,
  Groceries: `CARREFOUR MAADI CITY C = Carrefour; CARREFOUR ALEX CITY CENTRE ALEX = Carrefour; MAF CARREFOUR EXPRESS 41 GIZA = Carrefour; MAF HYPERMARKETS EGYPT = Carrefour; SPINNEYS CFC CAIRO E 07 = Spinneys; SPINNEY'S ARKAN = Spinneys; SEOUDI MARKET DOKKI GIZA = Seoudi; SEOUDI SUPERMARKET 12 = Seoudi; SEOUDI CAIRO = Seoudi
    METRO MARKETS ZAMALEK = Metro Market; METRO SUPERMARKET 21 = Metro Market; KHEIR ZAMAN 14 CAIRO = Kheir Zaman; KHAIR ZAMAN HELWAN = Kheir Zaman; KHIER ZAMAN = Kheir Zaman; KAZYON 4521 CAIRO = Kazyon; KAZYON-0231 = Kazyon; KAZION MARKET = Kazyon; BIM 1204 GIZA = BIM; BIM STORES LLC CAIRO = BIM; BIM1204 HARAM = BIM; GEIDEA KAZYON 77 = Kazyon
    AWLAD RAGAB MAADI = Awlad Ragab; AULAD RAGAB CO = Awlad Ragab; AWLAD RAJAB 6 = Awlad Ragab; RAGAB SONS SHOUBRA = Awlad Ragab; OSCAR MAADI = Oscar; OSCAR GRAND STORES HELIOPOLIS = Oscar; OSCAR SUPERMARKET = Oscar; GOURMET EGYPT.COM FOODS = Gourmet Egypt; GOURMET ZAMALEK = Gourmet Egypt; HYPERONE ZAYED = HyperOne; HYPER ONE 10TH OF RAMADAN = HyperOne
    LULU HYPERMARKET = Lulu; LULU CAIRO = Lulu; ALFA MARKET DOKKI = Alfa Market; FATHALLA MARKET SMOUHA ALEX = Fathalla; FATH ALLAH GOMLA MARKET = Fathalla; FATHALLAH ALEX = Fathalla; BREADFAST CAIRO = Breadfast; PAYMOB- Breadfa = Breadfast; INSTASHOP DMCC = InstaShop; RABBITMART = Rabbit; RABBIT EGYPT = Rabbit; TALABAT MART CAIRO = Talabat Mart
    CIRCLE K 24 CAIRO = Circle K; CIRCLE-K EGYPT 101 = Circle K; ON THE RUN MOBIL = On the Run; DINA FARMS 3 = Dina Farms; IMTENAN 7 NASR CITY = Imtenan; EMTENAN HEALTH SHOP = Imtenan; ABU AUF 33 = Abu Auf; ABOU AUF ALEX = Abu Auf; KHEDR EL ATTAR = Khedr El Attar; DRINKIES MAADI = Drinkies; GOMLA MARKETOBOUR CAIRO = Gomla Market; T S GOMLA MARKE = Gomla Market; GEIDEA SPINNEYS = Spinneys; KASHIER CARREFO = Carrefour`,
  'Food & Drinks': `MCDONALD'S 57 CAIRO = McDonald's; MCDONALDS ROXY = McDonald's; MC DONALDS HURGHADA = McDonald's; MACDONALDS TANTA = McDonald's; MANFOODS MCDONALDS = McDonald's; KFC 0123 CAIRO = KFC; KFC-ALEX SMOUHA = KFC; KENTUCKY FRIED CHICKEN = KFC; PIZZA HUT 044 = Pizza Hut; PIZZAHUT MANSOURA = Pizza Hut; DOMINO'S PIZZA NASR CITY = Domino's; DOMINOS CAIRO = Domino's
    PAPA JOHNS 12 = Papa John's; PAPA JOHN'S ZAYED = Papa John's; HARDEE'S TAHRIR = Hardee's; HARDEES 9 = Hardee's; BURGER KING CFC = Burger King; COOK DOOR 22 GIZA = Cook Door; COOKDOOR MOHANDESSIN = Cook Door; PAYMOB COOK DOO = Cook Door; MO'MEN 14 = Mo'men; MOMEN RESTAURANTS CAIRO = Mo'men; BUFFALO BURGER TANTA = Buffalo Burger; PAYMOB BUFFALO BURGE = Buffalo Burger; BAZOOKA FRIED CHICKEN = Bazooka; BAZZOKA HARAM GIZA = Bazooka
    GEIDEA BUTCHERS BURG CAIRO = Butcher's Burger; BUTCHER'S BURGER ZAYED = Butcher's Burger; PRIMO'S PIZZA MAADI = Primo's Pizza; PRIMOS ROXY = Primo's Pizza; SUBWAY 31 HELIOPOLIS = Subway; SUBWAY RESTAURANT = Subway; TEXAS CHICKEN = Texas Chicken; WHAT THE CRUST MAADI = What The Crust; MAISON THOMAS ZAMALEK = Maison Thomas; PIZZA KING 5 = Pizza King; LITTLE CAESARS = Little Caesars
    KOSHARY EL TAHRIR DOKKI = Koshary El Tahrir; KOSHARI TAHRIR 6 = Koshary El Tahrir; KUSHARY ELTAHRIR = Koshary El Tahrir; KOSHARY ABOU TAREK = Abou Tarek; KOSHARI ABO TAREQ CAIRO = Abou Tarek; ZOOBA ZAMALEK = Zooba; ZÖÖBA EATS = Zooba; GAD RESTAURANT 4 = Gad; GAD TANTA = Gad; ARABIATA SHABRAWY = Arabiata; EL SHABRAWY RESTAURANT = El Shabrawy; ABOU EL SID MAADI = Abou El Sid; ABO EL SEED = Abou El Sid; ABOU SHAKRA NASR CITY = Abou Shakra; ABO SHAKRA = Abou Shakra
    STARBUCKS 88 CAIRO FESTIVAL = Starbucks; STARBUCKSCOFFEE = Starbucks; GEIDEA STARBUCK = Starbucks; COSTA COFFEE 17 = Costa; COSTA CITY STARS = Costa; CILANTRO MOHANDESSIN = Cilantro; PAYMOB- Cilantr = Cilantro; TBS 14 CAIRO = TBS; THE BAKERY SHOP = TBS; BEANO'S CAFE = Beano's; CARIBOU COFFEE = Caribou Coffee; DUNKIN DONUTS 5 = Dunkin; KRISPY KREME ALMAZA = Krispy Kreme; CINNABON CFC = Cinnabon; PAUL MAADI 2 = Paul; PAUL BAKERY = Paul; ESPRESSO LAB EGYPT = Espresso Lab; 30 NORTH ROASTERY = 30 North; BROWN NOSE COFFEE = Brown Nose; TIM HORTONS = Tim Hortons
    LA POIRE 9 = La Poire; SIMONDS ZAMALEK = Simonds; TSEPPAS ROXY = Tseppas; NOLA CUPCAKES = Nola; B.LABAN 44 = B.Laban; BLABAN SMOUHA ALEX = B.Laban; MANDARINE KOUEIDER = Mandarine Koueider; MANDARINE KWEDER = Mandarine Koueider; BASKIN ROBBINS 8 = Baskin Robbins; MORI SUSHI MAADI = Mori Sushi; CHILI'S ZAYED = Chili's; T.G.I. FRIDAYS = TGI Fridays; TEST SHAWERMA HOUSE = Test Shawerma House`,
  Health: `EL EZABY PHARMACY GIZA = El Ezaby Pharmacy; ELEZABY PHARM 211 = El Ezaby Pharmacy; AL EZABY 19600 = El Ezaby Pharmacy; EL-EZABI PHARMACIES = El Ezaby Pharmacy; ELAZABY PHARMACY = El Ezaby Pharmacy; SEIF PHARMACY 31 = Seif Pharmacy; SEIF PHARMACIES ALEX = Seif Pharmacy; SEIF MAADI = Seif Pharmacy; 19011 PHARMACIES = 19011 Pharmacy; MISR PHARMACIES 20 = Misr Pharmacies; ROSHDY PHARMACIES = Roshdy Pharmacy; ROUSHDI PHARMACY = Roshdy Pharmacy
    DELMAR AND ATTALLA PHARM = Delmar & Attalla; TARSHOUBY PHARMACY MANSOURA = Tarshouby Pharmacy; EL TARSHOBY PHARMACIES = Tarshouby Pharmacy; CHEFAA.COM = Chefaa; YODAWY CAIRO = Yodawy; VEZEETA.COM = Vezeeta; AL BORG LABORATORIES = Al Borg; ALBORG SCAN MAADI = Al Borg; EL MOKHTABAR LAB = Al Mokhtabar; AL MOKHTABAR 12 = Al Mokhtabar; ALFA LABORATORIES = Alfa Lab; CAIRO SCAN = Cairo Scan; CLEOPATRA HOSPITAL = Cleopatra Hospital; DAR EL FOUAD HOSPITAL = Dar El Fouad; MAGRABI OPTICAL = Magrabi; GOLD'S GYM MAADI = Gold's Gym; SMART GYM ZAYED = Smart Gym; JOLY OPTICS = Joly Optics`,
  Transport: `UBER *TRIP = Uber; UBER BV Amsterdam = Uber; Uber Downtown = Uber; CAREEM RIDES = Careem; INDRIVE CAIRO = inDrive; IN-DRIVE = inDrive; DIDI RIDES EGYPT = DiDi; SWVL TECHNOLOGIES = Swvl; GO BUS TAHRIR = Go Bus; GOBUS ONLINE = Go Bus; BLUE BUS HURGHADA = Blue Bus; SUPERJET CAIRO = Super Jet; LINE 1 HELWAN CAIRO = Cairo Metro; LINE 2 SHOUBRA = Cairo Metro; CAIRO METRO TICKETS = Cairo Metro; RATP DEV MOBILITY CAIRO = Cairo Metro; EGYPTIAN NATIONAL RAILWAYS = Egyptian Railways; ENR TICKETS = Egyptian Railways
    TOTALENERGIES 118 = TotalEnergies; TOTAL MAADI = TotalEnergies; TOTAL GAS STATION = TotalEnergies; SHELL STATION RING ROAD = Shell; SHELL ZAYED 2 = Shell; MOBIL SERVICE STATION = Mobil; EXXON MOBIL EGYPT = Mobil; WATANIYA PETROLEUM = Wataniya; WATANEYA STATION SOKHNA = Wataniya; MISR PETROLEUM 45 = Misr Petroleum; EMARAT MISR SHARM = Emarat Misr; CHILLOUT SOKHNA = ChillOut; GASTEC MAADI = Gastec; FIT & FIX = Fit & Fix`,
  Shopping: `AMAZON MARKETPL = Amazon; AMAZON.EG CAIRO = Amazon; AMZN MKTP AE = Amazon; NOON.COM = Noon; NOON E COMMERCE = Noon; JUMIA EGYPT = Jumia; ALIEXPRESS.COM = AliExpress; TEMU.COM DUBLIN = Temu; B.TECH MANSOURA = B.TECH; BTECH-14 QENA = B.TECH; B TECH STORES = B.TECH; RAYA SHOP DOKKI = Raya; RAYA ELECTRONICS = Raya; 2B COMPUTER = 2B; 2B EGYPT CFC = 2B; TRADELINE STORES = Tradeline; DREAM 2000 ROXY = Dream 2000; COMPUME.COM.EG = Compu Me; SIGMA COMPUTER = Sigma Computer; SAMSUNG STORE CFC = Samsung
    IKEA CAIRO = IKEA; HOMZMART = Homzmart; ORIENTAL WEAVERS 9 = Oriental Weavers; EL TAWHEED WEL NOUR = Tawheed Wel Nour; TAWHID W ELNOOR = Tawheed Wel Nour; OMAR EFFENDI TANTA = Omar Effendi; RANEEN GIZA = Raneen; VIRGIN MEGASTORE = Virgin Megastore; DIWAN BOOKSTORES = Diwan; ALEF BOOKSTORES = Alef Bookstores; MINISO ARKAN = Miniso; MUMUSO = Mumuso; DECATHLON MAADI = Decathlon; ZARA HOME = Zara Home; EGYPT DUTY FREE SHOPS = Egypt Duty Free; TOYS R US = Toys R Us`,
  Clothing: `ZARA CITY STARS CAIRO = Zara; ZARA CFC 3801 = Zara; H&M MALL OF EGYPT = H&M; H & M 0512 = H&M; PULL & BEAR = Pull&Bear; PULLANDBEAR ALMAZA = Pull&Bear; BERSHKA 3120 = Bershka; LC WAIKIKI MANSOURA = LC Waikiki; LCW EGYPT = LC Waikiki; DEFACTO TANTA = DeFacto; MAX FASHION ALEX = Max; TOWN TEAM 55 = Town Team; TOWNTEAM.COM = Town Team; DALYDRESS = Dalydress; CONCRETE MAADI = Concrete; COTTONIL 14 = Cottonil; MOBACO COTTONS = Mobaco; RAVIN JEANS = Ravin; CARINA WEAR = Carina; CARINA 12 = Carina; TED MARCHINO = Ted Marchino
    ADIDAS OUTLET = Adidas; NIKE ALMAZA = Nike; PUMA CFC = Puma; SKECHERS ARABIA = Skechers; AMERICAN EAGLE OUTFIT = American Eagle; LEVI'S STORE = Levi's; MARKS & SPENCER = Marks & Spencer; MASSIMO DUTTI = Massimo Dutti; MANGO MALL OF ARABIA = Mango; SHEIN.COM = SHEIN; TRENDYOL = Trendyol; DEJAVU STARS = Dejavu; CENTREPOINT = Centrepoint; PAYMOB TOWN TEA = Town Team`,
  'Bills & Phone': `VODAFONE EGYPT = Vodafone / Mobile recharge; Bill Payment Vo = Vodafone / Mobile recharge; ORANGE EGYPT = Orange; ORANGE DSL = Orange; ORANGE CAIRO = Orange; Bill Payment Or = Orange; ETISALAT MISR = e& (Etisalat); E& EGYPT = e& (Etisalat); TELECOM EGYPT = WE; WE INTERNET = WE; TEDATA = WE; WE STORE MAADI = WE; FAWRY = Fawry; FAWRY PAY = Fawry; MYFAWRY APP = Fawry; FAWRY PLUS 12 = Fawry; AMAN E-PAYMENT = Aman; MASARY = Masary; PETROTRADE = Petrotrade (gas); TOWN GAS = Town Gas; NATGAS ALEX = Natgas
    NORTH CAIRO ELECTRICITY = Electricity; CANAL ELECTRICITY DIST = Electricity; VALU = valU; VALU CONSUMER FINANCE = valU; SOUHOOLA = Souhoola; SUHOULA = Souhoola; SYMPL = Sympl; HALAN = Halan; MNT-HALAN = Halan; AXA EGYPT = AXA; ALLIANZ LIFE = Allianz; KLIVVR = Klivvr`,
  Entertainment: `VOX CINEMAS MOE GIZA = VOX Cinemas; Google YouTube Super Mountain View = YouTube Super Chat; TICKETSMARCHE = TicketsMarche; TAZKARTI.COM = Tazkarti; RENAISSANCE CINEMA = Renaissance Cinemas; POINT 90 CINEMA = Point 90 Cinema; STEAM GAMES = Steam; STEAMGAMES.COM 425 = Steam; WL *STEAM PURCHASE = Steam; PLAYSTATION NETWORK = PlayStation; PSN*GAMES = PlayStation; XBOX GAME PASS = Xbox; MICROSOFT*XBOX = Xbox; EPIC GAMES = Epic Games; ROBLOX.COM = Roblox; KIDZANIA CAIRO = KidZania; RIOT* GAMES = Riot Games`,
  'Government & Fees': `EGYPTIAN CUSTOMS AUTHO GIZA = Egyptian Customs; BGOV 0123456789 = Government payment; EGYPTIAN TRAFFI = Traffic department; TRAFFIC PROSECUTION = Traffic department; E-FINANCE = e-Finance; VFS GLOBAL SERVICES = VFS Global; EGYPTIAN TAX AUTHORITY = Tax authority`,
  Shipping: `PAYMOB- Bosta CAIRO = Bosta; ARAMEX INTERNATIONAL = Aramex; DHL EXPRESS = DHL; FEDEX EGYPT = FedEx; MYLERZ = Mylerz; EGYPT POST = Egypt Post; ACCEPT SHIPBLU = ShipBlu; J&T EXPRESS = J&T Express`,
  Travel: `EGYPTAIR.COM = EgyptAir; EGYPT AIR 0771234 = EgyptAir; AIR CAIRO = Air Cairo; FLYNAS RIYADH = flynas; SAUDIA AIRLINES = Saudia; TURKISH AIRLINES = Turkish Airlines; BOOKING.COM AMSTERDAM = Booking.com; HOTEL AT BOOKING.COM = Booking.com; AIRBNB * HM123 = Airbnb; TRIP.COM = Trip.com; GETYOURGUIDE TICKETS = GetYourGuide`,
  'Beauty & Care': `SEPHORA CFC = Sephora; FACES CITY STARS = Faces; BATH & BODY WORKS = Bath & Body Works; MAC COSMETICS MOE = MAC Cosmetics; FLORMAR TANTA = Flormar`,
  Education: `UDEMY ONLINE COURSES = Udemy; BRITISH COUNCIL AGOUZA = British Council; IELTS EGYPT = IELTS; PEARSON VUE EXAMS = Pearson VUE`,
  Charity: `RESALA CHARITY = Resala; RESALA GIZA = Resala; EGYPTIAN FOOD BANK = Egyptian Food Bank; CCHE 57357 = 57357 Hospital; MAGDI YACOUB FOUNDATION = Magdi Yacoub; MISR ELKHEIR FOUNDATION = Misr El Kheir; ORMAN ASSOCIATION = Orman; DAR AL ORMAN = Orman; MERSAL FOUNDATION = Mersal; BAHEYA HOSPITAL = Baheya; BAHIYA FOUNDATION = Baheya; AHL MASR HOSPITAL = Ahl Masr`,
  Investing: `Thndr Cairo = Thndr; EFG HERMES = EFG Hermes; AZIMUT EGYPT = Azimut`,
};

/** Other places that share a word with a chain, or look like one. None of them has a category that's certain. */
const OTHERS = `METRO PHARMACY; METRO MAADI; METRO TAILOR; METRO GYM; EL METRO CAFE; METROPOLITAN HOTEL; ORANGE JUICE HOUSE; ORANGE BAR; ORANGE SQUARE; ORANGE KIDS WEAR; ORANGERIE; CIRCLE OF FRIENDS; CIRCLE KIDS; CIRCLE HAIR SALON; CIRCLES OPTICS; ZARA CAFE; ZARA BEAUTY SALON; ZARAFA TOYS; ZARIFA; AL ZAHRAA SHOES
  TOTAL CARE CLINIC; TOTAL FITNESS; TOTALLY GIFTS; TOTAL SOLUTIONS; TOTAL PETS; MOBILE SHOP 22; MOBILY ACCESSORIES; MOBILIA HOUSE; MOBILE MART; SHELLEY BOOKS; BLUE SHELL SPORTING; SHELL BEACH RESORT; SEASHELL SOUVENIRS; SHELLS SEAFOOD; BIMBO TOYS; BIMA TRADING; ALBIM CO; BIMARISTAN; ROBIMA
  PAUL TRADING; PAULA; PAUL AND SHARK; PAULINA FLOWERS; ST PAUL SCHOOL; GAD AUTO PARTS; GAD PHARMACY; GADALLAH MARKET; GADGETS TEST; EL GAD FURNITURE; GAD CENTER; OSCAR PET SHOP; OSCAR CAFE; OSCAR WILDE BOOKS; OSCAR TAILOR; MANGO JUICE; MANGOLIA FLOWERS; MANGO CAFE; MANGO TREE RESORT; LULU KIDS; LULU SALON; LULUA JEWELRY; EL LULU SEAFOOD
  SUBWAY SURF SHOP; SUBWAY BARBER; NOON SALON; NOON OPTICS; AFTERNOON TEA; NOONA BAKES; RAYA SALON; RAYAN MARKET; RAYA CAFE; RAYAHEEN; EL RAYA SCHOOL; CARINA SWEETS; CARINA CAFE; OCARINA MUSIC; CONCRETE SOLUTIONS; CONCRETE MIX CO; CONCRETE BLOCKS FACTORY; MAX MUSCLE; MAXIM SALON; MAX PHARMACY; MAX CAFE; MAXIMUS GYM; CLIMAX TEST
  COSTA DEL SOL; COSTA MARE; COSTANTINE TAILOR; COSTA CRUISES; COSTA PHARMACY; ACCOSTA; STAR CAFE; STARS OPTICS; PRIMO TAILOR; PRIMOS CARPETS; PRIMOS AUTO SERVICE; DUKES SALON; GRECO ROMAN MUSEUM; GRECO TILES; KENTUCKY DERBY SPORT; TIKKA TOYS; NOLAN LIBRARY; NOLA FASHION; LYCHEE SPA; TEDDY BEAR KIDS; TEDEX PRINT; CARIBOU FURS
  ETOILE BOUTIQUE; ETOILE PHARMACY; MASSIMO PIZZA; ALDO TRATTORIA; ALDOR; VANS FOR RENT; VANSAN; GUESS HOUSE; GAP YEAR TRAVEL; BATA RESTAURANT; BATATES; PUMA AUTO PARTS; CONVERSE LANGUAGE SCHOOL; DICE BOARD GAMES CAFE; ACTIVE KIDS; ACTIV PHYSIO CLINIC; HARD ROCK DENTAL
  AMAZON CAFE; AMAZON PHARMACY; AMAZONIA GARDEN; SAMSUNG REPAIR SCHOOL; TEMUR SWEETS; IKEBANA FLOWERS; IKE TAILOR; JUMIATI SALON; UBERTO SHOES; HUBER TOOLS; CAREEMA STORE; BOLTS AND NUTS; BOLT GYM; DIDIER BAKES; DIDI KIDS WEAR; GO BUSINESS CENTER; LINE 30 PRINTING; LINEN HOUSE; ONLINE 3 PRINT
  EMIRATES TOWERS; EMIRATES HEIGHTS; SAUDI CAFE; NILE AIRCON; AIR CAIROLOGY; EXXA GAS; WATANY SCHOOL; WATANIYA SCHOOL; WATANIYA TRADING; EL WATANIYA PHARMACY; EL WATANY EYE; CHILLOUT CAFE; CHILL OUT LOUNGE; COOP ART SPACE; TAQA GYM; TAQA YOGA; GASTECH COOKERS; AVIS REAL ESTATE; MISR TAILORS; MISR PHARMA COLLEGE; EMARAT TOWERS
  SEIF AUTO; SEIF EL DIN MARKET; SEIFELDIN; SEIF CAFE; CARE BEAUTY; DAYCARE TEST; ROUSHDY CAFE ALEX; ROSHDY MARKET; EZZ PHARMACY; NILE SCANDAL; ALFA CLOTHES; ALFA ROMEO; ALFA MARKETING CO; ALPHABET NURSERY; BORG EL ARAB CAFE; EL BORG TOWER; EL BORG FURNITURE; GOLDEN GYM; GOLD STAR; SMART GYMNASTICS; ANDALUSIA TILES; ANDALUSIA CAFE; CLEOPATRA BAZAAR; CLEOPATRA CERAMICS
  FAWRYA SWEETS; FAWRY SHOES; AMAN HOUSEWARES; AMAN SECURITY; EL AMANA MARKET; MASARYA; BEE HONEY; BEEHIVE; BEE KIDS; WE ARE KIDS; WE CARE CLINIC; WEDDING HALL; WESTERN UNION; VALUE MART; VALUE STORE; VALUES ACADEMY; HALAND GIFTS; CONTACT LENSES; CONTACT CENTER; FORSA GYM; KHAZNA BAR; SAHL TRADING; EL NOUR ELECTRIC; SEDRA ELECTRIC; ADL ELECTRICAL
  STEAM CLEANING; STEAM CAR WASH; STEAMERS CAFE; IMAXIMA; VOX MUSIC SCHOOL; TOD KIDS; TODDLERS WEAR; BEINGS STUDIO; SHAHID TAILOR; EL SHAHID MARKET; WATCH ITALIA; SPOT CAFE; SPOTLESS LAUNDRY; NOTIONS SHOP; NOTION OF BEAUTY; CURSORY PRINT; SLACKERS; CLAUDETTE SALON; CLAUDE MONET CAFE; GROKKING BOOKS; ZOOMA; ZOOM PHOTO; ADOBE CLAY HOUSE; CALM SPA; WIXOM
  CUSTOMS T SHIRTS; CUSTOMISED GIFTS; CUSTOM MADE SUITS; TRAFFIC CAFE; TRAFFIC MUSIC; PASSPORT CAFE; BOSTA CAFE; EL BOSTAN GARAGE; UPSTAIRS CAFE; UPS AND DOWNS; EMS FITNESS; DHLIA; RESALA SCHOOL; RESALA PHARMACY; EL RESALA CAFE; ORMAN CAFE; ORMAN GARDEN FLOWERS; MERSAL TRADING; FOOD BANKET; NORMAN SHOES; BINANCY; AZIMUTH TOURS
  ABOU TAREK; ABOU TAREK AUTO; ABOU TEST FOUL; KIOSK CARREFOUR MAADI; TORTINA CARREFOUR; EL HODA GOMLA MARKET; GOMLA SHOES; PRINT HOUSE CITY STARS; REAL ESTATE TEST; TEST GOLF COURSE; GEIDEA BUTCHERS; GEIDEA BUFFALO; PAYMOB ORIENTAL; KASHIER EGYPT G; PAYMOB AMERICAN; BUFFALO JEANS; PANDA TOYS; PANDA EXPRESSO; MAKRO PRINT; MOMENT GIFTS; MOAMEN MARKET; MOMENTUM GYM; KFCA; NIKKEI SUSHI; NIKE CAFE; ADIDASSO`;

const pairs = Object.entries(RIGHT).flatMap(([category, text]) => text.split(/;|\n/).map(x => x.trim()).filter(Boolean).map(x => { const [raw, name] = x.split(' = '); return { raw, name, category }; }));
const others = OTHERS.split(/;|\n/).map(x => x.trim()).filter(Boolean);

test('chains are recognised in the ways the bank writes them', () => {
  const wrong = pairs.filter(p => { const c = categorize(p.raw); return tidyName(c.name) !== p.name || c.category !== p.category; }).map(p => `${p.raw}: ${categorize(p.raw).name} (${categorize(p.raw).category}), not ${p.name} (${p.category})`);
  assert.deepEqual(wrong, []);
  assert.ok(pairs.length > 350);
});

test('other places with a word of a chain in their name are never taken for it', () => {
  assert.deepEqual(others.filter(x => categorize(x).category !== 'Uncategorized').map(x => `${x}: ${categorize(x).name} (${categorize(x).category})`), []);
  assert.ok(others.length > 250);
});

test('a name keeps all of its own words, and loses only what the bank added', () => {
  for (const [raw, name] of [['NEW CAIRO PHARMACY', 'New Cairo Pharmacy'], ['EL MAADI HOSPITAL CAIRO', 'El Maadi Hospital'], ['BANK OF ALEXANDRIA', 'Bank Of Alexandria'], ['PHARMACY MAADI CAIRO E 07', 'Pharmacy Maadi'],
    ['LITTLE LONDON BISTRO', 'Little London Bistro'], ['ACCEPTANCE STORE', 'Acceptance Store'], ['PAYMOB', 'Paymob'], ['PAYMOB 12345', 'Paymob 12345'], ['  ', 'Unknown'], ['TEST SHOP DUMYAT E 07', 'Test Shop Dumyat'],
    ['TEST SHOP CAIRO D T 07A', 'Test Shop'], ['TEST SHOP GIZA -12E', 'Test Shop'], ['PAYMOB- TEST SHOP 6TH OCT 01', 'Test Shop'], ['PAYPAL *TESTSHOP 35300000000 LU', 'Testshop'], ['CAFÉ TEST', 'Café Test'], ["TEDDY'S TEST", "Teddy's Test"], ["O'TEST", "O'Test"],
    ['محل تجربة القاهرة', 'محل تجربة القاهرة']]) assert.equal(categorize(raw).name, name, raw);
  // a chain's own number isn't a branch
  assert.deepEqual(['Dream 2000', 'Microsoft 365', 'Test Shop 2000'].map(tidyName), ['Dream 2000', 'Microsoft 365', 'Test Shop']);
});

test('a name cut by the bank is a chain only when it was cut inside a word and nothing else fits', () => {
  assert.deepEqual(categorize('PAYMOB BUFFALO BURGE'), { name: 'Buffalo Burger', category: 'Food & Drinks' });
  assert.equal(categorize('BUFFALO BURGE').category, 'Uncategorized'); // too short to have been cut
  assert.equal(categorize('GEIDEA BUTCHERS').category, 'Uncategorized'); // a butcher, or a burger restaurant
});

test('the table of chains: every spelling belongs to one chain, and every chain is found by its own name', () => {
  const by = new Map<string, string>(), twice: string[] = [], lost: string[] = [];
  for (const [category, text] of CHAINS) for (const line of text.split(/[;\n]/).map(x => x.trim()).filter(Boolean)) {
    const [label, list] = line.split(/:(?=\s)/), name = label.replace(/^\*/, '');
    for (const x of (list ?? name).split(',')) {
      const key = x.trim().replace(/^[\^=]+/, '').toUpperCase().replace(/&/g, 'AND').replace(/[^A-Z0-9~]/g, '');
      if (by.has(key)) twice.push(`${x.trim()}: ${by.get(key)} and ${name}`);
      by.set(key, name);
      const said = x.trim().replace(/^[\^=~]+/, ''), c = categorize(said.toUpperCase());
      if (c.category !== category || (!label.startsWith('*') && c.name !== name)) lost.push(`${said}: ${c.name} (${c.category}), not ${name} (${category})`);
    }
  }
  assert.deepEqual([twice, lost], [[], []]);
});

test('suggestions in English, Arabic and Arabic in Latin letters, also from a cut word; none for what no category fits', () => {
  const is = (category: string | undefined, ...names: string[]) => { for (const x of names) assert.equal(suggestCategory(x), category, x); };
  is('Health', 'Test Pharma', 'Saydaleyet Test', 'صيدلية تجربة', 'Test Dental', 'الهيئة العامة للتامين الصحي', 'عيادة تجربة', 'Test Medical Center', 'Dr Test');
  is('Food & Drinks', 'Test Restaur', 'Kahwa Test', 'Koshary Test', 'مطعم تجربة', 'Test Patisserie', 'Halawany Test', 'مخبز تجربة');
  is('Groceries', 'Test Supermark', 'سوبر ماركت تجربة', 'Test Mini Market', 'Khodar Test');
  is('Transport', 'Test Gas Station', 'Test Auto Clinic', 'بنزينة تجربة', 'Test Car Wash'); is('Clothing', 'Test Boutique', 'ملابس تجربة'); is('Shopping', 'مكتبة تجربة', 'Test Mobiles', 'Test Furniture');
  is('Education', 'Test School', 'Test Academy', 'مدرسة تجربة', 'جامعة تجربة'); is('Travel', 'Test Hotel', 'Test Airways', 'Test Tours', 'فندق تجربة'); is('Beauty & Care', 'Test Hair Salon', 'Test Beauty', 'Test Perfumes', 'صالون تجربة', 'كوافير تجربة');
  is(undefined, 'Pharmacy College', 'Test Hotel Restaurant', 'Test University Hospital', 'Test School Bank', 'بنك تجربة', 'Test Holding');
  is('Clothing', 'Test Laundry', 'Rawan Dry Clean'); is(undefined, 'مغسلة سيارات');   // looking after clothes; a car wash could be either
});
