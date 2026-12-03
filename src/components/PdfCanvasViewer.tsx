import { useEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfCanvasViewerProps {
  data: ArrayBuffer;
  filename?: string;
}

export function PdfCanvasViewer({ data, filename }: PdfCanvasViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;

    const renderPdf = async () => {
      const container = containerRef.current;
      if (!container) return;

      setLoading(true);
      setError('');

      try {
        // Clona o buffer para evitar detached ArrayBuffer ao re-renderizar (ex.: zoom)
        const copy = new Uint8Array(data.slice(0));
        const loadingTask = pdfjsLib.getDocument({ data: copy });
        pdfDoc = await loadingTask.promise;
        if (cancelled) return;

        setNumPages(pdfDoc.numPages);
        container.innerHTML = '';

        const containerWidth = Math.max(280, (container.clientWidth || window.innerWidth - 40) - 16);
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
          if (cancelled) return;
          const page = await pdfDoc.getPage(pageNum);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1 });
          const fitScale = (containerWidth / baseViewport.width) * zoom;
          const viewport = page.getViewport({ scale: fitScale });

          const pageWrap = document.createElement('div');
          pageWrap.className = 'pdf-canvas-page-wrap';

          const canvas = document.createElement('canvas');
          canvas.className = 'pdf-canvas-page';
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;

          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;

          if (cancelled) return;
          pageWrap.appendChild(canvas);
          container.appendChild(pageWrap);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? `Não foi possível renderizar o PDF: ${err.message}`
              : 'Não foi possível renderizar o PDF.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void renderPdf();

    return () => {
      cancelled = true;
      if (pdfDoc) {
        void pdfDoc.cleanup();
      }
    };
  }, [data, zoom]);

  const zoomOut = () => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))));
  const zoomIn = () => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))));
  const resetZoom = () => setZoom(1);

  return (
    <div className="pdf-canvas-viewer" aria-label={filename || 'Visualizador de PDF'}>
      <div className="pdf-canvas-toolbar">
        <span className="pdf-canvas-counter">
          {loading
            ? 'Renderizando páginas...'
            : numPages > 0
              ? `${numPages} ${numPages === 1 ? 'página' : 'páginas'}`
              : 'PDF'}
        </span>

        <div className="pdf-canvas-zoom-controls">
          <button
            type="button"
            className="icon-btn"
            style={{ width: 30, height: 30 }}
            onClick={zoomOut}
            disabled={zoom <= 0.7}
            title="Diminuir zoom"
            aria-label="Diminuir zoom"
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ minHeight: 28, padding: '0 8px', fontSize: '0.76rem' }}
            onClick={resetZoom}
            title="Restaurar zoom 100%"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 30, height: 30 }}
            onClick={zoomIn}
            disabled={zoom >= 2.2}
            title="Aumentar zoom"
            aria-label="Aumentar zoom"
          >
            <ZoomIn size={14} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="pdf-canvas-error">{error}</div>
      ) : (
        <div ref={containerRef} className="pdf-canvas-scroll" />
      )}
    </div>
  );
}
