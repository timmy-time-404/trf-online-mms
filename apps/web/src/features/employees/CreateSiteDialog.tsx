import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { apiRequest } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export default function CreateSiteDialog({ onCreated }: { onCreated: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true; setSaving(true);
    try {
      await apiRequest('/locations', {method:'POST',body:{name:name.trim(),code:code.trim().toUpperCase()}});
      setOpen(false); setName(''); setCode('');
      toast.success('SITE berhasil ditambahkan.');
      await onCreated();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'SITE gagal ditambahkan.'); }
    finally { pending.current = false; setSaving(false); }
  };
  return <>
    <Button variant="outline" onClick={() => setOpen(true)}>Tambah SITE</Button>
    <Dialog open={open} onOpenChange={(value) => { if (!saving) setOpen(value); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Tambah SITE</DialogTitle><DialogDescription>Gunakan nama dan kode SITE resmi untuk penjadwalan employee.</DialogDescription></DialogHeader>
        <form onSubmit={(event) => void save(event)} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="site-name">Nama SITE</Label><Input id="site-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={200} disabled={saving} /></div>
          <div className="space-y-2"><Label htmlFor="site-code">Kode SITE</Label><Input id="site-code" value={code} onChange={(event) => setCode(event.target.value)} required maxLength={50} pattern="[A-Za-z0-9_-]+" disabled={saving} /><p className="text-sm text-gray-500">Huruf, angka, garis bawah atau tanda hubung; tanpa spasi.</p></div>
          <DialogFooter><Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Batal</Button><Button type="submit" disabled={saving || !name.trim() || !code.trim()}>{saving ? 'Menyimpan...' : 'Simpan SITE'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
