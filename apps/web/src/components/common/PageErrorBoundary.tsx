import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { reportClientError } from '@/lib/reportClientError';

/**
 * `inline` wraps a single page inside the layout, so a crash keeps the menu usable;
 * give it `key={pathname}` to reset on navigation. Without `inline` it is the
 * full-screen last resort around the whole app.
 */
export default class PageErrorBoundary extends Component<
  { children: ReactNode; inline?: boolean },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const withStack = new Error(error.message);
    withStack.stack = `${error.stack ?? ''}\n${info.componentStack ?? ''}`;
    reportClientError('render', withStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    if (this.props.inline) return (
      <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
        <h1 className="text-xl font-semibold">Halaman ini gagal dimuat</h1>
        <p>Kesalahan sudah dicatat. Muat ulang halaman, atau buka halaman lain lewat menu.</p>
        <Button onClick={() => window.location.reload()}>Muat ulang halaman</Button>
      </div>
    );

    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-xl font-semibold">Halaman gagal dimuat</h1>
        <p>Periksa koneksi Anda, lalu muat ulang halaman untuk mencoba kembali.</p>
        <Button onClick={() => window.location.reload()}>Muat ulang halaman</Button>
      </div>
    );
  }
}
