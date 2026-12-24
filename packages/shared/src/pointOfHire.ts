export interface HireProvince { regionCode: string; code: string; name: string }

// Region codes match the 38 paths in indonesia.svg. ISO codes are used in API output.
const provinceRows: [string, string, string][] = [
  ['11','ID-AC','Aceh'], ['51','ID-BA','Bali'], ['36','ID-BT','Banten'],
  ['17','ID-BE','Bengkulu'], ['34','ID-YO','DI Yogyakarta'], ['31','ID-JK','DKI Jakarta'],
  ['75','ID-GO','Gorontalo'], ['15','ID-JA','Jambi'], ['32','ID-JB','Jawa Barat'],
  ['33','ID-JT','Jawa Tengah'], ['35','ID-JI','Jawa Timur'], ['61','ID-KB','Kalimantan Barat'],
  ['63','ID-KS','Kalimantan Selatan'], ['62','ID-KT','Kalimantan Tengah'],
  ['64','ID-KI','Kalimantan Timur'], ['65','ID-KU','Kalimantan Utara'],
  ['19','ID-BB','Kepulauan Bangka Belitung'], ['21','ID-KR','Kepulauan Riau'],
  ['18','ID-LA','Lampung'], ['81','ID-MA','Maluku'], ['82','ID-MU','Maluku Utara'],
  ['52','ID-NB','Nusa Tenggara Barat'], ['53','ID-NT','Nusa Tenggara Timur'],
  ['91','ID-PA','Papua'], ['92','ID-PB','Papua Barat'], ['96','ID-PD','Papua Barat Daya'],
  ['95','ID-PE','Papua Pegunungan'], ['93','ID-PS','Papua Selatan'], ['94','ID-PT','Papua Tengah'],
  ['14','ID-RI','Riau'], ['76','ID-SR','Sulawesi Barat'], ['73','ID-SN','Sulawesi Selatan'],
  ['72','ID-ST','Sulawesi Tengah'], ['74','ID-SG','Sulawesi Tenggara'],
  ['71','ID-SA','Sulawesi Utara'], ['13','ID-SB','Sumatera Barat'],
  ['16','ID-SS','Sumatera Selatan'], ['12','ID-SU','Sumatera Utara'],
];
export const HIRE_PROVINCES: HireProvince[] = provinceRows.map(([regionCode, code, name]) => ({ regionCode, code, name }));

const hireLocations: Record<string, string> = {
  Aceh: 'Aceh|Aceh Singkil',
  'Sumatera Utara': 'Medan|Langkat - Sumatera Utara|Panyabungan|Dairi|Sibolga|Tapanuli Tengah|Labuhanbatu Utara',
  'Sumatera Barat': 'Padang|Payakumbuh - Sumatera Barat',
  Riau: 'Pekanbaru|Bengkalis|Pelalawan',
  'Kepulauan Riau': 'Batam',
  Jambi: 'Jambi',
  'Sumatera Selatan': 'Palembang|Banyuasin',
  Bengkulu: 'Bengkulu',
  Lampung: 'Lampung|Bandar Lampung',
  Banten: 'Serang',
  'DKI Jakarta': 'Jakarta|Jakarta Utara',
  'Jawa Barat': 'Bandung|Bandung Barat|Majalengka|Purwakarta|Bogor|Garut|Cirebon|Ciamis|Bekasi|Sumedang|Tasikmalaya|Indramayu|Depok',
  'Jawa Tengah': 'Semarang|Solo|Surakarta|Cilacap|Blora|Sukoharjo|Karanganyar (Jawa Tengah)|Purwokerto|Boyolali|Pati|Purworejo|Rembang|Banjarnegara|Sragen|Klaten|Wonogiri|Grobogan',
  'DI Yogyakarta': 'Yogyakarta|Sleman',
  'Jawa Timur': 'Surabaya|Banyuwangi|Pulau Merah|Malang|Gresik|Jember|Lumajang|Ponorogo|Sidoarjo|Nganjuk|Probolinggo|Situbondo|Kediri|Jombang|Lamongan|Trenggalek|Magetan',
  Bali: 'Bali|Denpasar',
  'Nusa Tenggara Barat': 'Mataram|Lombok|Lombok Tengah|Lombok Timur|Sumbawa|Sumbawa Barat|Bima',
  'Nusa Tenggara Timur': 'Kupang',
  'Kalimantan Selatan': 'Banjarmasin|Banjarbaru',
  'Kalimantan Timur': 'Balikpapan|Samarinda|Bontang|Kutai Kartanegara|Kutai Barat|Berau',
  'Kalimantan Utara': 'Tarakan',
  'Sulawesi Utara': 'Manado|Minahasa',
  Gorontalo: 'Marisa',
  'Sulawesi Tengah': 'Bahodopi|Bahadopi|Palu|Morowali|Morowali Utara|Banggai|Luwuk Banggai',
  'Sulawesi Selatan': 'Makassar|Luwu Timur|Palopo|Bulukumba|Barru|Toraja',
  'Sulawesi Tenggara': 'Kendari|Routa|Kolaka|Konawe|Muna',
  Maluku: 'Ambon',
};

const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('id');
const aliases: Record<string, string> = { Bahadopi: 'Bahodopi', Solo: 'Surakarta', 'Luwuk Banggai': 'Banggai' };
const canonical = (value: string) => aliases[value] ?? value;
const locationLookup = new Map<string, { province: HireProvince; city: string }>();
for (const province of HIRE_PROVINCES) {
  locationLookup.set(normalized(province.name), { province, city: province.name });
  for (const value of (hireLocations[province.name] ?? '').split('|').filter(Boolean)) {
    locationLookup.set(normalized(value), { province, city: canonical(value) });
  }
}

export function provinceOfHire(value: string | null | undefined) {
  const cleaned = value?.trim().replace(/\s+/g, ' ') ?? '';
  if (!cleaned) return { kind: 'missing' as const };
  if (normalized(cleaned) === 'brisbane, australia') return { kind: 'abroad' as const, name: 'Brisbane, Australia' };
  const match = locationLookup.get(normalized(cleaned));
  if (match) return { kind: 'province' as const, ...match };
  return { kind: 'unmapped' as const, value: cleaned };
}
