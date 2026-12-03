// Terraced solids on the real WASM in node (Plate Builder's tests of its
// raised texts' edges, on a plain block).

import { beforeAll, describe, expect, it } from 'vitest';
import type { CrossSection } from 'manifold-3d';
import { EDGE_JITTER, EDGE_STEP } from '../core/edges';
import { CsgScope, fromManifold, initCSG, type CsgApi } from './manifold';
import { shrunkRings, terraceSolid, topEdgePrism } from './terraces';

let csg: CsgApi;
beforeAll(async () => {
  csg = await initCSG();
});

function inScope<T>(run: (scope: CsgScope) => T): T {
  const scope = new CsgScope();
  try {
    return run(scope);
  } finally {
    scope.dispose();
  }
}

/** A w × h block's section around 0. */
const block = (scope: CsgScope, w: number, h: number): CrossSection => scope.keep(csg.CrossSection.square([w, h], true));

/** The area of the mesh's flat faces at the height z. */
function faceArea(mesh: { positions: Float32Array; indices: Uint32Array }, z: number): number {
  const { positions: p, indices } = mesh;
  let area = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
    if (Math.abs(p[a + 2]! - z) > 1e-4 || Math.abs(p[b + 2]! - z) > 1e-4 || Math.abs(p[c + 2]! - z) > 1e-4) continue;
    area += Math.abs((p[b]! - p[a]!) * (p[c + 1]! - p[a + 1]!) - (p[c]! - p[a]!) * (p[b + 1]! - p[a + 1]!)) / 2;
  }
  return area;
}

describe('shrunkRings', () => {
  it('gives the section itself at no inset, and shrinks it by the inset', () => {
    inScope((scope) => {
      const section = block(scope, 20, 8);
      expect(shrunkRings(scope, section, 0)).toEqual(section.toPolygons());
      const rings = shrunkRings(scope, section, 1);
      expect(rings).toHaveLength(1);
      const xs = rings[0]!.map(([x]) => x);
      expect(Math.max(...xs)).toBeCloseTo(9, 6);
    });
  });

  it('is empty where the inset swallows the section', () => {
    inScope((scope) => expect(shrunkRings(scope, block(scope, 20, 0.6), 0.5)).toEqual([]));
  });
});

describe('terraceSolid', () => {
  it('stacks a wider slab on a narrower one and back, one closed solid of their volumes', () => {
    const solid = inScope((scope) => {
      const section = block(scope, 10, 10);
      const slab = (inset: number, z0: number, z1: number) => ({ inset, z0, z1, rings: shrunkRings(scope, section, inset) });
      const stack = terraceSolid(csg, scope, [slab(1, 0, 1), slab(0, 1, 2), slab(2, 2, 3)]);
      return { volume: stack.volume(), status: stack.status() };
    });
    expect(solid.status).toBe('NoError');
    expect(solid.volume).toBeCloseTo(64 + 100 + 36, 6);
  });
});

describe('topEdgePrism', () => {
  it('is the plain prism when the edge is sharp', () => {
    const volume = inScope((scope) =>
      topEdgePrism(csg, scope, block(scope, 20, 8), { z0: -1, top: 1, size: 0, profile: 'fillet', step: EDGE_STEP.preview }).volume(),
    );
    expect(volume).toBeCloseTo(20 * 8 * 2, 6);
  });

  it('a chamfered top edge: closed, as high, its top shrunk by the top terrace, the chamfer’s volume gone', () => {
    // a preview's 0.5 mm chamfer: four terraces, the top one 0.4375 in
    const { mesh, volume, top } = inScope((scope) => {
      const solid = topEdgePrism(csg, scope, block(scope, 20, 8), {
        z0: 0,
        top: 1,
        size: 0.5,
        profile: 'chamfer',
        step: EDGE_STEP.preview,
      });
      return { mesh: fromManifold(solid), volume: solid.volume(), top: solid.boundingBox().max[2] };
    });
    expect(top).toBeCloseTo(1, 4);
    const inset = 0.4375 + EDGE_JITTER;
    expect(faceArea(mesh, 1)).toBeCloseTo((20 - 2 * inset) * (8 - 2 * inset), 2);
    // a 45° chamfer takes r² / 2 along the 56 mm around the block
    expect(volume).toBeCloseTo(20 * 8 - 56 * 0.125, 0);
  });

  it('a rounded top edge as high as the prism takes the quarter round’s volume', () => {
    const { volume, top } = inScope((scope) => {
      const solid = topEdgePrism(csg, scope, block(scope, 20, 8), { z0: 0, top: 1, size: 1, profile: 'fillet', step: EDGE_STEP.export });
      return { volume: solid.volume(), top: solid.boundingBox().max[2] };
    });
    expect(top).toBeCloseTo(1, 4);
    const rounded = 20 * 8 - volume;
    expect(Math.abs(rounded / (56 * (1 - Math.PI / 4)) - 1)).toBeLessThan(0.1);
  });

  it('a stroke thinner than twice the edge ends lower, in a ridge, never cut through', () => {
    const { top, status } = inScope((scope) => {
      const solid = topEdgePrism(csg, scope, block(scope, 20, 0.6), {
        z0: 0,
        top: 1,
        size: 0.5,
        profile: 'chamfer',
        step: EDGE_STEP.preview,
      });
      return { top: solid.boundingBox().max[2], status: solid.status() };
    });
    expect(status).toBe('NoError');
    expect(top).toBeLessThan(1);
    expect(top).toBeGreaterThan(0.5);
  });
});
