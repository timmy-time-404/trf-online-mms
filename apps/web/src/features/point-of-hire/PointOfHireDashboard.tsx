import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapPinned, RotateCcw } from 'lucide-react';
import { getPointOfHire, type PointOfHireData } from '@/lib/pointOfHireApi';
import indonesiaSvg from './indonesia.svg?raw';

const mapPaths = [...indonesiaSvg.matchAll(/<path id="province-(\d+)" d="([^"]+)"\/>/g)]
  .map((match) => ({ regionCode: match[1], d: match[2] }));
const colors = ['#dbeafe', '#bfdbfe', '#93c5fd', '#3b82f6', '#1d4ed8'];
const format = (value: number) => new Intl.NumberFormat('id-ID').format(value);
const percentFormat = new Intl.NumberFormat('id-ID', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percent = (value: number, total: number) => percentFormat.format(total ? value / total : 0);
const level = (count: number, max: number) => count && max ? Math.min(5, Math.max(1, Math.ceil(Math.sqrt(count / max) * 5))) : 0;

export default function PointOfHireDashboard({ role, ownDepartment }: { role: string; ownDepartment?: string }) {
  const [department, setDepartment] = useState('');
  const [data, setData] = useState<PointOfHireData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    getPointOfHire(role === 'HOD' ? '' : department).then((result) => {
      if (active) { setData(result); setLoading(false); setError(false); }
    }).catch(() => {
      if (active) { setError(true); setLoading(false); }
    });
    return () => { active = false; };
  }, [department, role, retry]);

  const changeDepartment = (value: string) => {
    setLoading(true);
    setDepartment(value);
    setSelected(null);
    setHovered(null);
  };
  const select = useCallback((code: string) => setSelected((previous) => previous === code ? null : code), []);
  const provinces = useMemo(() => [...(data?.provinces ?? [])].filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'id')), [data]);
  const max = provinces[0]?.count ?? 0;
  const provinceByRegion = new Map(data?.provinces.map((item) => [item.regionCode, item]) ?? []);
  const activeProvince = data?.provinces.find((item) => item.code === (hovered ?? selected)) ?? null;
  const selectedProvince = data?.provinces.find((item) => item.code === selected) ?? null;
  const unresolved = (data?.missing ?? 0) + (data?.unmapped.reduce((sum, item) => sum + item.count, 0) ?? 0);
  const legend = colors.map((color, index) => {
    const values = provinces.filter((item) => level(item.count, max) === index + 1).map((item) => item.count);
    if (!values.length) return null;
    const [low, high] = [Math.min(...values), Math.max(...values)];
    return { color, label: low === high ? format(low) : `${format(low)}–${format(high)}` };
  }).filter((item): item is { color: string; label: string } => item !== null);

  return (
    <section aria-labelledby="point-of-hire-heading" className="min-w-0 space-y-5 rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="point-of-hire-heading" className="flex items-center gap-2 text-lg font-semibold text-gray-900">
            <MapPinned aria-hidden="true" className="h-5 w-5 text-blue-700" /> Point of Hire
          </h2>
          <p className="mt-1 text-sm text-gray-600">Asal perekrutan karyawan aktif menurut provinsi</p>
        </div>
        {role === 'HOD' ? <p className="rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-700">{ownDepartment || 'Department belum ditentukan'}</p> : (
          <label className="w-full text-sm font-medium text-gray-700 sm:w-auto">
            Department
            <select aria-label="Filter department Point of Hire" value={department} onChange={(event) => changeDepartment(event.target.value)}
              className="mt-1 block min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
              <option value="">Semua department</option>
              {data?.departments.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        )}
      </div>

      {loading ? <div aria-live="polite" className="h-72 animate-pulse rounded-lg bg-gray-100 p-4 text-sm text-gray-600 motion-reduce:animate-none">Memuat peta Point of Hire…</div> : error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-900">
          <p>Data Point of Hire gagal dimuat.</p>
          <button type="button" className="mt-3 min-h-11 rounded-lg border border-red-300 px-4 font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700" onClick={() => { setLoading(true); setRetry((value) => value + 1); }}>Coba lagi</button>
        </div>
      ) : data && <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ['Total karyawan', format(data.total)],
            ['Provinsi asal', format(provinces.length)],
            ['Provinsi terbanyak', provinces[0]?.name ?? '—'],
            ['Data belum lengkap', format(unresolved)],
          ].map(([label, value]) => <div key={label} className="min-w-0 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:p-4">
            <p className="text-xs text-gray-600 sm:text-sm">{label}</p><p className="mt-1 break-words text-lg font-semibold tabular-nums text-gray-900 sm:text-xl">{value}</p>
          </div>)}
        </div>
        {data.total === 0 ? <p className="rounded-lg bg-gray-50 p-6 text-center text-gray-600">Belum ada data Point of Hire untuk department ini.</p> : <>
          <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
            <div className="min-w-0">
              <div className="relative rounded-lg border border-gray-200 bg-slate-50 p-2 sm:p-4">
                <svg viewBox="0 0 970 400" role="group" aria-label="Peta Point of Hire Indonesia, 38 provinsi" className="block h-auto w-full">
                  {mapPaths.map(({ regionCode, d }) => {
                    const province = provinceByRegion.get(regionCode);
                    const hasData = !!province?.count;
                    const isActive = province?.code === (hovered ?? selected);
                    return <path key={regionCode} d={d} fill={hasData ? colors[level(province.count, max) - 1] : '#e5e7eb'}
                      stroke={isActive ? '#1e3a8a' : '#fff'} strokeWidth={isActive ? 2.5 : 1} strokeLinejoin="round"
                      className={hasData ? 'cursor-pointer outline-none transition-[opacity] duration-200 motion-reduce:transition-none focus:opacity-70' : ''}
                      tabIndex={hasData ? 0 : -1} role={hasData ? 'button' : undefined} aria-label={hasData ? `${province.name}, ${format(province.count)} karyawan` : undefined}
                      aria-pressed={hasData ? selected === province.code : undefined}
                      onMouseEnter={() => hasData && setHovered(province.code)} onMouseLeave={() => setHovered(null)}
                      onFocus={() => hasData && setHovered(province.code)} onBlur={() => setHovered(null)}
                      onClick={() => hasData && select(province.code)}
                      onKeyDown={(event) => { if (hasData && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); select(province.code); } }} />;
                  })}
                </svg>
                {activeProvince && <div role="tooltip" className="mt-2 rounded-lg border border-blue-200 bg-white p-3 text-sm text-gray-900 shadow-sm sm:absolute sm:right-3 sm:top-3 sm:mt-0 sm:max-w-56">
                  <p className="font-semibold">{activeProvince.name}</p>
                  <p>{format(activeProvince.count)} karyawan · {percent(activeProvince.count, data.total)}</p>
                  <p className="mt-1 text-xs text-gray-600">{activeProvince.cities.slice(0, 3).map((city) => `${city.name} ${format(city.count)}`).join(' · ')}</p>
                </div>}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-gray-700">
                <span className="inline-flex items-center gap-1"><i className="h-3 w-3 rounded-sm bg-gray-200" /> 0</span>
                {legend.map(({ color, label }) => <span key={label} className="inline-flex items-center gap-1"><i className="h-3 w-3 rounded-sm" style={{ backgroundColor: color }} /> {label}</span>)}
                <span className="text-gray-500">karyawan per provinsi</span>
              </div>
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-gray-900">Peringkat provinsi</h3>
              <p className="mb-3 text-sm text-gray-600">Pilih provinsi untuk melihat rincian kota</p>
              <ol className="max-h-80 space-y-1 overflow-y-auto pr-1">
                {provinces.map((province) => <li key={province.code}>
                  <button type="button" aria-pressed={selected === province.code} onClick={() => select(province.code)}
                    onMouseEnter={() => setHovered(province.code)} onMouseLeave={() => setHovered(null)}
                    onFocus={() => setHovered(province.code)} onBlur={() => setHovered(null)}
                    className={`w-full rounded-lg px-3 py-2 text-left text-sm transition-[background-color] duration-200 motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${selected === province.code || hovered === province.code ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                    <span className="flex justify-between gap-2"><span className="min-w-0 truncate">{province.name}</span><span className="shrink-0 tabular-nums font-medium">{format(province.count)} · {percent(province.count, data.total)}</span></span>
                    <span className="mt-1 block h-1.5 rounded-full bg-gray-100"><span className="block h-full rounded-full bg-blue-600" style={{ width: `${province.count / max * 100}%` }} /></span>
                  </button>
                </li>)}
              </ol>
            </div>
          </div>
          <div className="grid gap-5 border-t border-gray-200 pt-5 lg:grid-cols-2">
            <div>
              <div className="flex items-center justify-between gap-2"><h3 className="text-base font-semibold text-gray-900">{selectedProvince ? `Kota asal · ${selectedProvince.name}` : 'Rincian provinsi'}</h3>
                {selectedProvince && <button type="button" onClick={() => setSelected(null)} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700"><RotateCcw className="h-4 w-4" /> Reset</button>}</div>
              {selectedProvince ? <ul className="mt-2 divide-y divide-gray-100 text-sm">{selectedProvince.cities.map((city) => <li key={city.name} className="flex justify-between gap-3 py-2"><span>{city.name}</span><span className="shrink-0 tabular-nums">{format(city.count)} · {percent(city.count, selectedProvince.count)}</span></li>)}</ul>
                : <p className="mt-2 text-sm text-gray-600">Pilih provinsi pada peta atau peringkat untuk melihat kota asal.</p>}
            </div>
            <div>
              <h3 className="text-base font-semibold text-gray-900">Kualitas data</h3>
              <dl className="mt-2 space-y-3 text-sm text-gray-700">
                <div><dt className="font-medium">Luar negeri</dt><dd>{data.abroad.length ? data.abroad.map((item) => `${item.name} (${format(item.count)})`).join(', ') : '0'}</dd></div>
                <div><dt className="font-medium">Belum terpetakan</dt><dd className="break-words">{data.unmapped.length ? data.unmapped.map((item) => `${item.value} (${format(item.count)})`).join(', ') : '0'}</dd></div>
                <div><dt className="font-medium">Kosong</dt><dd className="tabular-nums">{format(data.missing)}</dd></div>
              </dl>
            </div>
          </div>
        </>}
      </>}
    </section>
  );
}
