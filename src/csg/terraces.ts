// Terraces of a rounded or chamfered edge (`core/edges`) stacked into one
// solid: Plate Builder's plate and raised texts, ClayForm's letters on a
// wall.
//
// The stack is built as one mesh, not as a union of prisms: the union is
// slow (every slab's cap is a fan of long triangles that crosses every wall
// of its neighbours). Two neighbours' outlines are then the inner and outer
// rings of the step between them, so they must not touch: `core/edges`
// keeps their insets EDGE_MIN_GAP apart.

import type { CrossSection, Manifold } from 'manifold-3d';
import { CHORD_TOLERANCE, segmentsFor, topEdgeSlabs, type EdgeProfile } from '../core/edges';
import { toManifold, type CsgApi, type CsgScope } from './manifold';

export type Rings = [number, number][][];

export interface Terrace {
  inset: number;
  z0: number;
  z1: number;
  /** the shrunk outline, outer rings counter-clockwise */
  rings: Rings;
}

const reversed = <T>(rings: readonly T[][]): T[][] => rings.map((ring) => ring.toReversed());

/**
 * A stack of terraces, bottom to top, each starting where the last ends, as
 * one mesh built directly: each slab's walls, the step between two
 * neighbours (the ring between their outlines, up where the upper one is
 * narrower, down where it is wider), the two caps. A union of the slabs'
 * prisms would be the same solid, many times slower.
 */
export function terraceSolid(csg: CsgApi, scope: CsgScope, terraces: readonly Terrace[]): Manifold {
  const positions: number[] = [];
  const triangles: number[] = [];
  const ringsAt = (rings: Rings, z: number): number[][] =>
    rings.map((ring) =>
      ring.map(([x, y]) => {
        positions.push(x, y, z);
        return positions.length / 3 - 1;
      }),
    );
  // a flat region given by its rings, on the vertices each ring has here; facing up or down
  const face = (rings: Rings, ids: number[][], up: boolean) => {
    const flat = ids.flat();
    for (const [a, b, c] of csg.triangulate(rings)) triangles.push(flat[a]!, up ? flat[b]! : flat[c]!, up ? flat[c]! : flat[b]!);
  };
  let below: { inset: number; rings: Rings; ids: number[][] } | null = null;
  for (const terrace of terraces) {
    const bottom = ringsAt(terrace.rings, terrace.z0);
    const top = ringsAt(terrace.rings, terrace.z1);
    bottom.forEach((ring, r) => {
      const over = top[r]!;
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        triangles.push(ring[i]!, ring[j]!, over[j]!, ring[i]!, over[j]!, over[i]!);
      }
    });
    if (!below) face(terrace.rings, bottom, false);
    else if (terrace.inset > below.inset) face([...below.rings, ...reversed(terrace.rings)], [...below.ids, ...reversed(bottom)], true);
    else face([...terrace.rings, ...reversed(below.rings)], [...bottom, ...reversed(below.ids)], false);
    below = { inset: terrace.inset, rings: terrace.rings, ids: top };
  }
  if (below) face(below.rings, below.ids, true);
  return scope.keep(toManifold(csg, { positions: Float32Array.from(positions), indices: Uint32Array.from(triangles) }));
}

/** A section shrunk by an inset as rings; an arc's vertices simplified, as a float32 cannot tell them apart. */
export function shrunkRings(scope: CsgScope, section: CrossSection, inset: number): Rings {
  if (inset === 0) return section.toPolygons();
  const offset = scope.keep(section.offset(-inset, 'Round', 2, segmentsFor(inset)));
  return scope.keep(offset.simplify(CHORD_TOLERANCE / 10)).toPolygons();
}

export interface TopEdge {
  /** the prism's foot and top, mm */
  z0: number;
  top: number;
  /** the fillet's radius or the chamfer's leg, mm; 0 — sharp */
  size: number;
  profile: EdgeProfile;
  /** `EDGE_STEP.preview` or `.export` */
  step: number;
}

/**
 * A section's prism from z0 to its top, the top edge rounded or chamfered:
 * `topEdgeSlabs` as one terraced mesh, each slab the section shrunk by its
 * inset; the plain prism when the edge is sharp. A stroke thinner than
 * twice the inset has no slab there: its stack ends lower, in a ridge.
 */
export function topEdgePrism(csg: CsgApi, scope: CsgScope, section: CrossSection, edge: TopEdge): Manifold {
  const { z0, top, size, profile, step } = edge;
  if (size <= 0) return scope.keep(scope.keep(section.extrude(top - z0)).translate([0, 0, z0]));
  const terraces = topEdgeSlabs(z0, top, size, profile, step).flatMap((slab) => {
    const rings = shrunkRings(scope, section, slab.inset);
    return rings.length > 0 ? [{ ...slab, rings }] : [];
  });
  return terraceSolid(csg, scope, terraces);
}
