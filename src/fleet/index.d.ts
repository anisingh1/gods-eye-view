/** Shared transit and rail fleet models, policies, parts and view sheets. */
import type {
  Color,
  ModelPartState,
  ViewRef,
  ViewSheet,
} from '../render/contract/index';
import type { PartTable } from '../render/modelParts';

/** A colour as `[r, g, b, a]`, 0..1. */
export type FleetRgba = readonly [number, number, number, number];

/** The loaded fleet model set (`loadFleetModelSet`). */
export interface FleetModelSet {
  /** `catalog.json`: each model's file, bounds, length, beam, clearance and icon class. */
  readonly catalog: Record<string, FleetCatalogModel>;
  /** `types.json`: which model draws which type, and the fallbacks. */
  readonly types: FleetTypes;
  /** Each model's GLB bytes by name; a model whose GLB did not load is absent. */
  readonly bytes: ReadonlyMap<string, Uint8Array>;
  readonly loadMs: number;
  readonly totalBytes: number;
}

/** One model of `catalog.json`. */
export interface FleetCatalogModel {
  readonly file: string;
  readonly category: string;
  readonly icon?: string;
  readonly length: number;
  readonly beam?: number;
  readonly clearance: number;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly [key: string]: unknown;
}

/** `types.json`, as the resolvers read it. */
export interface FleetTypes {
  readonly [key: string]: unknown;
}

/** A model and the length (metres) it is drawn at; null draws it as built. */
export interface FleetModelChoice {
  model: string;
  length: number | null;
}

/** The drawing of a fleet model at a size (`fleetModelSpec`). */
export interface FleetModelSpec {
  readonly model: string;
  readonly url: string;
  readonly category: string;
  readonly icon?: string;
  /** Metres along the body, as drawn. */
  readonly length: number;
  /** The uniform scale along the model's length. */
  readonly scale: number;
  /** The length, beam and height scales. */
  readonly scaleXYZ: readonly [number, number, number];
  /** How far the model reaches below its origin at this scale. */
  readonly clearanceM: number;
  /** How far the model's origin stands above the route it follows. */
  readonly elevationM: number;
  /** Whether its meshes carry the `_TINT` attribute a route colour paints. */
  readonly tinted: boolean;
  readonly nativeRadiusM: number;
  readonly visualCenterNative: readonly [number, number, number];
  readonly trailAnchorNative: readonly [number, number, number];
  /** Its identity: model and scales. */
  readonly key: string;
  /** An aid to navigation's: it has no heading to turn to. */
  readonly fixed?: boolean;
}

/** What picks a transit or rail vehicle's model. */
export interface FleetTransitVehicle {
  railCategory?: string;
  railMode?: string;
  routeType?: number | string;
  mode?: string;
}

/** The icon-to-model rules every fleet layer follows. */
export interface FleetModelPolicy {
  /** No model above this camera height. */
  readonly altitudeCeilingM: number;
  /** Models drawn in the nearby mode, and in the all mode. */
  readonly cap: number;
  readonly capAll: number;
  /** A contact this near gets a model; one that has one keeps it this near. */
  readonly addM: number;
  readonly keepM: number;
  /** How often eligibility is worked out again. */
  readonly intervalMs: number;
}

/** Where the model set is served, relative to the application base. */
export const FLEET_MODEL_BASE: string;
export function resolveTransit(
  types: FleetTypes,
  vehicle?: FleetTransitVehicle,
): FleetModelChoice;
export function fleetModelSpec(
  set: Pick<FleetModelSet, 'catalog' | 'types'>,
  name: string,
  length: number | null,
  options?: { beam?: number },
): FleetModelSpec;
export function transitModelSpec(
  set: Pick<FleetModelSet, 'catalog' | 'types'>,
  vehicle: FleetTransitVehicle,
): FleetModelSpec;
/** Model `name`'s part table, read once from its GLB; null for none. */
export function fleetPartTable(
  set: Pick<FleetModelSet, 'bytes'> | null | undefined,
  name: string | null | undefined,
): PartTable | null;
/** The set once loaded, else null. */
export function fleetModelSet(): FleetModelSet | null;
/** The load started, or null when none has. */
export function fleetModelSetLoading(): Promise<FleetModelSet> | null;
/** Fetches the set's JSON and every GLB once, up front. */
export function loadFleetModelSet(options?: {
  resolveAsset?: (url: string) => string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): Promise<FleetModelSet>;
export const FLEET_ENVIRONMENT_MAP_OPTIONS: { readonly enabled: boolean };
export const FLEET_MODEL_POLICY: FleetModelPolicy;
/** The handover: a contact within this many metres of the eye is drawn as its model. */
export const MODEL_ADD_M: number;
export const MODEL_KEEP_M: number;
export const MODEL_ALT_CEIL_M: number;
export const MODEL_MAX: number;
export const MODEL_MAX_ALL: number;
export function groundVehiclePartState(
  table: PartTable | null | undefined,
  vehicle: { speedMps?: number | null; atStop?: boolean },
): ModelPartState | undefined;

/**
 * Which contacts may hold a model: `[id, distanceSq, onScreen]` inside the
 * keep radius, nearest first, on-screen first under the cap.
 */
export function selectModelEligible(
  candidates: ReadonlyArray<readonly [string, number, boolean]>,
  options: {
    cap: number;
    addDistSq: number;
    isModeled: (id: string) => boolean;
  },
): Set<string>;

/** Every fleet model is nose -X: opposite the draw contract's heading 0. */
export const FLEET_HEADING_OFFSET_DEG: number;
/** The per-axis stretch a spec draws with on top of its length scale, if any. */
export function fleetAxisScale(
  spec: Pick<FleetModelSpec, 'scaleXYZ'> | null | undefined,
): [number, number, number] | undefined;
/** A colour as the draw contract takes it; null for none. */
export function fleetColor(
  color:
    | Color
    | { red: number; green: number; blue: number; alpha?: number }
    | null
    | undefined,
): Color | null;

/** A draw port that can register a view sheet (`DrawPort.views`). */
export interface ViewSheetPort {
  views?(id: string, sheet: ViewSheet): void;
}
/** A view sheet as the layers register it: its id, layout and frame count. */
export interface FleetViewSheet {
  readonly id: string;
  readonly sheet: Readonly<ViewSheet>;
  readonly frames: number;
  /** Each subject's first cell. */
  readonly subjects: Readonly<Record<string, number>>;
}
/** A subject's view, with the flat glyph drawn until the sheet loads. */
export type FleetViewRef = ViewRef & { fallback: string };

/** The transit view sheet (`/sprites/transit-views.webp`). */
export const TRANSIT_VIEWS: FleetViewSheet;
/** The models whose view is one car of the set its 3D model draws whole (metro to high-speed). */
export const CAR_VIEW_MODELS: ReadonlySet<string>;
/** World quad diameter (m) a model's view is drawn at to be its true size (one car for a set), or 0. */
export function transitViewQuadDiameterM(
  model: string | null | undefined,
  lengthM?: number,
): number;
/** The view of a transit fleet model, or null for a model the sheet has no view of. */
export function transitViewRef(
  model: string | null | undefined,
  fallback: string,
): FleetViewRef | null;
/** Registers the transit sheet on a draw port once; whether icons there can draw views. */
export function registerTransitViews(
  drawPort: ViewSheetPort | null,
  capabilities?: ReadonlySet<string> | null,
  resolveAsset?: (url: string) => string,
): boolean;
