/** The map stacks the maps panel offers, free of renderer code. */
export const MAP_STACKS = [
  {
    id: 'photoreal',
    label: 'Google 3D', // i18n-ignore: imagery product name
    shortLabel: '3D',
    kind: 'photoreal',
    requiresIon: false,
  },
  {
    id: 'esri-imagery',
    label: 'Esri Satellite', // i18n-ignore: imagery product name
    shortLabel: 'SAT',
    kind: 'esri-imagery',
    requiresIon: false,
  },
  {
    id: 'maptiler-streets',
    label: 'MapTiler Streets', // i18n-ignore: imagery product name
    shortLabel: 'MT',
    kind: 'maptiler',
    requiresKey: 'maptiler',
  },
];
