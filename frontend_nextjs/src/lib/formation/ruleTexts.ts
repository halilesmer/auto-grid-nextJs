/**
 * Kurztexte der Bedingungen je ID und Sprache (Reihenfolge tr, en, de). Eigene Formulierungen der gemessenen Regel;
 * die Zahlen stehen in params.ts. Liegt hier keine ID, zeigt die Checkliste nur die ID.
 * Bei Ereignis-Bedingungen (Ausschlüsse) heißt „erfüllt“: das Ereignis liegt vor.
 */
import type { Locale } from '@/i18n';
import { FIB_PARAMS } from './params';
import { DEFAULT_FORMATION_RULES, type FormationRules } from './rules';

type Text = readonly [tr: string, en: string, de: string];

const FRACTAL_AB: Text = ['X ve A tamamlanmış fraktal, X→A bir itki', 'X and A are finished fractals, X→A is an impulse', 'X und A sind fertige Fraktale, X→A ist ein Impuls'];
const ALT: Text = ['Noktalar sırayla yön değiştirir', 'The points alternate in direction', 'Die Punkte wechseln die Richtung ab'];
const SPACE: Text = ['X→D yeterince uzun ve yüksek', 'X→D is long and high enough', 'X→D ist lang und hoch genug'];
const HIGH_TF: Text = ['Zaman dilimi H4 veya D1', 'Timeframe is H4 or D1', 'Zeiteinheit ist H4 oder D1'];
const RSI_D: Text = ['D noktasında RSI(7) uç bölgede', 'RSI(7) at D is in the extreme zone', 'RSI(7) bei D im Extrem'];
const DIV_D: Text = ['D noktasında Wave sapması', 'Wave divergence at D', 'Wave-Divergenz bei D'];
const ZONE_D_IN: Text = ['D bir bölgenin içinde', 'D lies inside a zone', 'D liegt in einer Zone'];
const PRZ: Text = ['PRZ seviyesi D’ye yakın', 'The PRZ level is near D', 'PRZ-Level liegt nahe D'];
const CLOSE_X: Text = ['Formasyonun zaman diliminde kapanış X’in ötesinde', 'A close beyond X in the timeframe of the formation', 'Schluss jenseits von X in der Zeiteinheit der Formation'];
/** GAR-24, BAT-20, BUT-17, CRB-17 (1213-A3), CYP-17 (1214-A1): wie ABCD-26, Grenze ist der Einstieg */
const BREAK_C: Text = ['Trend girişten önce döndü, C kırıldı', 'The trend turned before the entry and broke C', 'Trend dreht vor dem Einstieg und bricht C'];

export const RULE_TEXTS: Record<string, Text> = {
  'ABCD-01': ['A, B, C sırayla fitil uçlarında; AB trend yönünde bir itki', 'A, B, C follow in order on wick ends; AB is an impulse in the trend direction', 'A, B, C folgen der Reihe nach an Dochtspitzen; AB ist ein Impuls in Trendrichtung'],
  'ABCD-02': ['B ve C tamamlanmış fraktal', 'B and C are finished fractals', 'B und C sind fertige Fraktale'],
  'ABCD-03': ['C’den sonra bir mum B’nin ötesinde kapanır', 'A candle after C closes beyond B', 'Eine Kerze nach C schließt jenseits von B'],
  'ABCD-04': ['BC düzeltmesi en az Fib 0,382', 'The BC correction is at least Fib 0.382', 'Korrektur BC mindestens Fib 0,382'],
  'ABCD-05': ['BC düzeltmesi en fazla Fib 1,0', 'The BC correction is at most Fib 1.0', 'Korrektur BC höchstens Fib 1,0'],
  'ABCD-06': ['Seviye 1, AB’nin Fib −0,272 uzantısına ulaşır', 'Level 1 reaches the Fib −0.272 extension of AB', 'Level 1 erreicht die Verlängerung Fib −0,272 von AB'],
  'ABCD-07': ['D’nin fitili Seviye 1’e ulaşır (sıkı)', 'The wick of D reaches level 1 (strict)', 'Docht von D erreicht Level 1 (streng)'],
  'ABCD-08': ['D, Seviye 1’e %5 AB toleransıyla ulaşır', 'D reaches level 1 within 5 % of AB', 'D erreicht Level 1 mit 5 % von AB Toleranz'],
  'ABCD-09': ['İç hareketin Seviye 1’i bizimkine yakın', 'The level 1 of an inner move is near ours', 'Level 1 einer inneren Bewegung liegt nahe unserem'],
  'ABCD-10': ['D bir bölgede veya birleşme noktasında', 'D lies in a zone or at a confluence', 'D liegt in einer Zone oder an einer Konfluenz'],
  'ABCD-11': ['Yakınlık ATR ile ölçülebilir', 'Nearness can be measured in ATR', 'Nähe ist in ATR messbar'],
  'ABCD-12': ['Üst zaman diliminin bölgesi D’ye denk gelir', 'A zone of the higher timeframe meets D', 'Zone der höheren Zeiteinheit trifft D'],
  'ABCD-13': ['Bölge D’den önce hiç test edilmemiş', 'The zone was not tested before D', 'Zone wurde vor D noch nicht getestet'],
  'ABCD-14': ['Üst zaman diliminin trendi işlem yönünde', 'The higher timeframe trend runs with the trade', 'Trend der höheren Zeiteinheit läuft in Trade-Richtung'],
  'ABCD-15': ['İkinci seviye Seviye 1’e yakın (birleşme)', 'A second level lies near level 1 (confluence)', 'Zweites Level nahe Level 1 (Konfluenz)'],
  'ABCD-16': ['D harmonik bir formasyonun D’si', 'D is also the D of a harmonic pattern', 'D ist zugleich das D einer Harmonik'],
  'ABCD-17': RSI_D,
  'ABCD-18': ['RSI(7) uca yakın', 'RSI(7) is near the extreme', 'RSI(7) kurz vor dem Extrem'],
  'ABCD-19': DIV_D,
  'ABCD-20': ['D’de dönüş mumu', 'Reversal candle at D', 'Umkehrkerze bei D'],
  'ABCD-21': ['Trende karşı ve sapma yok', 'Against the trend without divergence', 'Gegen den Trend ohne Divergenz'],
  'ABCD-22': ['Kapanış bölgenin ötesine geçti', 'A close went beyond the zone', 'Schluss jenseits der Zone'],
  'ABCD-23': ['D bacağı itki gibi: en az iki güçlü mum, güçlü mum küçük mumdan fazla', 'The D leg is impulsive: at least two strong candles, more strong than narrow candles', 'Das D-Bein ist impulsiv: mindestens zwei volumenstarke Kerzen, mehr volumenstarke als schmale Kerzen'],
  'ABCD-24': ['Yapı bir çift tepe/dip’e benziyor', 'The shape is a double top or bottom', 'Form ist ein Doppeltop/-boden'],
  'ABCD-25': ['Zaman dilimi M1 veya M5', 'Timeframe is M1 or M5', 'Zeiteinheit M1 oder M5'],
  'ABCD-26': ['Trend D’den önce döndü, C kırıldı', 'The trend turned before D and broke C', 'Trend dreht vor D und bricht C'],
  'ABCD-27': ['Girişte hacimli ters mum (ilk test hariç)', 'A candle with volume against the trade at the entry (except the first test)', 'Beim Einstieg eine volumenstarke Kerze gegen den Trade (außer beim ersten Test)'],
  'ABCD-28': ['D, BC inversion 1,618 / 2,0 / 2,618 seviyesine yakın', 'D is near a BC inversion of 1.618, 2.0 or 2.618', 'D liegt nahe einer BC-Inversion von 1,618, 2,0 oder 2,618'],
  'ABCD-30': ['Uzayan AB=CD: fiyat D bölgesini dönmeden geçti; D, AB’nin yandaki katında aranır', 'Extended AB=CD: the price passed the D area without turning; D is sought at this multiple of AB', 'Verlängertes AB=CD: der Kurs ist ohne Umkehr über den D-Bereich hinaus; D wird bei diesem Vielfachen von AB gesucht'],
  'ABCD-29': ['Perfect AB=CD: C, AB’nin %61,8’inde; BC × 1,618 Seviye 1’e denk gelir', 'Perfect AB=CD: C is at 61.8% of AB; BC × 1.618 meets level 1', 'Perfect AB=CD: C bei 61,8 % von AB; BC × 1,618 trifft Level 1'],

  'GAR-01': FRACTAL_AB,
  'GAR-02': ALT,
  'GAR-03': ['B, XA’nın Fib 0,618’ine ulaşır', 'B reaches Fib 0.618 of XA', 'B erreicht Fib 0,618 von XA'],
  'GAR-04': ['C, AB’nin Fib 0,618 düzeltmesine ulaşır', 'C reaches the Fib 0.618 correction of AB', 'C erreicht Fib 0,618 Korrektur von AB'],
  'GAR-05': ['D, AB’nin uzantı hedefine ulaşır', 'D reaches the extension target of AB', 'D erreicht das Verlängerungsziel von AB'],
  'GAR-06': ['C temiz: düzeltme sınırın altında', 'C is clean: the correction stays below the limit', 'C ist sauber: Korrektur bleibt unter der Grenze'],
  'GAR-07': ['D, XA’nın Fib 0,786’sında', 'D sits at Fib 0.786 of XA', 'D liegt bei Fib 0,786 von XA'],
  'GAR-08': ['C düzeltme derinliği en az Fib 0,382 (üst sınırı GAR-16 belirler)', 'The correction depth of C is at least Fib 0.382 (GAR-16 sets the upper limit)', 'Korrekturtiefe von C mindestens Fib 0,382 (die Obergrenze setzt GAR-16)'],
  'GAR-09': ['AB=CD D’si ile Gartley D’si yakın (ATR)', 'The AB=CD D and the Gartley D are close (ATR)', 'AB=CD-D und Gartley-D liegen nah (ATR)'],
  'GAR-10': ZONE_D_IN,
  'GAR-11': SPACE,
  'GAR-12': HIGH_TF,
  'GAR-13': RSI_D,
  'GAR-14': DIV_D,
  'GAR-15': ['B fazla derin (Yarasa’ya geçer)', 'B is too deep (turns into a Bat)', 'B zu tief (wird zur Bat)'],
  'GAR-16': ['C fazla derin', 'C is too deep', 'C zu tief'],
  'GAR-17': ['C, A bölgesinin ötesine geçti', 'C went beyond the zone of A', 'C liegt jenseits der Zone von A'],
  'GAR-18': CLOSE_X,
  'GAR-19': ['Üst zaman dilimlerinde trend uzun süredir aşırı bölgede, ters yönde', 'The higher timeframes have stayed long in the extreme, against the trade', 'Höhere Zeiteinheiten lange im Extrem gegen den Trade'],
  'GAR-21': ['Tek adımda oluşmuş temiz yapı', 'A clean structure formed in one step', 'Saubere Struktur in einem Zug'],
  'GAR-22': ['Bir üst zaman dilimindeki trend işlem yönünde', 'The trend of the next higher timeframe runs with the trade', 'Trend der nächsthöheren Zeiteinheit in Handelsrichtung'],
  'GAR-23': ['D’den sonra alt zaman diliminde dönüş mumu', 'A reversal candle in the lower timeframe after D', 'Umkehrkerze in der tieferen Zeiteinheit nach D'],
  'GAR-24': BREAK_C,

  'BAT-01': ['X ve A tamamlanmış fraktal, X→A bir itki', 'X and A are finished fractals, X→A is an impulse', 'X und A sind fertige Fraktale, X→A ist ein Impuls'],
  'BAT-02': ['X→A’da güçlü mumların payı yüksek', 'A high share of strong candles on X→A', 'Hoher Anteil volumenstarker Kerzen auf X→A'],
  'BAT-03': ['X→A tek hareket', 'X→A is a single move', 'X→A ist eine einzige Bewegung'],
  'BAT-04': ALT,
  'BAT-05': ['B, XA’nın Fib 0,5’ine ulaşır', 'B reaches Fib 0.5 of XA', 'B erreicht Fib 0,5 von XA'],
  'BAT-06': ['C, AB’nin en az düzeltmesine ulaşır', 'C reaches the minimum correction of AB', 'C erreicht die Mindestkorrektur von AB'],
  'BAT-07': ['D, XA’nın Fib 0,886’sında ve B’nin ötesinde', 'D sits at Fib 0.886 of XA, beyond B', 'D liegt bei Fib 0,886 von XA, jenseits von B'],
  'BAT-08': ['C düzeltme derinliği en az Fib 0,382 (üst sınırını BAT-15 belirler)', 'The correction depth of C is at least Fib 0.382 (BAT-15 sets the upper limit)', 'Korrekturtiefe von C mindestens Fib 0,382 (die Obergrenze setzt BAT-15)'],
  'BAT-09': ['AB=CD D’si ile Bat D’si yakın (ATR)', 'The AB=CD D and the Bat D are close (ATR)', 'AB=CD-D und Bat-D liegen nah (ATR)'],
  'BAT-10': SPACE,
  'BAT-11': ZONE_D_IN,
  'BAT-12': HIGH_TF,
  'BAT-13': RSI_D,
  'BAT-14': ['B fazla derin (Gartley’e geçer)', 'B is too deep (turns into a Gartley)', 'B zu tief (wird zur Gartley)'],
  'BAT-15': ['C, A bölgesinin ötesine geçti', 'C went beyond the zone of A', 'C liegt jenseits der Zone von A'],
  'BAT-17': CLOSE_X,
  'BAT-18': ['Bir üst zaman dilimindeki trend işlem yönünde', 'The trend of the next higher timeframe runs with the trade', 'Trend der nächsthöheren Zeiteinheit in Handelsrichtung'],
  'BAT-19': ['D’den sonra alt zaman diliminde dönüş mumu', 'A reversal candle in the lower timeframe after D', 'Umkehrkerze in der tieferen Zeiteinheit nach D'],
  'BAT-20': BREAK_C,

  'BUT-01': FRACTAL_AB,
  'BUT-02': ['B, XA’nın Fib 0,786’sına ulaşır', 'B reaches Fib 0.786 of XA', 'B erreicht Fib 0,786 von XA'],
  'BUT-03': ['B fazla derin', 'B is too deep', 'B zu tief'],
  'BUT-04': ['C, AB’nin en az düzeltmesine ulaşır', 'C reaches the minimum correction of AB', 'C erreicht die Mindestkorrektur von AB'],
  'BUT-05': ['C fazla derin', 'C is too deep', 'C zu tief'],
  'BUT-06': ['Bir mum B’nin ötesinde kapanır', 'A candle closes beyond B', 'Eine Kerze schließt jenseits von B'],
  'BUT-07': ['D, XA’nın Fib 1,272’sinde', 'D sits at Fib 1.272 of XA', 'D liegt bei Fib 1,272 von XA'],
  'BUT-08': ['C derin: güçlü düzeltme', 'C is deep: a strong correction', 'C ist tief: starke Korrektur'],
  'BUT-09': ['PRZ seviyesi D’ye yakın', 'The PRZ level is near D', 'PRZ-Level liegt nahe D'],
  'BUT-10': ['Uzantı seviyesi D’ye yakın', 'The extension level is near D', 'Verlängerungs-Level liegt nahe D'],
  'BUT-11': ['İç AB=CD seviyesi D’ye yakın', 'The inner AB=CD level is near D', 'Inneres AB=CD-Level liegt nahe D'],
  'BUT-12': ZONE_D_IN,
  'BUT-13': RSI_D,
  'BUT-14': DIV_D,
  'BUT-15': ['Üst zaman diliminin trendi işlem yönünde', 'The higher timeframe trend runs with the trade', 'Trend der höheren Zeiteinheit läuft in Trade-Richtung'],
  'BUT-16': ['Alt zaman diliminde dönüş', 'Reversal on the lower timeframe', 'Umkehr auf der tieferen Zeiteinheit'],
  'BUT-17': BREAK_C,

  'CRB-01': FRACTAL_AB,
  'CRB-02': ['C, AB’nin en az düzeltmesine ulaşır', 'C reaches the minimum correction of AB', 'C erreicht die Mindestkorrektur von AB'],
  'CRB-03': ['C fazla derin', 'C is too deep', 'C zu tief'],
  'CRB-04': ['D, XA’nın Fib 1,618’inde', 'D sits at Fib 1.618 of XA', 'D liegt bei Fib 1,618 von XA'],
  'CRB-05': ['Bir mum B’nin ötesinde kapanır', 'A candle closes beyond B', 'Eine Kerze schließt jenseits von B'],
  'CRB-06': ['Crab: B, XA’nın Fib 0,382’sine ulaşır', 'Crab: B reaches Fib 0.382 of XA', 'Crab: B erreicht Fib 0,382 von XA'],
  'CRB-07': ['Crab: B fazla derin', 'Crab: B is too deep', 'Crab: B zu tief'],
  'CRB-08': ['Deep Crab: B, XA’nın Fib 0,886’sına ulaşır', 'Deep Crab: B reaches Fib 0.886 of XA', 'Deep Crab: B erreicht Fib 0,886 von XA'],
  'CRB-09': ['Deep Crab: B fazla derin', 'Deep Crab: B is too deep', 'Deep Crab: B zu tief'],
  'CRB-10': ['Crab PRZ seviyesi D’ye yakın', 'The Crab PRZ level is near D', 'Crab-PRZ-Level liegt nahe D'],
  'CRB-11': ['Deep Crab PRZ seviyesi D’ye yakın', 'The Deep Crab PRZ level is near D', 'Deep-Crab-PRZ-Level liegt nahe D'],
  'CRB-12': ZONE_D_IN,
  'CRB-13': RSI_D,
  'CRB-14': DIV_D,
  'CRB-15': ['Zaman dilimi H4 ya da üstü', 'Timeframe is H4 or higher', 'Zeiteinheit H4 oder höher'],
  'CRB-16': ['Alt zaman diliminde dönüş', 'Reversal on the lower timeframe', 'Umkehr auf der tieferen Zeiteinheit'],
  'CRB-17': BREAK_C,

  'CYP-01': ['X→A itkisi, C A’nın ötesinde, dört tamamlanmış fraktal', 'Impulse X→A, C beyond A, four finished fractals', 'Impuls X→A, C jenseits von A, vier fertige Fraktale'],
  'CYP-02': ['Üst zaman diliminin trendi işlem yönünde', 'The higher timeframe trend runs with the trade', 'Trend der höheren Zeiteinheit läuft in Trade-Richtung'],
  'CYP-03': ['B, XA’nın düzeltme seviyesine ulaşır', 'B reaches the retracement level of XA', 'B erreicht das Rücksetzer-Level von XA'],
  'CYP-04': ['C, XA’nın Fib 1,272 uzantısına ulaşır', 'C reaches the Fib 1.272 extension of XA', 'C erreicht die Verlängerung Fib 1,272 von XA'],
  'CYP-05': ['C’de sıkı Wave sapması', 'Strict Wave divergence at C', 'Strenge Wave-Divergenz bei C'],
  'CYP-06': ['C’de RSI(7) karşı uçta', 'RSI(7) at C is in the opposite extreme', 'RSI(7) bei C im Gegen-Extrem'],
  'CYP-07': ['D, XC’nin Fib 0,786’sında', 'D sits at Fib 0.786 of XC', 'D liegt bei Fib 0,786 von XC'],
  'CYP-08': RSI_D,
  'CYP-09': ZONE_D_IN,
  'CYP-10': ['Giriş, fiyatın dokunduğu bir Libra girişiyle çakışır', 'The entry coincides with a Libra entry that price has touched', 'Einstieg fällt mit einem bereits berührten Libra-Einstieg zusammen'],
  'CYP-11': ['Kapanış C sınırının ötesinde', 'A close beyond the C limit', 'Schluss jenseits der C-Grenze'],
  'CYP-12': PRZ,
  'CYP-13': HIGH_TF,
  'CYP-15': ['Kapanış B sınırının ötesinde', 'A close beyond the B limit', 'Schluss jenseits der B-Grenze'],
  'CYP-16': ['D’den sonra alt zaman diliminde dönüş mumu', 'A reversal candle in the lower timeframe after D', 'Umkehrkerze in der tieferen Zeiteinheit nach D'],
  'CYP-17': BREAK_C,

  'LIB-01': ['P1 ve P2 tamamlanmış fraktal, P2 P1’in ötesinde', 'P1 and P2 are finished fractals, P2 beyond P1', 'P1 und P2 sind fertige Fraktale, P2 jenseits von P1'],
  'LIB-02': ['Düzeltmenin ötesinde kapanış, trend döner', 'A close beyond the correction, the trend turns', 'Schluss jenseits der Korrektur, der Trend dreht'],
  'LIB-03': ['P2→P3 dönüş hareketi hacimli', 'The turning move P2→P3 has volume', 'Wendebewegung P2→P3 ist volumenstark'],
  'LIB-04': ['P3 tamamlanmış fraktal', 'P3 is a finished fractal', 'P3 ist ein fertiges Fraktal'],
  'LIB-06': HIGH_TF,
  'LIB-07': ['M15’te H4 trendi işlem yönünde', 'On M15 the H4 trend runs with the trade', 'Auf M15 läuft der H4-Trend in Trade-Richtung'],
  'LIB-08': ['Fib 0,786 seviyesi iç AB=CD’nin D’sine yakın', 'Fib level 0.786 is near the D of an inner AB=CD', 'Fib-Level 0,786 liegt nahe dem D eines inneren AB=CD'],
  'LIB-09': ['Giriş bir Cypher girişiyle çakışır', 'The entry coincides with a Cypher entry', 'Einstieg fällt mit einem Cypher-Einstieg zusammen'],
  'LIB-10': ['P3 tamamlanmış bir harmoniğin D’si, P2’de sapma', 'P3 is the D of a completed harmonic, divergence at P2', 'P3 ist das D einer erfüllten Harmonik, Divergenz bei P2'],
  'LIB-11': ['Girişte TP1’e kadar risk-ödül en az 2', 'Reward to risk up to TP1 at the entry is at least 2', 'CRV bis TP1 am Einstieg mindestens 2'],
  'LIB-12': ['Fiyat giriş kenarına dokunur (bölge veya Fib 0,786)', 'Price touches the entry edge (zone or Fib 0.786)', 'Preis berührt die Einstiegskante (Zone oder Fib 0,786)'],
  'LIB-13': ['P2’nin ötesinde kapanış', 'A close beyond P2', 'Schluss jenseits von P2'],
  'LIB-14': ['Dokunuş P3’ten 30 mumdan sonra', 'The touch comes more than 30 candles after P3', 'Berührung später als 30 Kerzen nach P3'],
  'LIB-15': ['Dokunuştan önce 2’den fazla fraktal', 'More than 2 fractals before the touch', 'Mehr als 2 Fraktale vor der Berührung'],
  'LIB-16': ['Zaman dilimi formasyona kapalı', 'The timeframe is closed for this formation', 'Zeiteinheit für die Formation gesperrt'],

  'OBO-01': ['Baştan önceki trend formasyona doğru', 'The trend before the head runs toward the pattern', 'Trend vor dem Kopf läuft auf die Formation zu'],
  'OBO-02': ['Omuzlar, baş ve boyun noktaları tamamlanmış fraktal', 'Shoulders, head and neck points are finished fractals', 'Schultern, Kopf und Nackenpunkte sind fertige Fraktale'],
  'OBO-03': ['Baş sol omzun ötesinde', 'The head lies beyond the left shoulder', 'Der Kopf liegt jenseits der linken Schulter'],
  'OBO-04': ['Sağ omuz başın gerisinde', 'The right shoulder stays short of the head', 'Die rechte Schulter bleibt hinter dem Kopf'],
  'OBO-05': ['N1 ile N2 arasında trend dönmedi', 'The trend has not turned between N1 and N2', 'Zwischen N1 und N2 hat der Trend nicht gedreht'],
  'OBO-06': ['İki omuz benzer büyüklükte veya sağ omuz konsolide', 'Both shoulders are of similar size, or the right one consolidated', 'Beide Schultern sind ähnlich groß oder die rechte hat konsolidiert'],
  'OBO-07': ['Sağ omuz uzun süre konsolide oldu', 'The right shoulder consolidated for a long time', 'Die rechte Schulter hat lange konsolidiert'],
  'OBO-08': ['Sol omuz ile baş arasında Wave sapması', 'Wave divergence between left shoulder and head', 'Wave-Divergenz zwischen linker Schulter und Kopf'],
  'OBO-09': HIGH_TF,
  'OBO-10': ['Hedef, bir AB=CD’nin D’sine yakın', 'The target lies near the D of an AB=CD', 'Das Ziel liegt nahe dem D eines AB=CD'],
  'OBO-11': ['Gövde kapanışı boyun çizgisinin ötesinde', 'A body close beyond the neckline', 'Körperschluss jenseits der Nackenlinie'],
  'OBO-12': ['Kırılma mumu hacimli', 'The break candle has volume', 'Die Bruchkerze ist volumenstark'],
  'OBO-13': ['Sağ omzun ötesinde kapanış', 'A close beyond the right shoulder', 'Schluss jenseits der rechten Schulter'],
  'OBO-14': ['Zaman dilimi H1’in altında', 'Timeframe below H1', 'Zeiteinheit unter H1'],

  // Trendfortsetzung: bei den Ausschlüssen (06, 07, 08, 15, 20, 25, 26) heißt „erfüllt“, das Ereignis liegt vor
  'TDF-01': ['Önceki trend formasyona doğru', 'The prior trend runs toward the pattern', 'Vortrend läuft auf die Formation zu'],
  'TDF-02': ['H1 tamamlanmış fraktal, öncesinde bir hareket (direk) var', 'H1 is a finished fractal with a pole before it', 'H1 ist ein fertiges Fraktal mit einem Mast davor'],
  'TDF-03': ['Mola sakin mumlardan oluşur', 'The pause consists of quiet candles', 'Die Pause besteht aus ruhigen Kerzen'],
  'TDF-04': ['Gövde kapanışı molanın kenarının ötesinde', 'A body close beyond the edge of the pause', 'Körperschluss jenseits der Kante der Pause'],
  'TDF-05': ['Kırılma mumu hacimli', 'The break candle has volume', 'Die Bruchkerze ist volumenstark'],
  'TDF-06': ['Moladayken trend döndü', 'The trend turned during the pause', 'Der Trend hat in der Pause gedreht'],
  'TDF-07': ['Mola Fib 0,618’den derin', 'The pause runs deeper than Fib 0.618', 'Die Pause läuft tiefer als Fib 0,618'],
  'TDF-08': ['Zaman dilimi H1’in altında', 'Timeframe below H1', 'Zeiteinheit unter H1'],
  'TDF-09': ['Kırılma ile hedef arasında test edilmiş karşı bölge yok', 'No tested opposite zone between break and target', 'Zwischen Bruch und Ziel liegt keine getestete Gegenzone'],
  'TDF-10': ['Bayraktan önce bir direk var', 'A pole stands before the flag', 'Vor der Flagge steht ein Mast'],
  'TDF-11': ['İki dalga: C1, F1 (bölgenin altında) ve C2 tamamlanmış fraktal', 'Two waves: C1, F1 (below the zone) and C2 are finished fractals', 'Zwei Wellen: C1, F1 (unter der Zone) und C2 sind fertige Fraktale'],
  'TDF-12': ['C2, çizginin kopyasına paralel', 'C2 lies parallel to the copy of the line', 'C2 liegt parallel zur Kopie der Linie'],
  'TDF-13': ['Üst çizginin üstünde F1’e kadar gövde kapanışı yok', 'No body close above the upper line up to F1', 'Kein Körperschluss über der oberen Linie bis F1'],
  'TDF-14': ['Bayrağın sonu direğin Fib 0,382–0,5 aralığında', 'The flag ends between Fib 0.382 and 0.5 of the pole', 'Die Flagge endet zwischen Fib 0,382 und 0,5 des Mastes'],
  'TDF-15': ['Kırılmadan önce alt çizginin altında kapanış', 'A close below the lower line before the break', 'Schluss unter der unteren Linie vor dem Ausbruch'],
  'TDF-16': ['H2, H1 bölgesine ulaşır, öncesinde bölgenin üstünde kapanış yok', 'H2 reaches the zone of H1, no close above the zone before it', 'H2 erreicht die Zone von H1, davor kein Schluss darüber'],
  'TDF-17': ['H2’den sonraki dip, H1’den sonrakinin üstünde', 'The low after H2 lies above the low after H1', 'Das Tief nach H2 liegt über dem Tief nach H1'],
  'TDF-18': ['Düzeltme öncekine benzer derinlikte', 'The correction is of similar depth to the previous one', 'Die Korrektur ist ähnlich tief wie die vorige'],
  'TDF-19': ['Bölgenin üst kenarının üstünde kapanıştan sonra giriş', 'Entry only after a close above the top edge of the zone', 'Einstieg erst nach Schluss über der Oberkante der Zone'],
  'TDF-20': ['H1 sonrası dibin altına inildi', 'Price fell below the low after H1', 'Preis fiel unter das Tief nach H1'],
  'TDF-21': ['Kase Fib 0,236 ile 0,382 arasında döner', 'The bowl turns between Fib 0.236 and 0.382', 'Die Schale dreht zwischen Fib 0,236 und 0,382'],
  'TDF-22': ['Kasede hacimli mum yok', 'No candle with volume in the bowl', 'Keine volumenstarke Kerze in der Schale'],
  'TDF-23': ['Sap Fib 0,5 seviyesinin üstünde kalır', 'The handle stays above the Fib 0.5 level', 'Der Henkel bleibt über dem Fib-0,5-Level'],
  'TDF-24': ['Kutuda üstte ve altta en az 2’şer temas', 'At least 2 touches at the top and at the bottom of the box', 'Mindestens je 2 Berührungen oben und unten in der Box'],
  'TDF-25': ['Kutu yukarı kırılmadan önce zeminin altında kapanış', 'A close below the floor before the box breaks upward', 'Schluss unter dem Boden, bevor die Box nach oben bricht'],
  'TDF-26': ['Kutunun içinde giriş', 'Entry inside the box', 'Einstieg innerhalb der Box'],
  'TDF-28': ['Üst ve alt temaslar sırayla değişir (2 + 2)', 'Touches at top and bottom alternate (2 + 2)', 'Berührungen oben und unten wechseln sich ab (2 + 2)'],
  'TDF-29': ['Kutuda temaslar sırayla değişir (2 + 2)', 'Touches in the box alternate (2 + 2)', 'Berührungen in der Box wechseln sich ab (2 + 2)'],

  // 2618: bei den Ausschlüssen (09, 10) heißt „erfüllt“, das Ereignis liegt vor
  '2618-01': ['Çift tepe/dip oluştu', 'A double top or bottom has formed', 'Ein Doppeltop bzw. Doppelboden liegt vor'],
  '2618-02': ['H2’den sonra boyun noktasının ötesinde kapanış', 'After H2 a close beyond the neck point', 'Nach H2 ein Schluss jenseits des Nackenpunkts'],
  '2618-03': ['I tamamlanmış fraktal', 'I is a finished fractal', 'I ist ein fertiges Fraktal'],
  '2618-04': ['Fib impulsun başından I’ya çizildi, I boyun noktasının ötesinde', 'The Fib runs from the impulse start to I, with I beyond the neck point', 'Die Fib läuft vom Impulsbeginn bis I, I liegt jenseits des Nackenpunkts'],
  '2618-05': ['Düzeltme Fib 0,618 seviyesine dokunur', 'The correction touches the Fib 0.618 level', 'Die Korrektur berührt das Fib-0,618-Level'],
  '2618-06': ['Dokunuşta trend işlem yönünde', 'At the touch the trend runs with the trade', 'An der Berührung läuft der Trend in Trade-Richtung'],
  '2618-07': ['Giriş, daha büyük bir hareketin Fib 0,382/0,5/0,618 seviyesinde', 'The entry lies at a Fib 0.382/0.5/0.618 level of a larger move', 'Der Einstieg liegt an einem Fib 0,382/0,5/0,618-Level einer größeren Bewegung'],
  '2618-08': HIGH_TF,
  '2618-09': ['Dokunuştan önce durdurma bölgesinin ötesinde kapanış', 'Before the touch a close beyond the stop zone', 'Vor der Berührung ein Schluss jenseits der Stop-Zone'],
  '2618-10': ['Dokunuşta hacimli ters mum', 'A candle with volume against the trade at the touch', 'An der Berührung eine volumenstarke Kerze gegen den Trade'],

  'CDT-01': ['H1 tamamlanmış fraktal, fitil ucunda', 'H1 is a finished fractal on a wick end', 'H1 ist ein fertiges Fraktal an der Dochtspitze'],
  'CDT-02': ['H1 önceki tepenin üstünde kapandı', 'H1 closed beyond the previous high', 'H1 schloss jenseits des vorigen Hochs'],
  'CDT-03': ['N tamamlanmış fraktal, fitil ucunda', 'N is a finished fractal on a wick end', 'N ist ein fertiges Fraktal an der Dochtspitze'],
  'CDT-04': ['Düzeltme derinliği en az Fib 0,382', 'Correction depth is at least Fib 0.382', 'Korrekturtiefe mindestens Fib 0,382'],
  'CDT-05': ['H2, H1’in bölgesine dokunur', 'H2 touches the zone of H1', 'H2 berührt die Zone von H1'],
  'CDT-06': ['H2’ye yaklaşırken trend bölgeye doğru, H1’den beri dönmedi', 'The trend on the approach to H2 runs toward the zone and has not turned since H1', 'Trend beim Anlauf zu H2 läuft zur Zone hin und hat seit H1 nicht gedreht'],
  'CDT-07': ['Üst zaman diliminin trendi işlem yönünde', 'The higher timeframe trend runs with the trade', 'Trend der höheren Zeiteinheit läuft in Trade-Richtung'],
  'CDT-08': ['Yaklaşım H1’e göre daha zayıf', 'The approach is weaker than the one to H1', 'Anlauf schwächer als der zu H1'],
  'CDT-09': ['H1 ve H2 arasında Wave sapması', 'Wave divergence between H1 and H2', 'Wave-Divergenz zwischen H1 und H2'],
  'CDT-10': ['Bölge yakınında Fibonacci seviyesi', 'A Fibonacci level lies near the zone', 'Fibonacci-Level nahe der Zone'],
  'CDT-11': ['Zaman dilimi H1, H4 veya D1', 'Timeframe is H1, H4 or D1', 'Zeiteinheit H1, H4 oder D1'],
  'CDT-12': ['H1’de RSI(7) uç bölgede', 'RSI(7) at H1 is in the extreme zone', 'RSI(7) bei H1 im Extrem'],
  'CDT-13': ['H2’de dönüş mumu', 'Reversal candle at H2', 'Umkehrkerze bei H2'],
  'CDT-14': ['H2’de RSI(7) uç bölgede', 'RSI(7) at H2 is in the extreme zone', 'RSI(7) bei H2 im Extrem'],
  'CDT-15': ['Kapanış H1’in ötesinde (küçük hacimsiz kapanış hariç)', 'A close beyond H1 (small low-volume closes excepted)', 'Schluss jenseits von H1 (kleine, nicht volumenstarke ausgenommen)'],
  'CDT-16': ['H1 ve H2 tamamlanmış fraktal', 'H1 and H2 are finished fractals', 'H1 und H2 sind fertige Fraktale'],
  'SIG-15': ['Son iki tepede Wave uyumsuzluğu → alış yok', 'Wave divergence at the last two highs → no buy', 'Wave-Divergenz an den letzten zwei Hochs → kein Kauf'],
  'SIG-16': ['Son iki dipte Wave uyumsuzluğu → satış yok', 'Wave divergence at the last two lows → no sell', 'Wave-Divergenz an den letzten zwei Tiefs → kein Verkauf'],
  'SIG-29': ['Geniş bölge (kâr/zarar oranı ≤ 1): alt zaman diliminde dönüş mumu beklenir', 'Wide zone (reward-to-risk ratio ≤ 1): wait for a reversal candle in the lower timeframe', 'Breite Zone (CRV ≤ 1): auf die Umkehrkerze der tieferen Zeiteinheit warten'],
};

const INDEX: Record<Locale, 0 | 1 | 2> = { tr: 0, en: 1, de: 2 };

/** Zahl wie in den übrigen Texten: Komma in tr und de */
const dec = (locale: Locale, n: number): string => (locale === 'en' ? String(n) : String(n).replace('.', ','));
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Texte von ABCD-06 und GAR-08, deren Zahlen an einer Einstellung hängen (1208-A8, P4). `null` = der feste Text gilt
 * (Voreinstellung, oder die Einstellung berührt die Zeile nicht).
 */
function ownText(id: string, rules: FormationRules): Text | null {
  const c = rules.abcdDeepestC;
  if (id === 'ABCD-06') {
    // Bei 100 % gibt es die Zeile nicht
    if (c === DEFAULT_FORMATION_RULES.abcdDeepestC || c >= 1) return null;
    const ext = round3(1 - c);
    const pct = round3(c * 100);
    return [
      `Seviye 1, AB’nin Fib −${dec('tr', ext)} uzantısına ulaşır (C en fazla %${dec('tr', pct)})`,
      `Level 1 reaches the Fib −${dec('en', ext)} extension of AB (C at most ${dec('en', pct)}%)`,
      `Level 1 erreicht die Verlängerung Fib −${dec('de', ext)} von AB (C höchstens ${dec('de', pct)} %)`,
    ];
  }
  if (id === 'GAR-08' && rules.gartleyC === 'abcd') {
    // Ab 0,886 schließt GAR-16 aus: dort ist die Grenze selbst nicht mehr erlaubt
    const max = Math.min(c, FIB_PARAMS.lastLevel);
    const below = max >= FIB_PARAMS.lastLevel;
    return [
      `C düzeltme derinliği en az Fib 0,382, ${below ? `Fib ${dec('tr', max)}’nın altında` : `en fazla Fib ${dec('tr', max)}`}`,
      `The correction depth of C is at least Fib 0.382 and ${below ? 'below' : 'at most'} Fib ${dec('en', max)}`,
      `Korrekturtiefe von C mindestens Fib 0,382 und ${below ? 'unter' : 'höchstens'} Fib ${dec('de', max)}`,
    ];
  }
  return null;
}

/** ABCD-30 mit der Stufe: die Zeilen, die „Level 1“ sagen, messen beim verlängerten AB=CD dort (1212-A29.1) */
function extendedText(level: number): Text {
  return [
    `Uzayan AB=CD: Seviye 1 dönmeden geçildi; bu adayda „Seviye 1“ satırları ${dec('tr', level)} seviyesini ölçer`,
    `Extended AB=CD: level 1 was passed without a turn; on this candidate the “level 1” rows measure level ${dec('en', level)}`,
    `Verlängertes AB=CD: Level 1 wurde ohne Umkehr überschritten; bei diesem Kandidaten messen die „Level 1“-Zeilen das Level ${dec('de', level)}`,
  ];
}

/** Kurztext der Bedingung in der Sprache mit den angewendeten Regeln; null, wenn keiner geschrieben ist. `value`: gemessener Wert der Zeile */
export function ruleText(locale: Locale, id: string, rules: FormationRules = DEFAULT_FORMATION_RULES, value?: number): string | null {
  const own = id === 'ABCD-30' && value !== undefined ? extendedText(value) : ownText(id, rules);
  return (own ?? RULE_TEXTS[id])?.[INDEX[locale]] ?? null;
}
