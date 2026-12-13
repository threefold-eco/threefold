// @ts-check
// Language detection from the text alone: the script first, then stopwords. Chinese script (Traditional or Simplified).
// This file has no imports, so the i18n scanner (modules/product/i18n/) can use it without the market profiles
// (docs/open-source.md, OS-2). test/i18n-closure.test.mjs keeps it so. Variant tagging by market is in language.mjs.
//
// Origin of the data (OS-7). STOPWORDS (12 languages, 11 to 15 common words each) and CHINESE_PAIRS (Traditional and
// Simplified forms of common characters) were written in this file for threefold (commits e5b761c and 285aad3,
// November 2026). They are not copied from a published list: the MIT stopwords-iso lists that the market glossary uses
// (modules/product/market/data/README.md) are a different, much longer set. The words and the character pairs are
// facts of each language, so no notice is needed. An owner has not confirmed this origin in person.

// Additions of 3 Dec 2026 (BUG-833): TikTok captions in Vietnam and Indonesia were stored as Portuguese or Italian. Indonesian everyday
// words ("dan", "itu", "aku", "banget") and Malay ones ("boleh", "sangat") were missing, so the one Indonesian "di" (also an Italian
// stopword) decided the text; and Vietnamese "em" and "con" are Portuguese and Spanish stopwords. Each word added is checked against the
// other lists and against everyday Portuguese, Italian, Spanish and Polish ("mau", "cara", "ya", "da", "do" and "tak" are left out).
const STOPWORDS = {
  en: ["the", "and", "you", "your", "with", "for", "to", "of", "is", "in", "app"],
  es: ["el", "la", "los", "las", "y", "de", "con", "para", "tu", "tus", "que", "en", "una"],
  pt: ["o", "os", "as", "e", "de", "com", "para", "seu", "sua", "que", "em", "uma", "você", "não", "é", "pra", "muito", "isso", "eu", "meu", "minha", "esse", "essa", "já"],
  de: ["der", "die", "das", "und", "mit", "für", "dein", "deine", "ist", "zu", "ein", "eine"],
  fr: ["le", "la", "les", "et", "de", "avec", "pour", "votre", "vos", "des", "une", "est"],
  it: ["il", "di", "per", "che", "anche", "non", "sono", "questo", "nella", "tutti", "della", "delle", "dei", "gli", "più", "mia", "mio", "questa", "ho", "hanno", "nel", "alla", "ogni", "molto", "tutto", "ancora", "perché"],
  nl: ["het", "een", "van", "voor", "met", "op", "zijn", "haar", "naar", "ook", "maar", "bij", "uit", "jouw", "als", "niet", "deze", "onze", "geen", "wij", "jij", "kunt", "wordt", "heeft"],
  pl: ["nie", "się", "dla", "jak", "jest", "oraz", "jego", "przez", "tylko", "twoja", "twoje", "możesz", "bardzo", "będzie", "aplikacji"],
  sv: ["och", "att", "det", "som", "ett", "på", "är", "för", "med", "till", "inte", "från", "ditt", "dina", "också"],
  tr: ["ve", "bir", "bu", "için", "ile", "çok", "daha", "kadar", "gibi", "olan", "olarak", "her", "veya", "şimdi", "tüm"],
  id: [
    "yang", "untuk", "dengan", "dari", "ini", "dalam", "bisa", "tidak", "juga", "adalah", "kamu", "anda", "akan", "lebih", "semua",
    "dan", "itu", "ada", "aku", "saya", "kita", "gak", "nggak", "udah", "sudah", "banget", "buat", "jadi", "lagi", "kalau", "kalo", "tapi",
    "atau", "karena", "pakai", "pake", "nih", "sih", "aja", "bikin", "cuma", "biar", "yuk", "nak", "boleh", "dah", "pun", "sangat",
  ],
  vi: [
    "và", "của", "cho", "với", "các", "những", "trong", "được", "không", "này", "để", "bạn", "một", "nhiều", "người",
    "là", "có", "mình", "thì", "mà", "đã", "sẽ", "rồi", "cũng", "khi", "về", "từ", "như", "lại", "nhé", "nha", "ạ",
  ],
};

const STOPWORD_SETS = Object.fromEntries(
  Object.entries(STOPWORDS).map(([lang, list]) => [lang, new Set(list)]),
);

/** Languages detectLanguage can return. */
export const DETECTABLE_LANGUAGES = [
  ...Object.keys(STOPWORDS),
  "ja",
  "ko",
  "zh",
  "th",
  "ar",
  "hi",
  "he",
];

/** The version of detectLanguage and languageEvidence. Raise it when either changes: the ad count's check version derives from it. */
// 2 (3 Dec 2026, BUG-833): Vietnamese letters, more Indonesian, Malay, Vietnamese and Portuguese stopwords, hashtags and @mentions left
// out of the stopword count, NFC before the counts, and an exact tie goes to the market's language.
export const DETECTOR_VERSION = 2;

/** Below this many words, a stopword answer is a guess (issue 160: "Banco Uno para ti" holds two Spanish stopwords and is a name). */
export const MIN_EVIDENCE_WORDS = 4;

/**
 * Languages close enough that a short text can hold more of the other's stopwords than its own: Spanish and Portuguese share "que",
 * "de", "para", and Spanish writes "e" before "i" ("e imágenes") and "o" for "or", both Portuguese stopwords. Only this pair, on
 * evidence: with Italian in the group, an Italian Booking.com ad in Mexico ("la tua nuova struttura ... di ... per") was read as Spanish.
 */
const CLOSE_LANGUAGES = [["es", "pt"]];
// Portuguese stopwords that are also everyday Spanish words: a lead made only of these says nothing about the language.
const SHARED_ES_PT = new Set(["e", "o"]);
// The flip applies to short texts only: in a long text the stopword counts speak for themselves.
const SHORT_TEXT_WORDS = 30;

/**
 * Stopwords of other languages that are also everyday words of the market's language (BUG-833, issue 160): Indonesian writes "di"
 * (in, at), "per" and "para" (a plural marker); Vietnamese typed without its marks writes "em" (I, younger sibling) and "con" (child);
 * Dutch writes "de" (the, shared with es/pt/fr) and "die" (that/those, shared with de). When every stopword hit from other languages
 * is one of these shared words, they say nothing against the market's language: "Tips hemat di akhir bulan" in Indonesia is not Italian,
 * and "Ontdek de beste deals" or "Schoenen die lekker zitten" in the Netherlands is not Spanish or German. With no market-own stopword,
 * the answer stays weak evidence (languageEvidence).
 */
const SHARED_WITH_MARKET = { id: new Set(["di", "per", "para"]), vi: new Set(["em", "con"]), nl: new Set(["de", "die"]) };

/**
 * Letters only Vietnamese writes among the Latin-script languages threefold detects: ơ, ư and the stacked tone letters of the Latin
 * Extended Additional block (ạ ả ấ ầ ẩ ẫ ậ ắ ằ ... ỹ). Portuguese, Spanish and Italian write none of them (their à, á, ã, â, é, ê, õ
 * and ô are in Latin-1, outside this set). Đ/đ is Vietnamese but also Croatian, so it only adds to a count that has one of these.
 */
const VIETNAMESE_LETTERS = /[ơưƠƯ\u1EA0-\u1EF9]/gu;
const D_STROKE = /[đĐ]/gu;

/** How many Vietnamese-only letters a text holds (NFC; đ counts only beside another one). */
export function vietnameseLetters(text = "") {
  const nfc = String(text ?? "").normalize("NFC");
  const own = (nfc.match(VIETNAMESE_LETTERS) || []).length;
  return own ? own + (nfc.match(D_STROKE) || []).length : 0;
}

/**
 * The language of a text, from its script, then its stopwords. `prefer` is the language the caller expects (the market's). It wins a
 * close call between Spanish and Portuguese only when all of these hold: the text is short, `prefer` has at least one stopword and at
 * most one fewer than the winner, and every stopword the winner has that `prefer` lacks is a word both languages write. 1 Dec 2026: a
 * Spanish ChatGPT ad in Mexico ("... que cree rápidamente escenas ..., paisajes detallados e imágenes ...") held es "que", pt "que" and
 * "e"; it is Spanish. "Frete grátis em compras acima de R$ 99" stays Portuguese in Mexico ("em" is Portuguese only), and "Ofertas de la
 * semana para ti" stays Spanish in Brazil ("la" is Spanish only).
 * BUG-833 (3 Dec 2026): Vietnamese letters (vietnameseLetters) count with the Vietnamese stopwords, and Vietnamese wins when that sum is
 * at least the best other language's stopwords: "Em chơi game này mỗi ngày" holds Portuguese "em" and was stored as pt. An English text
 * that names one Vietnamese dish ("the best phở in town with your friends") stays English. Any other exact tie (Indonesian "ini" against
 * Italian "di") goes to `prefer` when it is one of the tied languages, except Spanish against Portuguese, which has the rule above.
 * @param {string} [text]
 * @param {{ prefer?: string | null }} [opts]
 */
export function detectLanguage(text = "", { prefer = null } = {}) {
  if (!text || !text.trim()) return null;
  // NFC first: a caption typed with combining marks ("để" as d + e + two marks) splits into "de", a Portuguese stopword.
  const nfc = text.normalize("NFC");
  const count = (re) => (nfc.match(re) || []).length;
  const kana = count(/[぀-ヿ]/g);
  const hangul = count(/[가-힯]/g);
  const han = count(/[一-鿿]/g);
  const latin = count(/[a-zA-Z]/g);
  if (hangul > latin * 0.2 && hangul >= kana) return "ko";
  if (kana > 5) return "ja";
  if (han > latin * 0.2) return "zh";

  const thai = count(/[\u0E00-\u0E7F]/g);
  const arabic = count(/[\u0600-\u06FF\u0750-\u077F]/g);
  const devanagari = count(/[\u0900-\u097F]/g);
  const hebrew = count(/[\u0590-\u05FF]/g);
  if (thai > latin * 0.2 && thai >= 3) return "th";
  if (arabic > latin * 0.2 && arabic >= 3) return "ar";
  if (devanagari > latin * 0.2 && devanagari >= 3) return "hi";
  if (hebrew > latin * 0.2 && hebrew >= 3) return "he";

  const hits = stopwordHits(nfc);
  let best = null;
  let bestScore = 0;
  let tied = [];
  for (const [lang, found] of Object.entries(hits)) {
    if (found.length > bestScore) {
      best = lang;
      bestScore = found.length;
      tied = [lang];
    } else if (found.length && found.length === bestScore) tied.push(lang);
  }
  const vietnamese = vietnameseLetters(nfc);
  if (vietnamese) {
    const otherBest = Math.max(0, ...Object.entries(hits).filter(([lang]) => lang !== "vi").map(([, found]) => found.length));
    if (hits.vi.length + vietnamese >= otherBest) return "vi";
  }
  if (best && prefer && best !== prefer && CLOSE_LANGUAGES.some((g) => g.includes(best) && g.includes(prefer))) {
    const preferred = hits[prefer]?.length ?? 0;
    const lead = hits[best].filter((w) => !STOPWORD_SETS[prefer].has(w));
    const words = (nfc.match(/\p{Script=Latin}+/gu) || []).length;
    if (preferred > 0 && bestScore - preferred <= 1 && words <= SHORT_TEXT_WORDS && lead.every((w) => SHARED_ES_PT.has(w))) return prefer;
  }
  if (best && prefer && best !== prefer && tied.length > 1 && tied.includes(prefer) && !CLOSE_LANGUAGES.some((g) => g.includes(best) && g.includes(prefer))) return prefer;
  const shared = prefer ? SHARED_WITH_MARKET[prefer] : null;
  if (best && shared && Object.entries(hits).every(([lang, found]) => lang === prefer || found.every((w) => shared.has(w)))) return prefer;
  // BUG-624: short Turkish copy holds no stopword ("Tommy Hilfiger Modellerini Keşfedin!", 9 of 13 sampled ads in Turkey, 1 Dec 2026), so
  // it got no language. Where the caller expects Turkish (the tr market) and no stopword of any language is found, Turkish letters decide
  // it; not with Azerbaijani's ə, and not when an English call to action names a Turkish place ("Discover İstanbul").
  if (!best && prefer === "tr") {
    const plain = nfc.replace(WEB_ADDRESS, " ");
    if (TURKISH_LETTERS.test(plain) && !/ə/iu.test(plain) && !ENGLISH_CTA.test(plain)) return "tr";
  }
  return best;
}

/**
 * detectLanguage's answer and whether it rests on enough evidence to call an ad local (issue 160). A script decides on its own. A
 * stopword answer is weak when the text has under MIN_EVIDENCE_WORDS words, when another language holds as many stopwords or more (a
 * tie or a close call that `prefer` decided), or when every stopword the winner holds is also a stopword of the runner-up (a lead made
 * only of shared words). Turkish told by its letters (BUG-624) needs the words only, and so does Vietnamese told by two or more
 * Vietnamese-only letters (BUG-833).
 * @param {string} [text]  @param {{ prefer?: string | null }} [opts]
 * @returns {{ lang: string | null, strong: boolean }}
 */
export function languageEvidence(text = "", { prefer = null } = {}) {
  const lang = detectLanguage(text, { prefer });
  if (!lang) return { lang: null, strong: false };
  if (!STOPWORD_SETS[lang]) return { lang, strong: true };
  const words = (text.normalize("NFC").replace(WEB_ADDRESS, " ").match(/\p{Script=Latin}+/gu) || []).length;
  if (words < MIN_EVIDENCE_WORDS) return { lang, strong: false };
  if (lang === "vi" && vietnameseLetters(text) >= 2) return { lang, strong: true };
  const hits = stopwordHits(text);
  const mine = hits[lang].length;
  // No stopword of its own: strong only when no language's stopword was found either (Turkish or Vietnamese told by letters), weak when
  // the market's language won on words it shares with another (SHARED_WITH_MARKET).
  if (mine === 0) return { lang, strong: Object.values(hits).every((found) => !found.length) };
  let runnerUp = null;
  let theirs = 0;
  for (const [l, found] of Object.entries(hits)) {
    if (l !== lang && found.length > theirs) {
      runnerUp = l;
      theirs = found.length;
    }
  }
  if (theirs >= mine) return { lang, strong: false };
  if (runnerUp && hits[lang].every((w) => STOPWORD_SETS[runnerUp].has(w))) return { lang, strong: false };
  return { lang, strong: true };
}

const TURKISH_LETTERS = /[ıİğĞşŞçÇöÖüÜ]/u;
const ENGLISH_CTA = /\b(?:discover|visit|explore|shop|book|buy|get|now|new|sale|free|download|learn|more)\b/i;

// Web addresses in copy ("www.telcel.com", "bancoplata.mx/es"): their labels are not words of the text. "com" is a Portuguese
// stopword, so a Mexican ad titled "www.telcel.com" was read as Portuguese (issue 160, 1 Dec 2026).
const WEB_ADDRESS = /(?:https?:\/\/)?[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?:\/\S*)?/gu;

/**
 * The stopwords of each stopword language that the text holds, with repeats: the evidence behind
 * detectLanguage's answer for Latin-script text. A caller that knows which language the text should be
 * can weigh it (CHK-CORE-010 does, BUG-077). Web addresses, hashtags and @mentions are left out: "#di" or "@la.tienda" is a tag, not
 * a word of the sentence (BUG-833).
 * @param {string} [text]
 * @returns {Record<string, string[]>}
 */
export function stopwordHits(text = "") {
  const words = text.normalize("NFC").toLowerCase().replace(TAGS, " ").replace(WEB_ADDRESS, " ").match(/\p{Script=Latin}+/gu) || [];
  return Object.fromEntries(Object.entries(STOPWORD_SETS).map(([lang, set]) => [lang, words.filter((w) => set.has(w))]));
}

const TAGS = /[#＃@][\p{L}\p{M}\p{N}_.]+/gu;

const CHINESE_PAIRS = [
  // Traditional / Simplified pairs: high-frequency general vocabulary
  ["這", "这"], ["們", "们"], ["時", "时"], ["說", "说"], ["會", "会"],
  ["對", "对"], ["發", "发"], ["為", "为"], ["開", "开"], ["關", "关"],
  ["後", "后"], ["裡", "里"], ["麼", "么"], ["個", "个"], ["來", "来"],
  ["網", "网"], ["軟", "软"], ["體", "体"], ["載", "载"], ["學", "学"],
  ["習", "习"], ["語", "语"], ["讀", "读"], ["寫", "写"], ["買", "买"],
  ["賣", "卖"], ["錢", "钱"], ["點", "点"], ["電", "电"], ["視", "视"],
  ["話", "话"], ["圖", "图"], ["書", "书"], ["長", "长"], ["東", "东"],
  ["車", "车"], ["門", "门"], ["問", "问"], ["間", "间"], ["頁", "页"],
  ["題", "题"], ["實", "实"], ["現", "现"], ["帳", "帐"], ["戶", "户"],
  ["號", "号"], ["歡", "欢"],
  // Additional high-frequency pairs (app, tech, and everyday vocabulary)
  ["應", "应"], ["設", "设"], ["計", "计"], ["訊", "讯"], ["數", "数"],
  ["據", "据"], ["報", "报"], ["連", "连"], ["線", "线"], ["備", "备"],
  ["機", "机"], ["動", "动"], ["態", "态"], ["錄", "录"], ["購", "购"],
  ["獲", "获"], ["戰", "战"], ["戲", "戏"], ["樂", "乐"], ["創", "创"],
  ["業", "业"], ["務", "务"], ["專", "专"], ["屬", "属"], ["選", "选"],
  ["擇", "择"], ["導", "导"], ["覽", "览"], ["尋", "寻"], ["證", "证"],
  ["驗", "验"], ["評", "评"], ["價", "价"], ["費", "费"], ["級", "级"],
  ["換", "换"], ["傳", "传"], ["輸", "输"], ["運", "运"], ["轉", "转"],
  ["單", "单"], ["簡", "简"], ["雜", "杂"], ["總", "总"], ["結", "结"],
  ["聯", "联"], ["絡", "络"], ["統", "统"], ["規", "规"], ["則", "则"],
  ["質", "质"], ["標", "标"], ["確", "确"], ["認", "认"], ["頻", "频"],
  ["讚", "赞"], ["訂", "订"], ["閱", "阅"], ["郵", "邮"], ["歷", "历"],
  ["記", "记"], ["憶", "忆"], ["儲", "储"], ["檔", "档"], ["夾", "夹"],
  ["區", "区"], ["廣", "广"], ["萬", "万"], ["億", "亿"], ["兩", "两"],
  ["無", "无"], ["與", "与"], ["讓", "让"], ["給", "给"], ["帶", "带"],
  ["幫", "帮"], ["隨", "随"], ["盡", "尽"], ["獨", "独"], ["節", "节"],
  ["寶", "宝"], ["貝", "贝"], ["護", "护"], ["隱", "隐"], ["權", "权"],
  ["終", "终"], ["極", "极"], ["輕", "轻"], ["優", "优"], ["勝", "胜"],
  ["負", "负"], ["獎", "奖"], ["勵", "励"], ["幣", "币"], ["庫", "库"],
  ["進", "进"], ["變", "变"], ["頭", "头"], ["過", "过"], ["經", "经"],
  ["場", "场"], ["樣", "样"], ["聲", "声"], ["熱", "热"], ["愛", "爱"],
  ["飛", "飞"], ["風", "风"], ["離", "离"], ["組", "组"], ["師", "师"],
  ["隊", "队"], ["團", "团"], ["臉", "脸"], ["畫", "画"], ["資", "资"],
  ["處", "处"], ["際", "际"], ["國", "国"],
];

const HANT_CHARS = new Set(CHINESE_PAIRS.map(([t]) => t));
const HANS_CHARS = new Set(CHINESE_PAIRS.map(([, s]) => s));

/**
 * Detect Traditional ('Hant') vs Simplified ('Hans') script for Chinese text.
 * Returns null when too few telling characters are present or when counts tie.
 */
export function chineseScript(text = "") {
  if (!text) return null;
  let hant = 0;
  let hans = 0;
  for (const ch of text) {
    if (HANT_CHARS.has(ch)) hant++;
    else if (HANS_CHARS.has(ch)) hans++;
  }
  if (hant === 0 && hans === 0) return null;
  if (hant === hans) return null;
  return hant > hans ? "Hant" : "Hans";
}
