import { describe, expect, it } from 'vitest'
import type { GraphNodeRow } from '../api/client/memory'
import { CACHE_CAP, GRID, NodeCache, gridStep, tilesFor } from '../pages/overview/memoryGraph/nodeCache'

const rows = (prefix: string, n: number, from = 0): GraphNodeRow[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${from + i}`, kind: 'fact', x: i, y: 0, cluster: 0, weight: 1, label: '', ref: '', record: { kind: 'fact', id: `${prefix}${from + i}` } }) as unknown as GraphNodeRow)

describe('the memory graph node cache', () => {
  it('cuts the layout into a fixed grid and lists the tiles a box covers', () => {
    expect(gridStep([0, 0, 400, 100])).toBe(400 / GRID)
    expect(gridStep([5, 5, 5, 5])).toBeGreaterThan(0)
    expect(tilesFor([0, 0, 150, 50], 100).map(t => t.key)).toEqual(['100:0:0', '100:1:0'])
    expect(tilesFor([-10, -10, 10, 10], 100).map(t => t.box)).toEqual([[-100, -100, 0, 0], [-100, 0, 0, 100], [0, -100, 100, 0], [0, 0, 100, 100]])
  })

  it('reads a tile once, keeps shared nodes until their last tile goes, and drops the oldest tiles past the cap', () => {
    const cache = new NodeCache()
    cache.add('a', rows('n', 3))
    const version = cache.version
    // A tile already held is not read again.
    cache.add('a', rows('other', 5))
    expect(cache.version).toBe(version)
    expect(cache.size).toBe(3)
    // Tile b shares n2 with tile a.
    cache.add('b', [...rows('n', 1, 2), ...rows('b', CACHE_CAP - 3)])
    expect(cache.has('a') && cache.has('b')).toBe(true)
    expect(cache.size).toBe(CACHE_CAP)
    // One more tile passes the cap: the oldest (a) goes, but n2 stays for b.
    cache.add('c', rows('c', 2))
    expect(cache.has('a')).toBe(false)
    expect(cache.get('n0')).toBeUndefined()
    expect(cache.get('n2')?.id).toBe('n2')
    expect(cache.size).toBe(CACHE_CAP)
    expect(cache.all().some(n => n.id === 'c1')).toBe(true)
    // A single tile larger than the cap is kept whole: nothing older is left to drop.
    const big = new NodeCache()
    big.add('only', rows('x', CACHE_CAP + 1))
    expect(big.size).toBe(CACHE_CAP + 1)
    cache.clear()
    expect(cache.size).toBe(0)
    expect(cache.has('b')).toBe(false)
  })
})
