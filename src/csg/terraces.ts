// Terraces of a rounded or chamfered edge (`core/edges`) stacked into one
// solid: Plate Builder's plate and raised texts, ClayForm's letters on a
// wall, their tops rounded in and their feet out.
//
// The stack is built as one mesh, not as a union of prisms: the union is
// slow (every slab's cap is a fan of long triangles that crosses every wall
// of its neighbours). Two neighbours' outlines are then the inner and outer
// rings of the step between them, so they must not touch: `core/edges`
// keeps their insets EDGE_MIN_GAP apart.

import type { CrossSection, Manifold } from 'manifold-3d';
import { CHORD_TOLERANCE, letterSlabs, segmentsFor, type EdgeProfile } from '../core/edges';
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

/**
 * A section shrunk by an inset (grown by a negative one) as rings; an arc's
 * vertices simplified, as a float32 cannot tell them apart.
 */
export function shrunkRings(scope: CsgScope, section: CrossSection, inset: number): Rings {
  if (inset === 0) return section.toPolygons();
  const offset = scope.keep(section.offset(-inset, 'Round', 2, segmentsFor(Math.abs(inset))));
  return scope.keep(offset.simplify(CHORD_TOLERANCE / 10)).toPolygons();
}

export interface LetterEdges {
  /** the prism's foot (inside what it stands on), the face it stands on, its top, mm */
  z0: number;
  foot: number;
  top: number;
  /** the fillet's radius or the chamfer's leg on both edges, mm (at most half the height above the face); 0 — sharp */
  size: number;
  profile: EdgeProfile;
  /** `EDGE_STEP.preview` or `.export` */
  step: number;
}

/**
 * A letter's prism from z0 to its top, standing on a face at `foot`: its
 * top edge rounded or chamfered in, its foot out in a cove of the same size
 * (`letterSlabs` as one terraced mesh, each slab the section shrunk or grown
 * by its inset); the plain prism when the edges are sharp. A stroke thinner
 * than twice the edge has no top terrace there: its stack ends lower, in a
 * ridge. Letters closer than twice the edge join at their feet. An engraved
 * letter is this prism mirrored: a groove with a rounded floor and mouth.
 */
export function letterPrism(csg: CsgApi, scope: CsgScope, section: CrossSection, edges: LetterEdges): Manifold {
  const { z0, foot, top, size, profile, step } = edges;
  if (size <= 0) return scope.keep(scope.keep(section.extrude(top - z0)).translate([0, 0, z0]));
  const terraces = letterSlabs(z0, foot, top, size, profile, step).flatMap((slab) => {
    const rings = shrunkRings(scope, section, slab.inset);
    return rings.length > 0 ? [{ ...slab, rings }] : [];
  });
  return terraceSolid(csg, scope, terraces);
}
