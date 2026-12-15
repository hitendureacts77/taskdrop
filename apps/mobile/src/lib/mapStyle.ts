import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';

/**
 * The map's look on every engine: OpenFreeMap's free vector styles (plan D21).
 * Positron is light and quiet, Dark is its night version. The web map
 * (GlMap.web.tsx) and the phone map (JobsMap.native.tsx, plan 1.20 / D33)
 * use the same two, so both maps look the same. No key, no account.
 */
export function glStyleUrl(isDark: boolean): string {
  return isDark ? 'https://tiles.openfreemap.org/styles/dark' : 'https://tiles.openfreemap.org/styles/positron';
}

/** Some OpenFreeMap roads have no ref_length, and some places have no rank. MapLibre
 * skips these labels after warning on a numeric comparison. Short-circuit before
 * that comparison, without coercing missing values to zero or changing other filters. */
export function guardLabelNumbers(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer) => {
      // OpenFreeMap Dark asks for a wood texture absent from its sprite sheet.
      // Use the layer's own colour and zoom-dependent opacity instead.
      if (layer.id === 'landcover_wood' && layer.type === 'fill' && layer.paint?.['fill-pattern'] === 'wood-pattern' && layer.paint['fill-color']) {
        const paint = { ...layer.paint };
        delete paint['fill-pattern'];
        return { ...layer, paint };
      }
      if (layer.type !== 'symbol' || !Array.isArray(layer.filter) || layer.filter[0] !== 'all') return layer;
      for (const condition of layer.filter) {
        if (!Array.isArray(condition) || !['<=', '>=', '>', '<'].includes(condition[0]) || typeof condition[2] !== 'number') continue;
        const field = condition[1];
        if (!Array.isArray(field) || field.length !== 2 || field[0] !== 'get') continue;
        const name = field[1];
        if (name !== 'ref_length' && name !== 'rank') continue;
        // A comparison with ['get', ...] identifies the expression form, not a legacy filter.
        const original = layer.filter as ExpressionSpecification;
        return { ...layer, filter: ['all', ['==', ['typeof', ['get', name]], 'number'], original] };
      }
      return layer;
    }),
  };
}
