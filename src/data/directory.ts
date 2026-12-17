import type { Politician, ProvinceMapData } from '../types';
import { INITIAL_PHILIPPINE_POLITICIANS, INITIAL_COUNTS_BY_ROLE } from './generatedPoliticians';

export const FEATURED_POLITICIAN = INITIAL_PHILIPPINE_POLITICIANS.find(
  (official) => official.id === 'gov-cebu-pamela-baricuatro'
) ?? INITIAL_PHILIPPINE_POLITICIANS[0];

export const OTHER_POLITICIANS: Politician[] = INITIAL_PHILIPPINE_POLITICIANS.filter(
  (official) => official.id !== FEATURED_POLITICIAN.id
);

export { INITIAL_COUNTS_BY_ROLE };

export const PHILIPPINES_PROVINCES: ProvinceMapData[] = [
  {
    id: 'cebu',
    name: 'Cebu',
    islandGroup: 'Visayas',
    region: 'Central Visayas (Region VII)',
    coords: { x: 57, y: 55 }
  },
  {
    id: 'metro-manila',
    name: 'Metro Manila (NCR)',
    islandGroup: 'Luzon',
    region: 'National Capital Region',
    coords: { x: 38, y: 32 }
  },
  {
    id: 'davao-del-sur',
    name: 'Davao del Sur',
    islandGroup: 'Mindanao',
    region: 'Davao Region (Region XI)',
    coords: { x: 68, y: 82 }
  },
  {
    id: 'iloilo',
    name: 'Iloilo',
    islandGroup: 'Visayas',
    region: 'Western Visayas (Region VI)',
    coords: { x: 47, y: 53 }
  },
  {
    id: 'benguet',
    name: 'Benguet & Baguio City',
    islandGroup: 'Luzon',
    region: 'Cordillera Administrative Region (CAR)',
    coords: { x: 39, y: 20 }
  },
  {
    id: 'pampanga',
    name: 'Pampanga',
    islandGroup: 'Luzon',
    region: 'Central Luzon (Region III)',
    coords: { x: 37, y: 28 }
  },
  {
    id: 'palawan',
    name: 'Palawan',
    islandGroup: 'Luzon',
    region: 'MIMAROPA (Region IV-B)',
    coords: { x: 22, y: 55 }
  },
  {
    id: 'misamis-oriental',
    name: 'Misamis Oriental (Cagayan de Oro)',
    islandGroup: 'Mindanao',
    region: 'Northern Mindanao (Region X)',
    coords: { x: 62, y: 73 }
  }
];
