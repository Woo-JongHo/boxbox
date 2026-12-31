/** @file Measure display columns independently of source offsets and encodings. */

/** Hangul, Han and Kana. Terminals and editors render them at different widths, so no column may be placed after them. */
const WIDE = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** True when the default policy cannot safely place a later column. */
export function hasWideCharacters(value: string): boolean {
	return WIDE.test(value);
}

/**
 * Characters whose rendered width `displayWidth` cannot state for every monospace CJK font: combining marks,
 * conjoining Hangul jamo, zero-width and directional controls, emoji, CJK symbols and punctuation, enclosed and
 * compatibility CJK, and halfwidth/fullwidth forms. The `east-asian-width` policy still refuses columns after them.
 */
const AMBIGUOUS = /[\p{M}\p{Extended_Pictographic}\u1160-\u11FF\uD7B0-\uD7FF\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2E80-\u303F\u3200-\u33FF\uFE10-\uFE6F\uFF00-\uFFEF]/u;

/** True when the East Asian width policy cannot safely place a later column. */
export function hasAmbiguousWidth(value: string): boolean {
	return AMBIGUOUS.test(value);
}

/** Language-agnostic pure utility. Computes screen display width with tab stops of 4 and Hangul, Han and Kana as 2 columns. */
export function displayWidth(value: string): number {
	return displayWidthAt(value, 0);
}

/** Measure the width occupied by text starting at the given zero-based display column. */
export function displayWidthAt(value: string, startColumn: number): number {
	let column = startColumn;
	for (const character of value) {
		if (character === "\t") {
			column += 4 - column % 4;
		} else if (WIDE.test(character)) {
			column += 2;
		} else {
			column += 1;
		}
	}
	return column - startColumn;
}
