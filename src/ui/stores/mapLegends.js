import { defineStore } from 'pinia';
import { presented } from './presented.js';

export const useMapLegendsStore = defineStore('gev-map-legends', () => {
  const [legends, publish] = presented();
  return { legends, publish };
});
