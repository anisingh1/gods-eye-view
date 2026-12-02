/**
 * Shared fleet rendering for transit and rail: bundled models and their
 * loader, true-size model handover, lighting, transforms, ground-vehicle
 * animation and transit view sheets. Every name is the layers' own.
 *
 * Portable: no engine, DOM or layer state.
 */

export {
  FLEET_MODEL_BASE,
  fleetModelSet,
  fleetModelSetLoading,
  fleetModelSpec,
  fleetPartTable,
  loadFleetModelSet,
  resolveTransit,
  transitModelSpec,
} from '../data/fleetModels.js';
export {
  FLEET_MODEL_POLICY,
  MODEL_ADD_M,
  MODEL_ALT_CEIL_M,
  MODEL_KEEP_M,
  MODEL_MAX,
  MODEL_MAX_ALL,
} from './policy.js';
export { FLEET_ENVIRONMENT_MAP_OPTIONS } from './modelLighting.js';
export { groundVehiclePartState } from '../data/modelPartDrivers.js';
export { selectModelEligible } from '../data/modelEligibility.js';
export {
  FLEET_HEADING_OFFSET_DEG,
  fleetAxisScale,
  fleetColor,
} from '../data/fleetModelDraw.js';
export {
  CAR_VIEW_MODELS,
  TRANSIT_VIEWS,
  registerTransitViews,
  transitViewQuadDiameterM,
  transitViewRef,
} from '../data/transitViews.js';
