import { describe, expect, it } from 'vitest';
import { HIRE_PROVINCES, provinceOfHire } from './pointOfHire.ts';

const cases: Record<string, string> = {
  Aceh: 'Aceh|Aceh Singkil',
  'Sumatera Utara': 'Medan|Langkat - Sumatera Utara|Panyabungan|Dairi|Sibolga|Tapanuli Tengah|Labuhanbatu Utara',
  'Sumatera Barat': 'Padang|Payakumbuh - Sumatera Barat', Riau: 'Pekanbaru|Bengkalis|Pelalawan',
  'Kepulauan Riau': 'Batam', Jambi: 'Jambi', 'Sumatera Selatan': 'Palembang|Banyuasin',
  Bengkulu: 'Bengkulu', Lampung: 'Lampung|Bandar Lampung', Banten: 'Serang',
  'DKI Jakarta': 'Jakarta|Jakarta Utara',
  'Jawa Barat': 'Bandung|Bandung Barat|Majalengka|Purwakarta|Bogor|Garut|Cirebon|Ciamis|Bekasi|Sumedang|Tasikmalaya|Indramayu|Depok',
  'Jawa Tengah': 'Semarang|Solo|Surakarta|Cilacap|Blora|Sukoharjo|Karanganyar (Jawa Tengah)|Purwokerto|Boyolali|Pati|Purworejo|Rembang|Banjarnegara|Sragen|Klaten|Wonogiri|Grobogan',
  'DI Yogyakarta': 'Yogyakarta|Sleman',
  'Jawa Timur': 'Surabaya|Banyuwangi|Pulau Merah|Malang|Gresik|Jember|Lumajang|Ponorogo|Sidoarjo|Nganjuk|Probolinggo|Situbondo|Kediri|Jombang|Lamongan|Trenggalek|Magetan',
  Bali: 'Bali|Denpasar',
  'Nusa Tenggara Barat': 'Mataram|Lombok|Lombok Tengah|Lombok Timur|Sumbawa|Sumbawa Barat|Bima',
  'Nusa Tenggara Timur': 'Kupang', 'Kalimantan Selatan': 'Banjarmasin|Banjarbaru',
  'Kalimantan Timur': 'Balikpapan|Samarinda|Bontang|Kutai Kartanegara|Kutai Barat|Berau',
  'Kalimantan Utara': 'Tarakan', 'Sulawesi Utara': 'Manado|Minahasa', Gorontalo: 'Marisa',
  'Sulawesi Tengah': 'Bahodopi|Bahadopi|Palu|Morowali|Morowali Utara|Banggai|Luwuk Banggai',
  'Sulawesi Selatan': 'Makassar|Luwu Timur|Palopo|Bulukumba|Barru|Toraja',
  'Sulawesi Tenggara': 'Kendari|Routa|Kolaka|Konawe|Muna', Maluku: 'Ambon',
};

describe('Point of Hire mapping', () => {
  it('has all 38 provinces with distinct map and API codes', () => {
    expect(HIRE_PROVINCES).toHaveLength(38);
    expect(new Set(HIRE_PROVINCES.map((item) => item.regionCode)).size).toBe(38);
    expect(new Set(HIRE_PROVINCES.map((item) => item.code)).size).toBe(38);
  });
  it.each(Object.entries(cases).flatMap(([province, values]) => values.split('|').map((value) => [province, value] as const)))('maps %s from %s', (province, value) => {
      const match = provinceOfHire(`  ${value.toUpperCase()}  `);
      expect(match.kind).toBe('province');
      if (match.kind === 'province') expect(match.province.name).toBe(province);
    });
  it('normalizes aliases, spaces, and unknown values without changing source data', () => {
    expect(provinceOfHire('  baHadopi  ')).toMatchObject({ kind: 'province', city: 'Bahodopi' });
    expect(provinceOfHire('  SOLO  ')).toMatchObject({ kind: 'province', city: 'Surakarta' });
    expect(provinceOfHire('Luwuk   Banggai')).toMatchObject({ kind: 'province', city: 'Banggai' });
    expect(provinceOfHire('Brisbane, Australia')).toEqual({ kind: 'abroad', name: 'Brisbane, Australia' });
    expect(provinceOfHire('Tempat tak dikenal')).toEqual({ kind: 'unmapped', value: 'Tempat tak dikenal' });
    expect(provinceOfHire('   ')).toEqual({ kind: 'missing' });
  });
});
