import { Button } from '@/components/ui/button';

export default function TRFPagination({ page, total, loading, onPage }: {
  page: number; total: number; loading: boolean; onPage: (page: number) => void;
}) {
  if (total <= 50) return null;
  return <div className="flex items-center justify-end gap-3 text-sm">
    <Button variant="outline" disabled={loading || page <= 1} onClick={() => onPage(page-1)}>Sebelumnya</Button>
    <span>Halaman {page} dari {Math.ceil(total/50)}</span>
    <Button variant="outline" disabled={loading || page*50 >= total} onClick={() => onPage(page+1)}>Berikutnya</Button>
  </div>;
}
