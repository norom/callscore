/**
 * Random ids for sharing.
 *
 * A link id names a shared match and a key proves who may write to it, so both
 * must be unguessable: they come from the platform's secure random source, not
 * Math.random. The alphabet is URL-safe, so an id can sit in a link unescaped,
 * and it has exactly 64 characters, so taking the low six bits of a random
 * byte picks each one with equal probability (no modulo bias).
 */

export const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export const LINK_ID_LENGTH = 20;
export const KEY_LENGTH = 32;
export const MATCH_ID_LENGTH = 12;

/** `fill` is replaceable so a test can feed known bytes. */
export function randomId(length, fill = (bytes) => crypto.getRandomValues(bytes)) {
  const bytes = new Uint8Array(length);
  fill(bytes);
  let id = "";
  for (const byte of bytes) id += ALPHABET[byte & 63];
  return id;
}
