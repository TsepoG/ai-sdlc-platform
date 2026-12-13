// @ts-check

/**
 * The shape of an Anthropic API key: a fixed prefix and a long token. Only the shape is checked;
 * the API is the judge of whether a key is valid.
 */
const API_KEY_SHAPE = /^sk-ant-[\w-]{20,}$/;

/**
 * Whether a value has the shape of an Anthropic API key. The secrets stack fills the secret with
 * a random generated value until the owner puts a key in it, and that value never has this shape,
 * so the service can fall back to the stub instead of failing every run (ADR 0009).
 * @param {string | undefined} key Candidate key; never logged.
 * @returns {boolean} Whether it looks like a key.
 */
export function looksLikeAnthropicApiKey(key) {
  return key !== undefined && API_KEY_SHAPE.test(key);
}
