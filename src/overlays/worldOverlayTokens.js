/** Shared world-overlay presentation, independent of user-selectable effects. */
export const WORLD_OVERLAY_STYLE = Object.freeze({
  background: 'rgba(4, 12, 16, 0.82)',
  selectedBackground: 'rgba(5, 18, 24, 0.94)',
  border: 'rgba(190, 232, 242, 0.18)',
  selectedBorder: 'rgba(107, 232, 255, 0.72)',
  title: 'rgba(232, 240, 244, 0.96)',
  detail: 'rgba(147, 161, 173, 0.92)',
  leader: 'rgba(147, 213, 228, 0.58)',
  accent: '#6be8ff',
  fontLabel:
    '500 10px "JetBrains Mono", "Noto Sans Arabic", "Noto Sans Hebrew", monospace',
  fontTrack:
    '600 10px "JetBrains Mono", "Noto Sans Arabic", "Noto Sans Hebrew", monospace',
  fontTitle:
    '600 12px "JetBrains Mono", "Noto Sans Arabic", "Noto Sans Hebrew", monospace',
  fontDetail:
    '500 10.5px "JetBrains Mono", "Noto Sans Arabic", "Noto Sans Hebrew", monospace',
  fontSelected:
    '600 13px "JetBrains Mono", "Noto Sans Arabic", "Noto Sans Hebrew", monospace',
  fontTrackedTitle:
    '600 13px "JetBrains Mono", "Noto Sans Arabic", "Noto Sans Hebrew", monospace',
  fontTrackedDetail:
    '500 11px "JetBrains Mono", "Noto Sans Arabic", "Noto Sans Hebrew", monospace',
  radius: 4,
  anchorDotRadius: 3.2,
  anchorDotStrokeWidth: 1,
  anchorDotStroke: 'rgba(4, 12, 16, 0.96)',
  leaderWidth: 1.35,
});

export const SELECTED_CARD_SOURCE_OPTIONS = Object.freeze({
  cohortLimit: 1,
  collisionCapacity: 1,
  moving: false,
});

export const THUMBNAIL_STYLE = Object.freeze({
  padding: 4,
  titleHeight: 13,
  titleChars: 15,
  background: WORLD_OVERLAY_STYLE.background,
  titleColor: 'rgba(210, 236, 244, 0.95)',
  titleFont: '600 10px "JetBrains Mono", monospace',
  accent: 'rgb(107, 232, 255)',
  leader: 'rgba(107, 232, 255, 0.6)',
  rule: 'rgba(107, 232, 255, 0.95)',
  ruleHeight: 2,
  radius: 4,
});

export function selectedCard({
  id,
  title,
  details,
  accent,
  position,
  interactive = false,
}) {
  return {
    id,
    selected: true,
    interactive,
    title,
    details,
    accent,
    priority: Number.MAX_SAFE_INTEGER,
    gapPx: 15,
    verticalOnly: true,
    placement: 'above',
    stateless: true,
    horizonCull: true,
    position,
  };
}

export function cardClearance(
  markerPx,
  { minGapPx = 12, verticalOnly = true } = {},
) {
  const gapPx = Math.max(minGapPx, markerPx + 8);
  return {
    gapPx,
    leaderOffsetPx: Math.max(2, gapPx - 6),
    verticalOnly,
    viewportMargin: 4,
  };
}

export const DETECTION_STYLE = Object.freeze({
  font: '10px JetBrains Mono, monospace',
  microFont: '9px JetBrains Mono, monospace',
  glowPx: 3,
});

export const CARD_PLATE_ALPHA = 0.82;
export const SKY_PLATE_SCALE = 0.22;

export const DETECTION_THEME_MAP = Object.freeze({
  _default: {
    line: 'rgba(0, 244, 255, 0.9)',
    label: 'rgba(200, 250, 255, 0.97)',
    labelBg: 'rgba(2, 18, 26, 0.66)',
    calloutPlate: 'rgba(2, 18, 26, 0.46)',
    glow: 'rgba(0, 244, 255, 0.4)',
    dim: 'rgba(150, 200, 215, 0.66)',
    cardBorder: 'rgba(255, 255, 255, 0.12)',
    blend: 'screen',
    filter: 'contrast(1.05) saturate(1.05)',
    scanline: 0.05,
    tiers: {
      vehicle: '#8fa6b4',
      veh_jam: '#e05252',
      veh_slow: '#f0b23e',
      veh_free: '#2ecc71',
      veh_nodata: '#c9c9c9',
      transit_bus: '#5EF08A',
      transit_trolleybus: '#B6F04A',
      transit_tram: '#FFC24A',
      transit_cable_tram: '#FF8F4A',
      transit_subway: '#FF4538',
      transit_monorail: '#FF6FB8',
      transit_rail: '#D9A6FF',
      transit_funicular: '#E8C98A',
      transit_aerial_lift: '#7FA8FF',
      transit_ferry: '#5FD6FF',
      transit_unknown: '#D8DDE5',
    },
  },
});
