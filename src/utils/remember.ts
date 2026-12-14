/**
 * Keeps a value for the last few keys used, `limit` of them, and returns it: a key used again moves to
 * the end, and the key used longest ago is let go of. For notes, a few, as one is often open in two
 * panes, or embedded in another.
 */
export function remember<V>(cache: Map<string, V>, key: string, value: V, limit = 8): V {
	cache.delete(key);
	cache.set(key, value);
	if (cache.size > limit) cache.delete(cache.keys().next().value as string);
	return value;
}
