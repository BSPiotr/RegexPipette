// Ported from SillyTavern public/scripts/utils.js:1404 (regexFromString)
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging). AGPL-3.0.

/**
 * Parses a `/pattern/flags` string. Returns undefined when the regex is invalid.
 * Unusual cases behave as in SillyTavern: a string without slashes is used as the
 * pattern, and invalid flags make the whole string, slashes included, the pattern.
 */
export function regexFromString(input: string): RegExp | undefined {
    try {
        const m = input.match(/(\/?)(.+)\1([a-z]*)/i) as RegExpMatchArray;
        if (m[3] && !/^(?!.*?(.).*?\1)[gmixXsuUAJ]+$/.test(m[3])) {
            return RegExp(input);
        }
        return new RegExp(m[2]!, m[3]);
    } catch {
        return undefined;
    }
}

/** Returns the reason the regex fails to compile, for error messages. */
export function regexErrorText(input: string): string {
    try {
        const m = input.match(/(\/?)(.+)\1([a-z]*)/i);
        if (!m) return 'The find regex is empty.';
        if (m[3] && !/^(?!.*?(.).*?\1)[gmixXsuUAJ]+$/.test(m[3])) {
            RegExp(input);
        } else {
            new RegExp(m[2]!, m[3]);
        }
        return '';
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}
