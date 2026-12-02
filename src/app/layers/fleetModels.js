import { FLEET_MODEL_POLICY } from '../../fleet/policy.js';
import { appAssetUrl } from './overlayHost.js';

const DISPLAY = Object.freeze({ models3d: true, models3dMode: 'proximity' });

/**
 * Shared true-size model services for Transit and Rail.
 * @param {{resolveAsset?: (url: string) => string}} [options]
 * @returns {object}
 */
export function fleetModelServices({ resolveAsset = appAssetUrl } = {}) {
  return Object.freeze({
    display: () => DISPLAY,
    policy: FLEET_MODEL_POLICY,
    resolveAsset,
  });
}
