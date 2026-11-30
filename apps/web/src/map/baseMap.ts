import type { StyleSpecification } from 'maplibre-gl';

export const MAP_ATTRIBUTION = 'Esri, HERE, Garmin, FAO, NOAA, USGS';
export const IMAGERY_ATTRIBUTION = 'Esri, Vantor, Earthstar Geographics, GIS User Community';

export const baseStyle: StyleSpecification = {
  version: 8,
  sources: {
    basemap: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16,
      attribution: MAP_ATTRIBUTION,
    },
    'basemap-ref': {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16,
    },
    imagery: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16,
      attribution: IMAGERY_ATTRIBUTION,
    },
  },
  layers: [
    { id: 'basemap', type: 'raster', source: 'basemap' },
    { id: 'basemap-ref', type: 'raster', source: 'basemap-ref' },
    { id: 'imagery', type: 'raster', source: 'imagery', layout: { visibility: 'none' } },
  ],
};
