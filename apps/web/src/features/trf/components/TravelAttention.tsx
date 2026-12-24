import { TriangleAlert } from 'lucide-react';

const terms = [
  {
    en: 'Travel Request Form should be received by Site Travel Team minimum 2 days before the departure time except for "EMERGENCY".',
    id: 'Travel Request Form harus diterima oleh tim site travel paling lambat 2 hari sebelum tanggal keberangkatan pengecualian untuk "Bersifat Darurat".',
  },
  {
    en: "Site Travel Services will arrange economy class flight with the fastest route and efficiency cost according to Airline's availability.",
    id: 'Site travel service akan mengatur penerbangan kelas ekonomi dengan rute yang tercepat dan biaya yang paling efektif sesuai dengan ketersediaan maskapai.',
  },
  {
    en: "FIFO/GUEST's travel cancellation or changes should be informed to Site Travel Services for further arrangements.",
    id: 'Setiap pembatalan atau perubahan perjalanan FIFO/TAMU wajib diinformasikan kepada site travel services untuk pengaturan lebih lanjut.',
  },
  {
    en: "FIFO's pick-up time to go to STATION/AIRPORT will be tolerated 10 minutes from the schedule's arrangement, NO-SHOW must be self-arranged.",
    id: 'Batas toleransi tunggu untuk pengantaran FIFO ke Stasiun / Bandara adalah 10 menit dari jadwal keberangkatan, apabila tidak muncul perjalanan diatur oleh karyawan sendiri.',
  },
  {
    en: 'FIFO who is using other transportations such as bus/train and etc which could not be arranged by the Company, must be self-arranged.',
    id: 'Untuk FIFO yang menggunakan transportasi lain seperti bis/kereta dsb yang tidak dapat disediakan oleh perusahaan, diatur oleh karyawan sendiri.',
  },
];

export default function TravelAttention() {
  return (
    <section aria-labelledby="travel-attention-heading" className="rounded-xl border border-red-200 bg-red-50 p-4 text-gray-900 sm:p-6">
      <h2 id="travel-attention-heading" className="flex items-center gap-2 text-base font-semibold text-red-800">
        <TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0" />
        Attention
      </h2>
      <ul className="mt-4 list-disc space-y-4 pl-5 text-sm leading-relaxed sm:text-base">
        {terms.map(({ en, id }) => (
          <li key={en} className="pl-1">
            <span lang="en" className="block italic">{en}</span>
            <strong lang="id" className="mt-1 block font-semibold">{id}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
