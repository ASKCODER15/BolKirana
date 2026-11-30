/**
 * Shared phrase helpers for multilingual grocery voice input.
 * Speech recognition still uses the selected device locale; these helpers make
 * the resulting Hindi/English/code-mixed transcript understandable.
 */
const HINDI_DIGITS: Record<string, string> = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

const NUMBER_WORDS: Array<[string, number]> = [
  ['दीड', 1.5], ['did', 1.5], ['डेढ़', 1.5], ['dedh', 1.5],
  ['अडीच', 2.5], ['adich', 2.5], ['ढाई', 2.5], ['dhai', 2.5],
  ['अर्धा', 0.5], ['अर्धी', 0.5], ['ardha', 0.5], ['आधा', 0.5], ['आधी', 0.5], ['aadha', 0.5], ['aadhi', 0.5], ['half', 0.5], ['arai', 0.5], ['அரை', 0.5], ['అర', 0.5], ['ಅರ್ಧ', 0.5], ['അര', 0.5], ['चौथाई', 0.25], ['पाव', 0.25], ['paav', 0.25], ['quarter', 0.25], ['kaal', 0.25],
  ['एक', 1], ['ek', 1], ['one', 1], ['onru', 1], ['oru', 1], ['okati', 1], ['ondu', 1], ['onnu', 1], ['ஒன்று', 1], ['ஒரு', 1], ['ఒకటి', 1], ['ఒక', 1], ['ಒಂದು', 1], ['ಒಂದು', 1], ['ഒന്ന്', 1],
  ['दोन', 2], ['दो', 2], ['don', 2], ['do', 2], ['two', 2], ['irandu', 2], ['rendu', 2], ['eradu', 2], ['randu', 2], ['இரண்டு', 2], ['రెండు', 2], ['ಎರಡು', 2], ['രണ്ട്', 2],
  ['तीन', 3], ['तीन', 3], ['teen', 3], ['three', 3], ['moonu', 3], ['moodu', 3], ['mooru', 3], ['moonnu', 3], ['மூன்று', 3], ['మూడు', 3], ['ಮೂರು', 3], ['മൂന്ന്', 3],
  ['चार', 4], ['चaar', 4], ['char', 4], ['chaar', 4], ['four', 4], ['naangu', 4], ['naalu', 4], ['naalugu', 4], ['naalku', 4],
  ['पाच', 5], ['पाँच', 5], ['पांच', 5], ['paach', 5], ['paanch', 5], ['panch', 5], ['five', 5], ['ainthu', 5], ['aidu', 5], ['anju', 5],
  ['सहा', 6], ['saha', 6], ['छह', 6], ['chhah', 6], ['six', 6],
  ['सात', 7], ['saat', 7], ['seven', 7],
  ['आठ', 8], ['aath', 8], ['eight', 8],
  ['नऊ', 9], ['नौ', 9], ['nau', 9], ['nine', 9],
  ['दहा', 10], ['दस', 10], ['daha', 10], ['das', 10], ['ten', 10],
];

const GENERIC_PRODUCT_TERMS = new Set([
  'packet', 'packets', 'pack', 'pcs', 'pc', 'piece', 'pieces', 'bottle', 'jar',
  'kg', 'kilo', 'kilos', 'kilogram', 'kilograms', 'g', 'gm', 'gram', 'grams',
  'ml', 'l', 'litre', 'litres', 'liter', 'liters', 'box', 'boxes', 'bag',
  'bags', 'pouch', 'pouches', 'unit', 'units', 'dozen', 'किलो', 'किलोग्राम',
  'ग्राम', 'लीटर', 'पैकेट', 'पैक', 'बोतल', 'डिब्बा', 'डब्बा',
]);

const SYNONYM_GROUPS: string[][] = [
  ['sugar', 'chini', 'cheeni', 'चीनी', 'शक्कर', 'sakhar', 'साखर', 'சர்க்கரை', 'sarkkarai', 'చక్కెర', 'chakkera', 'ಸಕ್ಕರೆ', 'sakkare', 'പഞ്ചസാര', 'panchasara'],
  ['rice', 'basmati', 'chawal', 'चावल', 'tandul', 'तांदूळ', 'அரிசி', 'arisi', 'బియ్యం', 'biyyam', 'ಅಕ್ಕಿ', 'akki', 'അരി', 'ari'],
  ['atta', 'aata', 'wheat', 'flour', 'आटा', 'गहू पीठ', 'kanik', 'pith', 'கோதுமை மாவு', 'godhumai', 'గోధుమ పిండి', 'godhuma', 'ಗೋಧಿ ಹಿಟ್ಟು', 'godhi', 'ഗോതമ്പ് പൊടി', 'gothambu'],
  ['milk', 'doodh', 'dudh', 'दूध', 'பால்', 'paal', 'పాలు', 'paalu', 'ಹಾಲು', 'haalu', 'പാൽ'],
  ['toor dal', 'tur dal', 'arhar', 'dal', 'daal', 'दाल', 'तूर डाळ', 'डाळ', 'பருப்பு', 'paruppu', 'పప్పు', 'pappu', 'ಬೇಳೆ', 'bele', 'പരിപ്പ്', 'parippu'],
  ['salt', 'namak', 'नमक', 'mith', 'मीठ', 'உப்பு', 'uppu', 'ఉప్పు', 'ಉಪ್ಪು', 'ഉപ്പ്'],
  ['oil', 'tel', 'तेल', 'எண்ணெய்', 'ennai', 'నూనె', 'noone', 'ಎಣ್ಣೆ', 'enne', 'എണ്ണ', 'enna'],
  ['tea', 'chai', 'चाय', 'chaha', 'चहा', 'தேநீர்', 'theeneer', 'టీ', 'ಚಹಾ', 'ചായ', 'chaya'],
  ['turmeric', 'haldi', 'हल्दी', 'halad', 'हळद', 'மஞ்சள்', 'manjal', 'పసుపు', 'pasupu', 'ಅರಿಶಿನ', 'arishina', 'മഞ്ഞൾ'],
  ['biscuit', 'biscuits', 'बिस्किट', 'பிஸ்கட்', 'బిస్కెట్', 'ಬಿಸ್ಕೆಟ್', 'ബിസ്കറ്റ്'],
  ['maggi', 'noodles', 'मैगी', 'मेगी', 'மேகி', 'మ్యాగీ', 'ಮ್ಯಾಗಿ', 'മാഗി'],
];

export function normalizeVoiceDigits(text: string): string {
  return text.replace(/[०-९]/g, (digit) => HINDI_DIGITS[digit] ?? digit);
}

export function splitVoiceOrderSegments(transcript: string): string[] {
  const normalized = normalizeVoiceDigits(transcript.trim());
  return normalized
    .replace(/[,;+&\n]+/g, '|')
    .replace(/\s+\b(?:and|aur|aani|ani|matrum|mariyu|matte|oppam)\b\s+/giu, '|')
    .replace(/\s*(?:और|आणि|மற்றும்|మరియు|ಮತ್ತು|ഒപ്പം)\s*/gu, '|')
    .split('|')
    .map((segment) => segment.trim())
    .filter(Boolean);
}

export function extractVoiceQuantity(segment: string, defaultQuantity = 1): number {
  const normalized = normalizeVoiceDigits(segment.toLowerCase());
  const gramMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(?:g|gm|gram|grams|ग्राम)\b/u);
  if (gramMatch) {
    const grams = Number(gramMatch[1]);
    if (Number.isFinite(grams) && grams > 0) return Math.min(100, Number((grams / 1000).toFixed(3)));
  }
  const numeric = normalized.match(/(?:^|[^\p{L}])([0-9]+(?:\.[0-9]+)?)(?=$|[^\p{L}])/u);
  if (numeric) {
    const value = Number(numeric[1]);
    if (Number.isFinite(value) && value > 0) return Math.min(100, value);
  }
  for (const [word, value] of NUMBER_WORDS) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp('(?:^|[^\\p{L}\\p{N}])' + escaped + '(?=$|[^\\p{L}\\p{N}])', 'iu').test(normalized)) {
      return Math.min(100, value);
    }
  }
  return defaultQuantity;
}

export function getMultilingualProductTerms(fields: string[]): string[] {
  const base = fields.join(' ').toLocaleLowerCase();
  const terms = new Set<string>();
  for (const field of fields) {
    for (const token of field.toLocaleLowerCase().split(/[,/;|\s]+/u)) {
      if (token.length >= 2 && !GENERIC_PRODUCT_TERMS.has(token)) terms.add(token);
    }
  }
  for (const group of SYNONYM_GROUPS) {
    if (group.some((term) => base.includes(term.toLocaleLowerCase()))) {
      for (const term of group) terms.add(term.toLocaleLowerCase());
    }
  }
  return Array.from(terms).sort((a, b) => b.length - a.length);
}

export function getVoiceSynonymGroup(concept: string): string[] {
  const key = concept.toLocaleLowerCase();
  return SYNONYM_GROUPS.find((group) => group.some((term) => term.toLocaleLowerCase() === key)) ?? [concept];
}
