// Where a web address in running text ends. Chinese and Japanese are written without spaces, so the
// sentence may go on right after it: `http://localhost:3000を開いて`, `（https://example.com/docs）です`.
//
// An address may itself hold such letters (`/wiki/日本`), so only what cannot well be part of it ends it:
// - their punctuation and brackets, but for a middle dot between two of these letters, as in a name;
// - any of these letters right after a port;
// - hiragana right after a Latin letter or a digit: it is what joins a word to the sentence. Right
//   after a slash it may begin a name, so there only U+3092 does, which begins no word.
const PUNCTUATION = String.raw`[\u3000-\u3004\u3008-\u3020\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]`
const LETTER = String.raw`[\u3005-\u3007\u3040-\u30fa\u30fc-\u30ff\u3400-\u9fff\uf900-\ufaff]`
const HIRAGANA = String.raw`[\u3041-\u309f]`
const MIDDLE_DOT = String.raw`(?<!${LETTER})\u30fb|\u30fb(?!${LETTER})`
const END = String.raw`${PUNCTUATION}|${MIDDLE_DOT}|(?<=:\/\/[^\s\/?#]*:\d+)${LETTER}|(?<=\w)${HIRAGANA}|(?<=\/)\u3092`

/**
 * A web address in a line of a terminal, as xterm's web links addon takes it (its own pattern, but
 * for where such text ends it).
 */
export const WEB_ADDRESS = new RegExp(
  String.raw`(https?|HTTPS?):[\/]{2}(?:(?!${END})[^\s"'!*(){}|\\\^<>\x60])*(?:(?!${END})[^\s"':,.!?{}|\\\^~\[\]\x60()<>])`,
)
const ENDS = new RegExp(END)

/** How much of `address`, a web address written in running text, is the address: all of it, most often. */
export function webAddressEnd(address: string): number {
  if (!/^https?:\/\//i.test(address)) return address.length
  const at = ENDS.exec(address)?.index ?? address.length
  // Nothing of an address before it: left as it was.
  return at > address.indexOf('//') + 2 ? at : address.length
}
