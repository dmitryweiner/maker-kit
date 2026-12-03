// A rounded or chamfered edge as plain data: its profile and the terraces
// that stand for it (Plate Builder's plate and raised texts, ClayForm's
// letters on a wall). No CSG here: `csg/terraces` stacks them into a solid.
//
// At a distance t from the edge's face the section is the outline shrunk by
// the profile's inset at t. The profile is built from terraces: n slabs,
// each the outline shrunk by the profile's inset at the slab's middle.
// Arbitrary outlines rule out a smooth loft between the shrunk outlines
// (shrinking changes a ring's vertex count and topology), and the slabs are
// as thin as a printed layer.
//
// Two neighbours' outlines are the inner and outer rings of the step between
// them, so they must not touch: their insets differ by at least
// EDGE_MIN_GAP.

export const EDGE_PROFILES = ['fillet', 'chamfer'] as const;
/** A quarter circle or a 45° line. */
export type EdgeProfile = (typeof EDGE_PROFILES)[number];

/** How far a chord may stray from the curve, mm: well under a nozzle's line. */
export const CHORD_TOLERANCE = 0.01;

/** Segments of a full circle of this radius, a multiple of four so the box touches the curve. */
export function segmentsFor(radius: number, tolerance = CHORD_TOLERANCE): number {
  const n = radius <= tolerance ? 8 : Math.PI / Math.acos(1 - tolerance / radius);
  return Math.min(1024, Math.max(8, 4 * Math.ceil(n / 4)));
}

/** The longest piece of the profile between two terraces, mm: a preview's, an export's (a printed layer's scale). */
export const EDGE_STEP = { preview: 0.5, export: 0.1 } as const;
const LEVELS_MIN = 4;
const LEVELS_MAX = 48;
/**
 * How far every terrace's heights and walls are moved off the profile's, mm:
 * a chamfer's terraces are round fractions that would otherwise fall on an
 * app's own planes (a plate's top, a rim's width).
 */
export const EDGE_JITTER = 0.0023;

/**
 * The least difference of two neighbouring slabs' insets, mm: more than
 * twice the shrunk outlines' own error (their arcs' chords, CHORD_TOLERANCE,
 * and their simplification), so the two rings never cross.
 */
export const EDGE_MIN_GAP = 0.025;

/**
 * The profile's inset at the distance t from the edge's face: r at the face,
 * 0 at t ≥ r. Both profiles are symmetric about their diagonal, so the same
 * function gives the drop below the face at a distance t in from the outline.
 */
export function edgeInset(size: number, profile: EdgeProfile, t: number): number {
  const d = Math.min(Math.max(t, 0), size);
  if (profile === 'chamfer') return size - d;
  // the circle's centre is at (inset r, t r)
  return size - Math.sqrt(Math.max(0, size * size - (size - d) ** 2));
}

export interface EdgeLevel {
  /** the slab's end, from the edge's face, mm */
  t: number;
  /** the outline shrunk by this much within the slab, mm */
  inset: number;
}

/**
 * The terraces of one edge, from its face inwards: a fillet's uniform in
 * angle, a chamfer's uniform in height, each piece of the profile at most
 * `step` long.
 */
export function edgeLevels(size: number, profile: EdgeProfile, step: number): EdgeLevel[] {
  if (size <= 0) return [];
  const length = profile === 'fillet' ? (size * Math.PI) / 2 : size * Math.SQRT2;
  const n = Math.min(LEVELS_MAX, Math.max(LEVELS_MIN, Math.ceil(length / step - 1e-9)));
  return Array.from({ length: n }, (_, k): EdgeLevel => {
    if (profile === 'chamfer') return { t: (size * (k + 1)) / n, inset: size * (1 - (k + 0.5) / n) };
    const end = ((k + 1) / n) * (Math.PI / 2);
    const mid = ((k + 0.5) / n) * (Math.PI / 2);
    return { t: size * (1 - Math.cos(end)), inset: size * (1 - Math.sin(mid)) };
  });
}

/** An edge's levels as terraces: those closer than the gap merged, one that close to the wall dropped. */
export function keptEdgeLevels(size: number, profile: EdgeProfile, step: number): EdgeLevel[] {
  // terraces closer than the gap are one: near the wall a fillet's insets differ by microns
  const levels: EdgeLevel[] = [];
  for (const level of edgeLevels(size, profile, step)) {
    const last = levels.at(-1);
    if (last && last.inset - level.inset < EDGE_MIN_GAP) last.t = level.t;
    else levels.push({ ...level });
  }
  // a terrace closer than the gap to the outline is the wall's: the outline keeps its size
  if ((levels.at(-1)?.inset ?? Infinity) < EDGE_MIN_GAP) levels.pop();
  return levels;
}

export interface EdgeSlab {
  inset: number;
  z0: number;
  z1: number;
}

/**
 * A prism's slabs from z0 to its top with the top edge rounded or chamfered
 * (a raised text): the wall, then the edge's terraces, counted down from the
 * top; one slab when the edge is sharp.
 */
export function topEdgeSlabs(z0: number, top: number, size: number, profile: EdgeProfile, step: number): EdgeSlab[] {
  const levels = keptEdgeLevels(size, profile, step);
  const ends = levels.map(({ t }) => t + EDGE_JITTER);
  const wall: EdgeSlab = { inset: 0, z0, z1: top - (ends.at(-1) ?? 0) };
  const terraces = levels
    .map(({ inset }, k): EdgeSlab => ({ inset: inset + EDGE_JITTER, z0: top - ends[k]!, z1: k === 0 ? top : top - ends[k - 1]! }))
    .toReversed();
  return [wall, ...terraces];
}
