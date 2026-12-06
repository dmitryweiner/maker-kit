// A rounded or chamfered edge as plain data: its profile and the terraces
// that stand for it (Plate Builder's plate and raised texts, ClayForm's
// letters on a wall). No CSG here: `csg/terraces` stacks them into a solid.
//
// A letter has two edges: its top, rounded in, and its foot on the face it
// stands on, rounded out (a cove). A stamp's letter with a sharp foot is a
// groove with a sharp mouth in the clay, and the clay catches on it.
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
 * The edge a letter standing `height` above its face gets (an engraved
 * one's depth, either sign): its top and its foot share the height, each at
 * most half of it.
 */
export function letterEdgeSize(size: number, height: number): number {
  return Math.max(0, Math.min(size, Math.abs(height) / 2));
}

/**
 * A letter's slabs from z0 (inside what it stands on) up to its top,
 * standing on a face at `foot`: the foot's terraces, grown out of the
 * section (negative insets; the widest one down to z0), the wall, the top
 * edge's terraces, shrunk into it; both edges of one size and profile
 * (`letterEdgeSize`), the foot the top edge turned over. One slab when the
 * edges are sharp. An engraved letter is the same letter mirrored: its foot
 * is the groove's mouth, its top the groove's floor.
 */
export function letterSlabs(z0: number, foot: number, top: number, size: number, profile: EdgeProfile, step: number): EdgeSlab[] {
  const levels = keptEdgeLevels(letterEdgeSize(size, top - foot), profile, step);
  const ends = levels.map(({ t }) => t + EDGE_JITTER);
  // at half the height the two edges meet: their last terraces are one slab, on the outline
  const meet = levels.length > 0 && top - foot - 2 * ends.at(-1)! < EDGE_MIN_GAP;
  const terraces = meet ? levels.slice(0, -1) : levels;
  const m = terraces.length;
  const feet = terraces.map(({ inset }, k): EdgeSlab => ({
    inset: -(inset + EDGE_JITTER),
    z0: k === 0 ? z0 : foot + ends[k - 1]!,
    z1: foot + ends[k]!,
  }));
  const wall: EdgeSlab = { inset: 0, z0: m === 0 ? z0 : foot + ends[m - 1]!, z1: m === 0 ? top : top - ends[m - 1]! };
  const tops = terraces
    .map(({ inset }, k): EdgeSlab => ({ inset: inset + EDGE_JITTER, z0: top - ends[k]!, z1: k === 0 ? top : top - ends[k - 1]! }))
    .toReversed();
  return [...feet, wall, ...tops];
}
