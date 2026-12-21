/** Titles the end-to-end and check runs leave open on staging (plan 1.42 item 15). Each is a title prefix. */
export const TEST_TITLE_PREFIXES = ["[e2e", "[flow-13", "CSP check test", "Cloudflare staging check"];

/** The SQL "like" patterns for the prefixes; "%", "_" and "\\" in a prefix are escaped so only the start is matched. */
export const titlePatterns = (prefixes = TEST_TITLE_PREFIXES) => prefixes.map((p) => p.replace(/[\\%_]/g, "\\$&") + "%");
