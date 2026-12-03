// Plate Builder's tests of its edge profile, the plate's own slabs left there.

import { describe, expect, it } from 'vitest';
import {
  CHORD_TOLERANCE,
  EDGE_JITTER,
  EDGE_MIN_GAP,
  EDGE_PROFILES,
  EDGE_STEP,
  edgeInset,
  edgeLevels,
  keptEdgeLevels,
  segmentsFor,
  topEdgeSlabs,
} from './edges';

describe('segmentsFor', () => {
  it('keeps a chord within the tolerance, in multiples of four', () => {
    for (const r of [0.05, 0.5, 2, 10, 80]) {
      const n = segmentsFor(r);
      expect(n % 4).toBe(0);
      expect(r * (1 - Math.cos(Math.PI / n))).toBeLessThanOrEqual(CHORD_TOLERANCE + 1e-12);
    }
  });

  it('has at least 8 and at most 1024', () => {
    expect(segmentsFor(0)).toBe(8);
    expect(segmentsFor(CHORD_TOLERANCE / 2)).toBe(8);
    expect(segmentsFor(1e6)).toBe(1024);
  });
});

describe('edgeInset', () => {
  it('follows a quarter circle for a fillet', () => {
    expect(edgeInset(2, 'fillet', 0)).toBeCloseTo(2, 12);
    expect(edgeInset(2, 'fillet', 2)).toBeCloseTo(0, 12);
    const t = 2 * (1 - Math.cos(Math.PI / 4));
    expect(edgeInset(2, 'fillet', t)).toBeCloseTo(2 * (1 - Math.sin(Math.PI / 4)), 12);
  });

  it('follows a 45° line for a chamfer', () => {
    expect(edgeInset(2, 'chamfer', 0)).toBe(2);
    expect(edgeInset(2, 'chamfer', 0.5)).toBe(1.5);
    expect(edgeInset(2, 'chamfer', 2)).toBe(0);
  });

  it('is 0 beyond the edge and r at its face or past it', () => {
    expect(edgeInset(2, 'fillet', 3)).toBe(0);
    expect(edgeInset(2, 'chamfer', -1)).toBe(2);
  });

  it.each(EDGE_PROFILES)('%s: its own inverse, so it also gives the drop at a distance in from the outline', (profile) => {
    for (const t of [0, 0.3, 0.9, 1.4, 2]) expect(edgeInset(2, profile, edgeInset(2, profile, t))).toBeCloseTo(t, 9);
  });
});

describe('edgeLevels', () => {
  it('has none for a sharp edge', () => {
    expect(edgeLevels(0, 'fillet', EDGE_STEP.export)).toEqual([]);
  });

  it.each([
    [1.5, 'fillet', 'preview', 5],
    [1.5, 'fillet', 'export', 24],
    [1.5, 'chamfer', 'preview', 5],
    [1.5, 'chamfer', 'export', 22],
    [0.2, 'fillet', 'preview', 4],
    [10, 'fillet', 'export', 48],
  ] as const)('%s mm %s, %s: %i levels', (size, profile, quality, count) => {
    expect(edgeLevels(size, profile, EDGE_STEP[quality])).toHaveLength(count);
  });

  it.each(EDGE_PROFILES)('%s: slabs up to the edge’s end, each at the profile’s middle', (profile) => {
    const r = 2;
    const levels = edgeLevels(r, profile, EDGE_STEP.export);
    expect(levels.at(-1)?.t).toBeCloseTo(r, 12);
    let below = 0;
    let wider = r;
    for (const { t, inset } of levels) {
      expect(t).toBeGreaterThan(below);
      expect(inset).toBeLessThan(wider);
      expect(inset).toBeGreaterThan(0);
      // the slab's inset is the profile's between its own two heights
      expect(inset).toBeLessThan(edgeInset(r, profile, below));
      expect(inset).toBeGreaterThan(edgeInset(r, profile, t));
      below = t;
      wider = inset;
    }
  });

  it('samples a fillet uniformly in angle: its middle on the circle', () => {
    const r = 2;
    const levels = edgeLevels(r, 'fillet', EDGE_STEP.preview);
    const n = levels.length;
    levels.forEach(({ t, inset }, k) => {
      expect(t).toBeCloseTo(r * (1 - Math.cos(((k + 1) / n) * (Math.PI / 2))), 12);
      const mid = ((k + 0.5) / n) * (Math.PI / 2);
      expect(inset).toBeCloseTo(r * (1 - Math.sin(mid)), 12);
    });
  });
});

describe('keptEdgeLevels', () => {
  it('merges a fillet’s terraces near the wall, where their insets differ by microns', () => {
    const all = edgeLevels(2, 'fillet', EDGE_STEP.export);
    const kept = keptEdgeLevels(2, 'fillet', EDGE_STEP.export);
    expect(kept.length).toBeLessThan(all.length);
    // the last one, at the wall, is the wall's: the terraces end below r
    expect(kept.at(-1)!.t).toBeLessThan(2);
    for (let k = 1; k < kept.length; k++) expect(kept[k - 1]!.inset - kept[k]!.inset).toBeGreaterThanOrEqual(EDGE_MIN_GAP);
    expect(kept.at(-1)!.inset).toBeGreaterThanOrEqual(EDGE_MIN_GAP);
  });

  it('keeps a chamfer’s levels, which are far enough apart', () => {
    expect(keptEdgeLevels(1, 'chamfer', EDGE_STEP.preview)).toEqual(edgeLevels(1, 'chamfer', EDGE_STEP.preview));
  });
});

describe('topEdgeSlabs (a raised text’s top edge)', () => {
  it('is one slab from its foot to its top when sharp', () => {
    expect(topEdgeSlabs(1.5, 4, 0, 'fillet', EDGE_STEP.export)).toEqual([{ inset: 0, z0: 1.5, z1: 4 }]);
  });

  it('stacks the wall, then the terraces, each on the last, the top one at the top', () => {
    // a 0.5 mm chamfer in a preview: four levels of 0.125 mm
    const slabs = topEdgeSlabs(1.5, 4, 0.5, 'chamfer', EDGE_STEP.preview);
    expect(slabs).toHaveLength(5);
    expect(slabs[0]).toEqual({ inset: 0, z0: 1.5, z1: 4 - 0.5 - EDGE_JITTER });
    for (let k = 1; k < slabs.length; k++) {
      expect(slabs[k]!.z0).toBe(slabs[k - 1]!.z1);
      expect(slabs[k]!.inset - slabs[k - 1]!.inset).toBeGreaterThanOrEqual(EDGE_MIN_GAP);
    }
    expect(slabs.at(-1)).toEqual({ inset: 0.4375 + EDGE_JITTER, z0: 4 - 0.125 - EDGE_JITTER, z1: 4 });
  });

  it('drops a fillet’s last terrace, as close to the wall as the gap', () => {
    const slabs = topEdgeSlabs(1.5, 4, 1, 'fillet', EDGE_STEP.preview);
    // four levels, the wall's one dropped: the wall and three terraces
    expect(slabs.map(({ inset }) => Math.round(inset * 1000) / 1000)).toEqual([0, 0.171, 0.447, 0.807]);
    expect(slabs[0]!.z1).toBeCloseTo(4 - (1 - Math.cos((3 * Math.PI) / 8)) - EDGE_JITTER, 9);
  });

  it('at the largest size, the edge’s foot is under the base’s top, still above the slab’s foot', () => {
    const slabs = topEdgeSlabs(1.5, 4, 1, 'chamfer', EDGE_STEP.export);
    expect(slabs[0]!.z1).toBeCloseTo(3 - EDGE_JITTER, 9);
    expect(slabs[0]!.z1).toBeGreaterThan(1.5);
  });
});
