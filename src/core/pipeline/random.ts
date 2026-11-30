// Seeded random numbers for {{random}}. SillyTavern rolls with fresh entropy each time,
// so any generator is faithful; this one makes runs repeatable.

/** FNV-1a hash of a string to a 32-bit seed. */
function hashSeed(seed: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

/** mulberry32. Returns numbers in [0, 1). */
export function createRandom(seed: string): () => number {
    let a = hashSeed(seed);
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
