export interface Landmark {
  w: number;
  label: string;
  name: string | null;
}

export interface StreetMeta {
  tier: number;
  curated: boolean;
  district: string;
  /** OSM ways under this name */
  segments: number;
  /** groups of those ways that touch each other: 2+ means separate pieces of road */
  parts: number;
  len: number;
  hw: string;
  landmarks: Landmark[];
}

export interface StreetIndexFile {
  city: string;
  center: [number, number];
  attribution: string;
  districts: string[];
  streets: Record<string, StreetMeta>;
}

/** A clickable segment as returned by the map layer query. */
export interface Hit {
  segId: number;
  name: string;
  /** distance from the pointer to the segment, in CSS pixels */
  distancePx: number;
}

export interface StreetGeometry {
  name: string;
  /** all segment ids belonging to this name */
  segIds: number[];
  /** [west, south, east, north] */
  bbox: [number, number, number, number];
  /** camera/label anchor: midpoint of the longest segment */
  mainPoint: [number, number];
  segments: Array<Array<[number, number]>>;
}

export type Mode = 'core' | 'full';
export type Phase = 'idle' | 'playing' | 'revealed' | 'summary';
export type Verdict = 'correct' | 'wrong' | 'miss';
