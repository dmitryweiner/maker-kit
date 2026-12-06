// Terraced solids on the real WASM in node (Plate Builder's tests of its
// raised texts' edges, on a plain block and two of them side by side).

import { beforeAll, describe, expect, it } from 'vitest';
import type { CrossSection } from 'manifold-3d';
import { CHORD_TOLERANCE, EDGE_JITTER, EDGE_PROFILES, EDGE_STEP, letterSlabs } from '../core/edges';
import { CsgScope, fromManifold, initCSG, type CsgApi } from './manifold';
import { letterPrism, shrunkRings, terraceSolid } from './terraces';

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

/** How far a point is out of the 20 × 8 block. */
const away = ([x, y]: [number, number]): number => Math.hypot(Math.max(Math.abs(x) - 10, 0), Math.max(Math.abs(y) - 4, 0));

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

  it('grows the section by a negative inset, its corners rounded', () => {
    inScope((scope) => {
      const rings = shrunkRings(scope, block(scope, 20, 8), -1);
      expect(rings).toHaveLength(1);
      expect(Math.max(...rings[0]!.map(([x]) => x))).toBeCloseTo(11, 6);
      // the corners are quarter circles, each chord within the tolerance (and the simplification's tenth of it)
      const ring = rings[0]!;
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length]!;
        expect(away(a)).toBeCloseTo(1, 5);
        expect(away([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])).toBeGreaterThan(1 - 1.1 * CHORD_TOLERANCE);
      });
    });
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

/** A w × h block's area grown (a negative inset, round corners) or shrunk by an inset. */
const blockArea = (w: number, h: number, inset: number): number =>
  inset >= 0 ? (w - 2 * inset) * (h - 2 * inset) : w * h - 2 * (w + h) * inset + Math.PI * inset * inset;

describe('letterPrism', () => {
  it('is the plain prism when the edges are sharp', () => {
    const volume = inScope((scope) =>
      letterPrism(csg, scope, block(scope, 20, 8), {
        z0: -1,
        foot: 0,
        top: 1,
        size: 0,
        profile: 'fillet',
        step: EDGE_STEP.preview,
      }).volume(),
    );
    expect(volume).toBeCloseTo(20 * 8 * 2, 6);
  });

  it.each(EDGE_PROFILES)('%s: one closed solid, each slab the section grown or shrunk by its inset', (profile) => {
    const edge = { z0: 0, foot: 1, top: 3, size: 0.8, profile, step: EDGE_STEP.export };
    const slabs = letterSlabs(edge.z0, edge.foot, edge.top, edge.size, profile, edge.step);
    const { status, genus, top, width, areas } = inScope((scope) => {
      const solid = letterPrism(csg, scope, block(scope, 20, 8), edge);
      const box = solid.boundingBox();
      return {
        status: solid.status(),
        genus: solid.genus(),
        top: box.max[2],
        width: box.max[0] - box.min[0],
        areas: slabs.map(({ z0, z1 }) => scope.keep(solid.slice((z0 + z1) / 2)).area()),
      };
    });
    expect(status).toBe('NoError');
    expect(genus).toBe(0);
    expect(top).toBeCloseTo(3, 4);
    // the widest is the foot's first terrace, under the face
    expect(width).toBeCloseTo(20 - 2 * slabs[0]!.inset, 4);
    slabs.forEach(({ inset }, k) => expect(areas[k]).toBeCloseTo(blockArea(20, 8, inset), 1));
  });

  it('a chamfer’s foot adds what its top takes, and the coves round the corners', () => {
    // from the face up: the cove adds r² / 2 along the 56 mm around and a cone's π r³ / 3 at the corners
    const r = 0.5;
    const volume = inScope((scope) =>
      letterPrism(csg, scope, block(scope, 20, 8), {
        z0: 0,
        foot: 0,
        top: 2,
        size: r,
        profile: 'chamfer',
        step: EDGE_STEP.export,
      }).volume(),
    );
    expect(volume).toBeCloseTo(20 * 8 * 2 + (Math.PI * r ** 3) / 3 + 4 * (r ** 3 / 3), 1);
  });

  it('joins two letters closer than twice the edge at their feet, not above', () => {
    const { status, feet, walls } = inScope((scope) => {
      const pair = scope.keep(
        block(scope, 4, 8)
          .translate([-2.5, 0])
          .add(scope.keep(block(scope, 4, 8).translate([2.5, 0]))),
      );
      const solid = letterPrism(csg, scope, pair, { z0: -1, foot: 0, top: 2, size: 1, profile: 'fillet', step: EDGE_STEP.preview });
      return {
        status: solid.status(),
        feet: scope.keep(solid.slice(0.01)).numContour(),
        walls: scope.keep(solid.slice(1)).numContour(),
      };
    });
    expect(status).toBe('NoError');
    expect(feet).toBe(1);
    expect(walls).toBe(2);
  });

  it('a stroke thinner than twice the edge ends lower, in a ridge, never cut through', () => {
    const { top, status } = inScope((scope) => {
      const solid = letterPrism(csg, scope, block(scope, 20, 0.6), {
        z0: 0,
        foot: 0,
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

  it('a chamfered top: as high, its top face shrunk by the top terrace', () => {
    // a preview's 0.5 mm chamfer: four terraces, the top one 0.4375 in
    const { mesh, top } = inScope((scope) => {
      const solid = letterPrism(csg, scope, block(scope, 20, 8), {
        z0: 0,
        foot: 0,
        top: 1,
        size: 0.5,
        profile: 'chamfer',
        step: EDGE_STEP.preview,
      });
      return { mesh: fromManifold(solid), top: solid.boundingBox().max[2] };
    });
    expect(top).toBeCloseTo(1, 4);
    const inset = 0.4375 + EDGE_JITTER;
    expect(faceArea(mesh, 1)).toBeCloseTo((20 - 2 * inset) * (8 - 2 * inset), 2);
  });
});
