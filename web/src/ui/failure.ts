/** How the usual test programs and compilers begin the line of something that failed. One that is only skipped or still to do did not. */
const FAILS = /^[^\S\n]*(?:[✖✗✘×❌]\s|not ok\b(?!.*#\s*(?:skip|todo|SKIP|TODO))|(?:---\s*)?FAIL(?:ED|URE)?\b|(?:error|ERROR|\w*Error|\w*Exception)(?:\[\w+\])?:|\S+(?:[:)]| -)[^\S\n]+error\b|\d+\) \[|thread '[^\n]*' [^\n]*panicked|test [^\n]* \.\.\. FAILED$)/m;
/** Where the first line stands that says what failed, if one can be found. */
export const firstFailure = (text: string): number | undefined => FAILS.exec(text)?.index;
