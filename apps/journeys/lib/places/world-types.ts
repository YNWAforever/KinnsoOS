import type {PublicLanguage} from '../seo/public-language';

export const maxWorldPlaces = 20_000;
export const maxWorldCities = 2_000;
export const regions = ['asia','europe','africa','north-america','south-america','oceania'] as const;
export const categories = ['landmark','museum','nature','historic','culture','viewpoint'] as const;
export type WorldRegion = typeof regions[number];
export type WorldCategory = typeof categories[number];

export type WorldPlace = {
  id: string;
  slug: string;
  title: string;
  originalName: string;
  city: string;
  cityId?: string;
  destinationId?: string;
  country: string;
  countryCode: string;
  region: WorldRegion;
  category: WorldCategory;
  lat: number;
  lng: number;
  timezone: string;
  language: string;
  sourceUrl: string;
  url: string;
};

export type WorldQuery = {
  locale: PublicLanguage;
  q?: string;
  region?: WorldRegion;
  category?: WorldCategory;
  page?: number;
  limit?: number;
  ids?: string[];
};

export type WorldResult = {
  status: 'ready';
  items: WorldPlace[];
  page: number;
  total: number;
  hasMore: boolean;
} | {status:'unavailable' | 'invalid'};
