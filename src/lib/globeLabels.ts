export interface GlobeGeoLabel {
  id: string;
  text: string;
  lat: number;
  lon: number;
  kind: 'continent' | 'ocean';
}

export const GLOBE_GEO_LABELS: GlobeGeoLabel[] = [
  { id: 'na', text: 'NORTH\nAMERICA', lat: 46, lon: -102, kind: 'continent' },
  { id: 'sa', text: 'SOUTH\nAMERICA', lat: -14, lon: -59, kind: 'continent' },
  { id: 'eu', text: 'EUROPE', lat: 50, lon: 14, kind: 'continent' },
  { id: 'af', text: 'AFRICA', lat: 7, lon: 20, kind: 'continent' },
  { id: 'as', text: 'ASIA', lat: 46, lon: 92, kind: 'continent' },
  { id: 'au', text: 'AUSTRALIA', lat: -25, lon: 134, kind: 'continent' },
  { id: 'nao', text: 'North\nAtlantic\nOcean', lat: 33, lon: -42, kind: 'ocean' },
  { id: 'npo', text: 'North\nPacific\nOcean', lat: 28, lon: -158, kind: 'ocean' },
  { id: 'ao', text: 'Arctic\nOcean', lat: 78, lon: -145, kind: 'ocean' },
  { id: 'io', text: 'Indian\nOcean', lat: -18, lon: 76, kind: 'ocean' },
];

export function latLonToCartesian(lat: number, lon: number, radius: number): [number, number, number] {
  const phiRad = (90 - lat) * (Math.PI / 180);
  const thetaRad = (lon + 180) * (Math.PI / 180);
  const x = -radius * Math.sin(phiRad) * Math.cos(thetaRad);
  const y = radius * Math.cos(phiRad);
  const z = radius * Math.sin(phiRad) * Math.sin(thetaRad);
  return [x, y, z];
}
