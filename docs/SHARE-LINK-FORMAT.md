# Share-link format

A share link restores a place camera, retained layers and options, panels,
map source, world time and enabled Data Library entries. Historical detection
fields and Visual panel slot 9 / `p` remain reserved in the wire format but
are not applied by the app; the Visual panel and detection controls are removed.
It carries no configurable visual effects or entity-follow state.

- **Long form:** `#v=2&lat=30.2672&lon=-97.7431&alt=800&heading=0&pitch=-35&roll=0`.
  `src/sharelink.js` reads it and updates the address bar as the view changes.
- **Compact form:** `<app>/share/<code>`. The pure, server-independent
  `src/share/viewCodec.js` encodes and decodes it; hosts can import
  `@gods-eye-view/core/share/view-codec`. The share button produces this form.
  `src/share/shareLinkPath.js` handles addresses, including base paths, and
  `src/share/legacyShareState.js` converts between the two state shapes.

## Opening a link

The app reads a compact code from the path or the host's `initialShareCode`
option to `createApplicationControls`. Accepted codes use the ordinary restore
pipeline. The next address update replaces the compact path with the app
address and long hash without adding a history entry. Rejected codes restore
nothing and show that the link cannot be opened.

Only place views are supported. An old entity-follow/thing sub-message in
field 13, or a non-place view-kind code, is explicitly rejected with
`unsupported-view-kind`; it is not converted into a misleading camera bookmark.
Historical links are therefore not universally supported. Retired visual
fields cannot restore removed presentation settings.
Satellite clouds restores retired North America, Soft, Full and partial-filter
selections as Global, Vivid and Clouds only, while retaining the original wire
codes and omitted-value meanings.
The satellite product option additionally accepts `clouds-eumetsat` (wire code
`e`) for the global EUMETSAT archive. NOAA remains the default; existing `g`/`r`
codes and frozen absent meanings are unchanged.
Lightning density restores retired Soft selections as fixed Vivid opacity;
the original opacity wire codes remain readable.
Wildlife Sightings has been removed. Its published token `9` stays reserved;
stored wildlife preferences are discarded. Links enabling the retired token
are rejected by the existing unknown-layer validation rather than enabling a
different layer.

Restore ownership is generation-scoped: newer navigation, user camera input,
or a superseding restore prevents stale camera work from taking over. Layer,
panel and map updates retain their own currentness checks.

## Long form

The retained parameters are:

| Parameter                  | Meaning                                           |
| -------------------------- | ------------------------------------------------- |
| `v=2`                      | Layer/panel state format                          |
| `lat`, `lon`, `alt`        | Degrees and ellipsoid altitude in metres          |
| `heading`, `pitch`, `roll` | Camera angles in degrees                          |
| `at`                       | Link creation time, epoch seconds                 |
| `l`                        | Permanent layer-state tokens                      |
| `lo`                       | Allowlisted per-layer options                     |
| `ui`                       | Panel tokens and disclosure state                 |
| `map`                      | Registered map-stack identifier                   |
| `dm`, `dd`, `da`           | Retired detection fields; ignored by the app      |
| `kf`, `ko`                 | Retired fade fields; ignored by the app           |
| `lib`                      | Enabled Data Library ledger tokens, dot-separated |

The parser ignores unsupported historical visual settings; they do not
reintroduce filters, HUD controls, bloom, sharpen or scope state.
`ShareLinkManager.onDisplayChange(extras = {})` updates map settings. Its legacy
detection arguments remain codec-compatible but have no application effect.
There is no `onToggleChange`, `onStyleChange`, follow-subject
provider or style-parameter provider API.
World time is carried by compact field 28; the live long-form address does
not serialize it.

### Street-level request (`sl`)

Views from `show_in_gods_eye_view` or `src/view/index.js` can add
`sl=<source>,<lat>,<lon>` to a long link. Once restored, the app opens the
nearest photo there, or arms OPEN for a provider that bills each image.
The app's own links do not retain this request: camera updates drop `sl`,
and the compact format has no field for it. Reload and Copy Link retain the
source switches, layer and map, not the one-shot photo request.

## Compact payload

The code is unpadded base64url (`A–Z a–z 0–9 - _`), at most **2048 characters**.
Decoded bytes are one version byte (**1**), TLV fields, then one CRC-8 byte.
Tags are unsigned varints: `field_number << 3 | wire_type`.

| Wire type | Value                                                    |
| --------- | -------------------------------------------------------- |
| 0         | Unsigned LEB128 varint, at most eight bytes and 2^53 − 1 |
| 1         | Eight-byte fixed64; skipped when unknown                 |
| 2         | Varint length followed by that many bytes                |
| 5         | Four-byte fixed32; skipped when unknown                  |

Signed values use zigzag (0, −1, 1, −2 → 0, 1, 2, 3). Text is printable ASCII.
The encoder writes fields in ascending order; the decoder accepts any order.
Values equal to frozen defaults are omitted, except an explicitly empty
collection where presence has meaning.

CRC-8/SMBUS covers every byte before the check byte: polynomial `0x07`,
initial value 0, no reflection or final XOR. `123456789` checks as `0xF4`.
A mismatch is rejected as `checksum` before fields are read.

## Permanent field registry

| #   | State                        | Default     | Encoding                                         |
| --- | ---------------------------- | ----------- | ------------------------------------------------ |
| 1   | `view.kind`                  | `place`     | Enum code 0 only                                 |
| 2   | `lat`                        | 0           | Zigzag degrees × 10⁴                             |
| 3   | `lon`                        | 0           | Zigzag degrees × 10⁴                             |
| 4   | `alt`                        | 800         | Zigzag whole metres                              |
| 5   | `heading`                    | 0           | Signed nearest whole-degree turn                 |
| 6   | `pitch`                      | −35         | Zigzag whole degrees                             |
| 7   | `roll`                       | 0           | Signed nearest whole-degree turn                 |
| 8   | `sharedAtMs`                 | absent      | Zigzag seconds since 2026-01-01T00:00:00Z        |
| 10  | Enabled layers               | absent      | Permanent layer-number bitset                    |
| 11  | Layer options                | absent      | Packed option triples                            |
| 12  | Panels                       | absent      | Packed panel entries                             |
| 14  | Fixed style metadata         | `normal`    | Enum code 0; not a visual control                |
| 15  | `mapStack`                   | `photoreal` | Map enum or supported name                       |
| 20  | `detectionMode`              | `DENSE`     | OFF, SPARSE, BALANCED, DENSE                     |
| 21  | `detectionDensity`           | 75          | 0, 25, 50, 75 or 100                             |
| 22  | `detectionAllocation`        | `ELASTIC`   | ELASTIC, WEIGHTED                                |
| 23  | `detectionFadePct`           | 7           | Integer 0–40                                     |
| 24  | `detectionOutsideOpacityPct` | 1           | Integer 0–100                                    |
| 28  | `worldTime`                  | live        | Zigzag seconds since the same epoch              |
| 29  | `library`                    | absent      | Concatenated two-character base-36 ledger tokens |

Former fields **9, 13, 16, 17, 18, 19, 25, 26, 27 and 30 are permanently
reserved and must never be reused**. Retired visual fields are skipped and
reported as unknown; field 13 is rejected as an unsupported view kind.
Absent field 1 means place. The only style is fixed `normal`.

Map enum codes remain, in order: **0 photoreal, 1 bing-aerial, 2 bing-labels,
3 esri-imagery, 4 osm (retired/reserved), 5 maptiler-streets,
6 tomtom-map (retired/reserved)**.
The new street basemaps append codes; no retained enum or panel number is renumbered.
Codes 1 and 2 are retired compatibility slots, not selectable map sources;
opening a legacy Bing selection uses the controller's existing unknown-map fallback.

Latitude/longitude have 10⁻⁴-degree precision (about 11 m); altitude and
camera angles round to whole units. Heading and roll wrap to [0, 360) and
encode as the nearest signed turn (350° as −10). Encoder inputs are clamped
or wrapped; out-of-range stored coordinates are rejected. Times have
whole-second precision. A future creation time is dropped; world time may
be a forecast time and opens paused. Without world time the link opens live.

### Layers and options

A layer number derives from `src/data/layerStateTokenReservations.json`:
one-character tokens use their index in `0–9a–z`; two-character tokens use
36 + first × 36 + second. The ledger never reassigns tokens. Retired layer
tokens remain reserved forever and have no implementation to activate.

Field 10 sets bit n of byte floor(n/8), least-significant bit first.
Present-but-empty means all layers off; absent leaves the recipient's
layers alone (`l=` versus no `l` in the long form).

Field 11 repeats `(layer number, option key, value)`. The option key is
`option token index × 2 + kind`: kind 0 is a zigzag varint and kind 1 is
length-prefixed ASCII. Options use their owning layer's decoder. Frozen
absent meanings are in `SHARE_VIEW_LAYER_OPTION_ABSENT`; unlisted options are
always written.

### Panels

Field 12 stores `panel number × 16 + collapsed × 4 + pinned`. Collapsed and
pinned use 0 (unspecified), 1 (false), 2 (true); 3 is reserved and ignored.
Entries differing from frozen defaults are written, with an unspecified
entry when the sender has no opinion about that panel.

| #   | Panel                             | Long token | Default             |
| --- | --------------------------------- | ---------- | ------------------- |
| 0   | `control-panel` (legacy metadata) | `c`        | Collapsed, unpinned |
| 1   | `location-bar` (legacy metadata)  | `l`        | Collapsed, unpinned |
| 2   | `data-panel`                      | `d`        | Collapsed           |
| 4   | `recent-imagery-panel`            | `i`        | Expanded            |
| 5   | `street-level-panel`              | `t`        | Collapsed           |
| 6   | `radio-panel`                     | `r`        | Collapsed           |
| 7   | `scene-panel` (retired Authoring) | `s`        | Collapsed           |
| 8   | `global-context-panel`            | `g`        | Collapsed           |
| 9   | `pp-toggles` (retired, ignored)   | `p`        | Collapsed           |

Panel numbers **3, 10 and 11** and their former tokens are permanently reserved.
Legacy trays 0/1 still parse as metadata; the app has no tray to apply them to.

### Data Library

Field 29 lists enabled entries by tokens in `src/library/ledger.json`
(`lib=ab.cd` in the long form). Explicit `library: []` emits an empty field
29; absent/null stays absent. Decode and re-encode preserve that distinction
canonically. Unknown tokens are skipped when the library applies them.

A share without library entries turns none on; the recipient's added entries
remain in their panel, off. Sender/recipient behavior does not copy catalog
entries or asset bytes. Retired Amsterdam CCTV token `2k` is reserved ledger
metadata only and has no entry implementation.

## Decoding and evolution

`decodeShareView(code)` never throws. It returns
`{ ok: true, state, unknownFields? }` or `{ ok: false, reason }`.
Malformed base64url, oversized input, unsupported versions, bad CRC,
truncation, overlong/overflowing varints, invalid lengths or wire types,
duplicate known fields/panels/options, non-ASCII text and invalid coordinates
are rejected. Unknown fields are skipped according to wire type and reported.
Unknown detection enums use defaults. Registered-map names use the supported
identifier grammar `[A-Za-z0-9_-]{1,32}`.

Field numbers, wire types, layer tokens, panel numbers and frozen absent
meanings are permanent. Never reuse retired slots. New fields require
round-trip, malformed-input and unknown-field coverage. The generic version-1
TLV/CRC format is unchanged by feature retirement; that does not imply
support for removed entity-follow or configurable visual APIs.
