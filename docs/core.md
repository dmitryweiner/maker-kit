# core — logic without the DOM

Every module here is pure or takes the browser's API as a parameter; none
imports `ui`, `3d`, `worker`, `three` or `node:*` (the lint rule says so).

## core/message — the i18n contract

```ts
type Params = Readonly<Record<string, string | number>>;
type Translate<K extends string> = (key: K, params?: Params) => string;
type Label<K extends string> = K | { text: string };   // a key, or ready text (a port id, a font name)
interface Message<C extends string = string> { code: C; params?: Params }

isMessage(value: unknown): value is Message;            // what came through postMessage
labelText(label, t): string;
messageText(message, t): string;
```

The core and the worker send a `Message`; the app turns it into text when
it is shown, so a language switch mid-job shows the new language.

## core/format — templates

`format(template, params, locale)`: `{name}` is a parameter; `{n|…}` picks
a word by the number, the forms in CLDR's order of the language's plural
categories — en `one|other`, ru and uk `one|few|many`, he `one|two|other`.
A category with no form of its own (a fraction in Russian) takes the last.
`placeholders(template)` lists the parameter names, for the test that every
language has the same.

## core/history — undo and redo

```ts
const history = new History(initial, 100);
history.live(frame);   // a frame of a gesture: shown, not a step
history.commit(next);  // the end of an edit: one step from before the gesture
history.undo();        // during a gesture: back to before it
history.reset(state);  // the app's start, a storage reset
```

States are plain data, compared by their JSON text: a commit that changes
nothing is no step. Opening a preset, 📄 New or a project file is a
`commit` — undo brings the previous project back; `reset` is not for them.
A state that holds a heavy mesh keeps it by reference (an id), never inline.

## core/storage — what survives a reload

```ts
const settings: StoredRecord<Settings> = {
  key: __APP_ID__,
  version: 2,
  write: (value) => ({ settings: value }),        // stored as { version: 2, settings }
  read(data, version) { /* sanitise; migrate version 1; null: start fresh */ },
};
const storage = browserStorage();                  // null when the browser blocks it
loadRecord(storage, settings);                     // V | null
saveRecord(storage, settings, value);              // 'ok' | 'blocked' | 'full'
removeRecord(storage, settings);
```

- `read` gets the parsed JSON as it is and its version; a value stored with
  no version at all (an older app's format) comes as version 0. A newer
  version than the record's, unreadable JSON or a `read` that throws: null.
- `write` gives the fields stored beside `version`, so an app moving to the
  kit keeps the shape it already stores, and nothing needs migrating.
- `full` is the quota (Firefox's `NS_ERROR_DOM_QUOTA_REACHED` too); every
  other failure, and no storage, is `blocked`. The app shows both (ui/banner).
- Several records per app (a heavy model apart from the settings, so a
  slider never re-encodes it); every key starts with the app id.

## core/projectFile — the project as a file

```ts
encodeProjectFile({ app, version, name, state, savedAt? }): string;   // indented JSON
decodeProjectFile(text, { app, version, sanitize, legacy? })
  // { ok: true, name, state } | { ok: false, reason: 'broken' | 'foreign' | 'newer' }
fileSlug(name, fallback = 'project');          // 'Door sign' → 'door-sign'; letters of any script kept
projectFileName(name, ext, fallback?);         // 'door-sign.plate.json'
```

A file of another app, or random JSON, is `foreign` — never defaults over
the work; `legacy` reads an older app's bare state. Reasons are shown with
`kit.file.<reason>`. Saving and picking a file: `ui/files`.

## core/presets — built-in and the user's

```ts
interface BuiltInPreset<S> { id; build(): S; listed?: boolean }   // name, note: `preset.<id>.name`, `.note`
interface UserPreset<S> { id: `u<n>`; name; state }
type PresetRef = `b:${string}` | `u:${string}` | '';

overlay(base, over);                            // partial JSON laid over the defaults
readUserPresets(stored, sanitize);              // what storage held, cleaned, ids unique
addUserPreset(list, name, state);               // { list, id }
renameUserPreset(list, id, name); removeUserPreset(list, id);
nextPresetName(list, prefixesOfEveryLanguage, prefix);   // 'Case 6'
presetRef('b', id); isPresetRef(value);
presetStatus(ref, state, find, signature);      // 'none' | 'same' | 'changed'
```

- Names are cut to 60 characters; a name of spaces renames nothing.
- `signature` leaves out what does not make a project different (the view,
  the export resolution).
- 📄 New opens the app's blank preset, `{ id: 'blank', listed: false }`, as
  one undo step; its name (`preset.blank.name`) becomes the project's.

## core/progress

`JobProgress<C> = { step, total, label?: Message<C> }`: what a running job
says about itself. The worker sends it (`worker/serve`), the bar shows it
(`ui/progress`).

## i18n — the kit's strings

`maker-kit/i18n/index`: `kitEn`, `kitRu`, `kitUk`, `kitHe`, `KitKey`,
`kitMessages`, `KIT_LOCALES`. An app spreads them into its dictionaries:

```ts
export const en = { ...kitEn, 'app.title': 'Plate Builder', … };
```

Key groups: `kit.control.*` (−/+), `kit.file.*` (project file refusals),
`kit.storage.*` (the banner; `kit.storage.advice.*` the advice of an app
with a project file), `kit.topbar.*`, `kit.sheet.*`, `kit.modal.close`,
`kit.preset.*` (the presets dialog), `kit.list.*` (a list card's buttons),
`kit.progress.building`, `kit.mesh.*` (the export gate). Components take
the app's translate function, whose keys include the kit's (`docs/ui.md`).

## core/raster — masks and fields a worker gets

A text drawn by the main thread (`ui/textRaster`) reaches a worker as a
`TextRaster`: a coverage `Mask` (0–255, row 0 at the top) with its scale and
origin. No DOM: workers import it.

```ts
isTextRaster(message.text);          // the worker boundary: the shape must add up (sides ≤ MAX_RASTER_PX)
traceContours(mask, 0.25);           // marching squares at 50 %, simplified within ¼ px: Ring[], px, y up
simplifyRing(ring, tolerance);       // Ramer–Douglas–Peucker on a closed ring
ringArea(ring);                      // signed: > 0 counter-clockwise
sampleField(field, pw, ph, w, h, x, y);   // bilinear between pixel centres, the picture w × h mm around 0, y up
```

- Outer rings come out counter-clockwise and holes clockwise, so a
  `CrossSection` takes them with the nonzero rule (`'Positive'`).
- Contour coordinates are pixels with y up: pixel (i, j) has its centre at
  (i + 0.5, height − j − 0.5); an app scales by `pxPerMm` around its origin.
- `sampleField` holds the edge pixel out to the picture's border and is 0
  outside it; it takes floats or bytes.

## core/edges — a rounded or chamfered edge as data

The profile of an edge and the terraces that stand for it, in mm; no CSG
(`csg/terraces` stacks them into a solid, `docs/csg.md`). Plate Builder
rounds its plate's edges and its raised texts' letters with it, ClayForm its
letters on a wall and in its mark's relief.

A letter has two edges, both of one size and profile: its top, rounded in,
and its foot on the face it stands on, rounded out in a cove. An engraved
letter is the same letter mirrored: its foot is the groove's mouth, its top
the groove's floor. Pressed into clay, or clay pressed into it, a letter
with a sharp foot leaves a sharp edge in the clay that catches and tears.

```ts
edgeInset(size, 'fillet', t);              // the section's inset at a depth t under the face: size at 0, 0 at t ≥ size
edgeLevels(size, profile, EDGE_STEP.export);    // the terraces { t, inset }, each piece of the profile ≤ step
keptEdgeLevels(size, profile, step);       // those closer than EDGE_MIN_GAP merged, the wall's own dropped
letterEdgeSize(size, height);              // a letter's edge: at most half its height above the face (or depth)
letterSlabs(z0, foot, top, size, profile, step); // a letter's slabs { inset, z0, z1 }: its foot's (inset < 0), the wall, its top's
segmentsFor(radius);                       // a circle's segments within CHORD_TOLERANCE (0.01 mm), a multiple of 4
```

- `EDGE_PROFILES` is `['fillet', 'chamfer']`: a quarter circle or a 45°
  line. `EDGE_STEP` is `{ preview: 0.5, export: 0.1 }`: a fillet of 1 mm
  is 4 terraces in a preview and 16 in an export; never fewer than 4 or
  more than 48.
- Both profiles are symmetric about their diagonal, so `edgeInset` is its
  own inverse: it also gives how far the face drops at a distance t in from
  the outline — what a relief sampled on a grid needs (ClayForm's mark).
- Every terrace's heights are moved by `EDGE_JITTER` (2.3 µm) off the
  profile's round fractions, which would otherwise fall on an app's own
  planes; neighbouring insets differ by at least `EDGE_MIN_GAP` (25 µm), so
  their rings never cross.
- `letterSlabs`: the foot is the top edge turned over, terrace for terrace
  (the same levels, their insets negated, heights counted up from `foot`);
  the widest foot terrace goes down to `z0`, inside what the letter stands
  on. Each edge takes at most half the height above the face
  (`letterEdgeSize`); at that size the two edges meet, and their last
  terraces are one slab on the outline itself.
- A plate's own slabs (both edges, a rim, edges that meet) are Plate
  Builder's, built on `keptEdgeLevels`.
