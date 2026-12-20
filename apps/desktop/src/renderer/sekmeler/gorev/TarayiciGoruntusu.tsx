// Tarayıcının son ekran görüntüsü: `gorev.tarayiciGoruntu` ile alınır, blob: URL ile gösterilir (CSP data: izin vermez).
import { useEffect, useState } from 'react';
import { GorevTarayiciGoruntuSonucuSemasi } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';

const GECIKME_MS = 1500;

function blobUrl(b64: string, mime: string): string | null {
  if (typeof URL.createObjectURL !== 'function') return null;
  const ikili = atob(b64);
  const bayt = new Uint8Array(ikili.length);
  for (let i = 0; i < ikili.length; i += 1) bayt[i] = ikili.charCodeAt(i);
  return URL.createObjectURL(new Blob([bayt], { type: mime }));
}

export function TarayiciGoruntusu({ gorevId, tetik }: { gorevId: string; tetik: number }) {
  const { istemci, kayitModu } = useOfis();
  const [url, setUrl] = useState<string | null>(null);
  const [buyuk, setBuyuk] = useState(false);

  // Görev değişince önceki görevin görüntüsü kalmaz.
  useEffect(() => { setUrl(null); }, [gorevId]);

  useEffect(() => {
    if (kayitModu) return undefined;
    let iptal = false;
    const zamanlayici = setTimeout(() => {
      void istemci.cagir('gorev.tarayiciGoruntu', { gorevId }, GorevTarayiciGoruntuSonucuSemasi).then((s) => {
        if (iptal || s === null || !s.ok) return;
        // Boş sonuç (görev özel oldu, görüntü yok): eski görüntü bırakılır.
        if (s.veri.goruntu === null) {
          setUrl(null);
          return;
        }
        const g = s.veri.goruntu;
        let yeni: string | null;
        try {
          yeni = blobUrl(g.b64, g.mime);
        } catch {
          yeni = null;
        }
        if (yeni === null) return;
        setUrl(yeni);
      });
    }, GECIKME_MS);
    return () => {
      iptal = true;
      clearTimeout(zamanlayici);
    };
  }, [istemci, kayitModu, gorevId, tetik]);

  // URL değişince önceki, unmount'ta sonuncu bırakılır.
  useEffect(() => () => { if (url !== null) URL.revokeObjectURL(url); }, [url]);

  if (kayitModu || url === null) return null;
  return (
    <div className="tarayici-goruntu">
      <button type="button" aria-expanded={buyuk} onClick={() => setBuyuk((b) => !b)}>
        <img src={url} alt="Tarayıcının son ekran görüntüsü" />
      </button>
    </div>
  );
}
