/**
 * Foundry's Collection extends Map but iterates values, so `.entries()` must survive after an `instanceof Map` check.
 * @param {unknown} value A Map or a Foundry Collection.
 * @returns {Record<string, unknown>} The entries as a plain object.
 */
export function toPlainObject(value) {
    /** @type {Record<string, unknown>} */
    const plain = {};
    if (!(value instanceof Map)) return plain;
    for (const [key, entry] of value.entries()) plain[String(key)] = entry;
    return plain;
}
