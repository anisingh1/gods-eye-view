/** Keep the same player beside the color legends in every theme. */
export function syncRadioPanelPlacement(doc) {
  if (!doc?.getElementById) return;
  const panel = doc.getElementById('radio-panel');
  const parent = doc.getElementById('corner-readouts');
  if (!panel || !parent) return;
  if (panel.parentElement !== parent) parent.append(panel);
}
