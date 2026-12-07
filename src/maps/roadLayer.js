/** The shared map-label tile owner supplies roads without a second acquisition. */
export function createRoadLayer() {
  let owner = null;
  let enabled = false;
  return {
    id: 'road',
    name: 'Road',
    icon: '🛣',
    source: 'OpenStreetMap · OpenFreeMap',
    updateInterval: 0,
    attachMapLabels(labels) {
      owner = labels;
      owner.setRoadsEnabled(enabled);
    },
    async init() {},
    async update() {},
    async enable() {
      if (!owner?.setRoadsEnabled)
        throw new Error('Road overlay is unavailable in this application');
      owner.setRoadsEnabled(true);
      enabled = true;
    },
    async disable() {
      enabled = false;
      owner?.setRoadsEnabled(false);
    },
    async destroy() {
      enabled = false;
      owner?.setRoadsEnabled(false);
      owner = null;
    },
    getStats() {
      return enabled && owner
        ? owner.getRoadStats()
        : { count: 0, lastUpdate: null };
    },
  };
}
