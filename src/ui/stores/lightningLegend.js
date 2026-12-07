import { defineStore } from 'pinia';
import { presented } from './presented.js';

export const useLightningLegendStore = defineStore('gev-lightning-legend', () => {
  const [legend, publish] = presented();
  return { legend, publish };
});
