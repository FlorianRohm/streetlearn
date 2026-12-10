/**
 * Street-name labels live in symbol layers sourced from the OpenMapTiles
 * `transportation_name` layer. Matching by predicate instead of by a list of
 * layer ids keeps this working when the tile provider reshuffles its style.
 */
export interface LayerLike {
  id: string;
  type: string;
  'source-layer'?: unknown;
}

export function isStreetLabelLayer(layer: LayerLike): boolean {
  const sourceLayer = layer['source-layer'];
  return (
    layer.type === 'symbol' &&
    typeof sourceLayer === 'string' &&
    sourceLayer.includes('transportation_name')
  );
}

export function streetLabelLayerIds(layers: readonly LayerLike[]): string[] {
  return layers.filter(isStreetLabelLayer).map((layer) => layer.id);
}

export interface StyleHidingTarget {
  getStyle(): { layers?: LayerLike[] };
  setLayoutProperty(layerId: string, name: string, value: unknown): unknown;
}

/** Returns how many symbol layers were hidden (0 means the basemap changed). */
export function hideStreetLabels(map: StyleHidingTarget): number {
  const ids = streetLabelLayerIds(map.getStyle().layers ?? []);
  for (const id of ids) map.setLayoutProperty(id, 'visibility', 'none');
  return ids.length;
}
