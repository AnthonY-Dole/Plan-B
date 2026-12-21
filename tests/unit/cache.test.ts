import { describe, expect, it } from 'vitest';
import { MemoryCache } from '../../src/lib/cache.js';

describe('MemoryCache', () => {
  it('stocke et relit une valeur avant expiration', () => {
    const cache = new MemoryCache(() => 1000);
    cache.set('a', { value: 42 }, 500);
    expect(cache.get<{ value: number }>('a')).toEqual({ value: 42 });
  });

  it('oublie une valeur après expiration du TTL', () => {
    let now = 1000;
    const cache = new MemoryCache(() => now);
    cache.set('a', 'valeur', 500);
    now = 1499;
    expect(cache.get('a')).toBe('valeur');
    now = 1500;
    expect(cache.get('a')).toBeUndefined();
  });

  it('ne stocke rien quand le TTL est nul ou négatif', () => {
    const cache = new MemoryCache();
    cache.set('a', 'valeur', 0);
    cache.set('b', 'valeur', -10);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBeUndefined();
  });

  it('évince l’entrée la plus ancienne quand le cache est plein', () => {
    const cache = new MemoryCache(() => 0, 2);
    cache.set('a', 1, 1000);
    cache.set('b', 2, 1000);
    cache.set('c', 3, 1000);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe(2);
    expect(cache.get('c')).toBe(3);
  });
});
