/** A read-only source status row in the map picker. */
export type MapLayerRow = {
  label: string;
  value: string;
  note?: string;
};

/**
 * Show the source status row `id` in the map picker; null removes it.
 */
export function publishMapLayer(id: string, row: MapLayerRow | null): void;
