import { apiRequest } from '@/api/client';

export interface PointOfHireProvince {
  code: string;
  regionCode: string;
  name: string;
  count: number;
  cities: { name: string; count: number }[];
}
export interface PointOfHireData {
  total: number;
  departments: string[];
  provinces: PointOfHireProvince[];
  abroad: { name: string; count: number }[];
  unmapped: { value: string; count: number }[];
  missing: number;
}

export const getPointOfHire = (department = '') => apiRequest<PointOfHireData>(
  `/point-of-hire${department ? `?department=${encodeURIComponent(department)}` : ''}`,
);
