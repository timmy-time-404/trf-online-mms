-- Approved city/regency list for CAR travel in three Sulawesi provinces.
CREATE TEMP TABLE trf_ground_travel_cities (name text PRIMARY KEY, province text NOT NULL) ON COMMIT DROP;

INSERT INTO trf_ground_travel_cities (name, province) VALUES
  ('Palu', 'Sulawesi Tengah'),
  ('Sigi', 'Sulawesi Tengah'),
  ('Donggala', 'Sulawesi Tengah'),
  ('Parigi Moutong', 'Sulawesi Tengah'),
  ('Poso', 'Sulawesi Tengah'),
  ('Tojo Una-Una', 'Sulawesi Tengah'),
  ('Toli-Toli', 'Sulawesi Tengah'),
  ('Buol', 'Sulawesi Tengah'),
  ('Morowali Utara', 'Sulawesi Tengah'),
  ('Morowali', 'Sulawesi Tengah'),
  ('Banggai', 'Sulawesi Tengah'),
  ('Pohuwato', 'Gorontalo'),
  ('Boalemo', 'Gorontalo'),
  ('Gorontalo', 'Gorontalo'),
  ('Gorontalo Utara', 'Gorontalo'),
  ('Bone Bolango', 'Gorontalo'),
  ('Kota Gorontalo', 'Gorontalo'),
  ('Bolaang Mongondow Utara', 'Sulawesi Utara'),
  ('Bolaang Mongondow', 'Sulawesi Utara'),
  ('Bolaang Mongondow Selatan', 'Sulawesi Utara'),
  ('Bolaang Mongondow Timur', 'Sulawesi Utara'),
  ('Minahasa Selatan', 'Sulawesi Utara'),
  ('Minahasa Tenggara', 'Sulawesi Utara'),
  ('Minahasa', 'Sulawesi Utara'),
  ('Minahasa Utara', 'Sulawesi Utara'),
  ('Kotamobagu', 'Sulawesi Utara'),
  ('Tomohon', 'Sulawesi Utara'),
  ('Manado', 'Sulawesi Utara'),
  ('Bitung', 'Sulawesi Utara');

INSERT INTO public.locations (name, type, province)
SELECT name, 'CITY', province FROM trf_ground_travel_cities
ON CONFLICT DO NOTHING;

-- Existing CITY records with the same normalized name get the approved province too.
UPDATE public.locations AS location
SET province = source.province, is_active = true
FROM trf_ground_travel_cities AS source
WHERE location.type = 'CITY' AND lower(btrim(location.name)) = lower(btrim(source.name))
  AND (location.province IS DISTINCT FROM source.province OR location.is_active = false);
