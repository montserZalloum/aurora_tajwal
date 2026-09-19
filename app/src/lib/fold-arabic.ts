/**
 * Fold the Arabic spellings that mean the same key to a typist: tashkeel and tatweel
 * dropped, the hamza-on-alef forms to ا, ة to ه, ى to ي, ؤ to و, ئ to ي and a bare ء
 * dropped. Latin is lower-cased. For matching only — never for display or storage.
 */
export function foldArabic(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064A')
    .replace(/\u0621/g, '')
    .trim()
}
