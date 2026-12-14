export type LatLng = [lat: number, lng: number];

export interface Stop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  icon: string;
  label: string;
  color?: string;
}

export interface SectionSettings {
  mode: string;
  place: string;
  lat: number | null;
  lng: number | null;
  duration: number;
  defaultDuration: boolean;
  zoom: number;
  easing: string;
  freezeMode: string;
  freezeDuration: number;
  color: string;
  lineStyle: string;
  weight: number;
}
