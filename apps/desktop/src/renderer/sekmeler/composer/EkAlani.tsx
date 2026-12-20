// Composer görsel ek alanı: yapıştır (Cmd+V), sürükle-bırak ve "Görsel ekle" düğmesi; çipler, ilerleme, redaksiyon uyarısı.
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import type { RpcIstemcisi } from '../../durum/istemci.js';
import { boyutMetni, EK_KABUL, ekDogrula, ekYukle, type EkKaydi } from './ekYukle.js';
import './ek.css';

const KAYIT_MESAJI = 'Kayıt modunda görsel eklenemez.';

function dosyaVarMi(e: DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes('Files');
}

export interface EkDurumu {
  ekler: EkKaydi[];
  mesaj: string | null;
  suruklemede: boolean;
  /** Yükleniyor/bekliyor ya da hatalı çip varsa gönderim kapalı. */
  gonderilebilir: boolean;
  tamamIdleri: string[];
  ekle: (dosyalar: File[]) => void;
  kaldir: (anahtar: string) => void;
  temizle: () => void;
  yapistir: (e: ClipboardEvent) => void;
  surukle: {
    onDragEnter: (e: DragEvent) => void; onDragOver: (e: DragEvent) => void;
    onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void;
  };
}

export function useEkler(istemci: RpcIstemcisi, kayitModu: boolean): EkDurumu {
  const [ekler, setEkler] = useState<EkKaydi[]>([]);
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [suruklemede, setSuruklemede] = useState(false);
  const liste = useRef<EkKaydi[]>([]);
  const dosyalar = useRef(new Map<string, File>());
  const iptal = useRef(new Set<string>());
  const kuyruk = useRef<Promise<void>>(Promise.resolve());

  const yaz = useCallback((fn: (l: EkKaydi[]) => EkKaydi[]) => {
    liste.current = fn(liste.current);
    setEkler(liste.current);
  }, []);
  const guncelle = useCallback((anahtar: string, y: Partial<EkKaydi>) => {
    yaz((l) => l.map((x) => (x.anahtar === anahtar ? { ...x, ...y } : x)));
  }, [yaz]);

  const birak = useCallback((e: EkKaydi) => {
    iptal.current.add(e.anahtar);
    dosyalar.current.delete(e.anahtar);
    if (e.onizleme !== null) URL.revokeObjectURL(e.onizleme);
  }, []);
  const kaldir = useCallback((anahtar: string) => {
    const e = liste.current.find((x) => x.anahtar === anahtar);
    if (e === undefined) return;
    birak(e);
    yaz((l) => l.filter((x) => x.anahtar !== anahtar));
    setMesaj(null);
  }, [birak, yaz]);
  const temizle = useCallback(() => {
    for (const e of liste.current) birak(e);
    yaz(() => []);
    setMesaj(null);
  }, [birak, yaz]);

  // Ayrılırken ve kayıt moduna geçince küçük resim adresleri bırakılır.
  useEffect(() => { if (kayitModu) temizle(); }, [kayitModu, temizle]);
  useEffect(() => () => { for (const e of liste.current) birak(e); }, [birak]);

  const yukle = useCallback(async (anahtar: string) => {
    const dosya = dosyalar.current.get(anahtar);
    const kayit = liste.current.find((x) => x.anahtar === anahtar);
    if (dosya === undefined || kayit === undefined) return;
    guncelle(anahtar, { durum: 'yukleniyor' });
    const hata = await ekYukle(istemci, kayit.ekId, dosya, {
      ilerle: (oran) => guncelle(anahtar, { ilerleme: oran }),
      iptalMi: () => iptal.current.has(anahtar),
    });
    if (iptal.current.has(anahtar)) return;
    dosyalar.current.delete(anahtar);
    guncelle(anahtar, hata === null ? { durum: 'tamam', ilerleme: 1 } : { durum: 'hata', hata });
  }, [istemci, guncelle]);

  const ekle = useCallback((girdi: File[]) => {
    if (girdi.length === 0) return;
    if (kayitModu) { setMesaj(KAYIT_MESAJI); return; }
    const hatalar: string[] = [];
    const yeni: EkKaydi[] = [];
    for (const f of girdi) {
      const neden = ekDogrula(f, liste.current.length + yeni.length);
      if (neden !== null) { hatalar.push(neden); continue; }
      const anahtar = crypto.randomUUID();
      dosyalar.current.set(anahtar, f);
      yeni.push({
        anahtar, ekId: crypto.randomUUID(), ad: f.name === '' ? 'yapıştırılan-görsel' : f.name, boyut: f.size,
        onizleme: typeof URL.createObjectURL === 'function' ? URL.createObjectURL(f) : null,
        durum: 'bekliyor', ilerleme: 0, hata: null,
      });
    }
    setMesaj(hatalar.length > 0 ? [...new Set(hatalar)].join(' ') : null);
    if (yeni.length === 0) return;
    yaz((l) => [...l, ...yeni]);
    // Dosyalar sırayla yüklenir (parça başına bir RPC).
    for (const y of yeni) kuyruk.current = kuyruk.current.then(() => yukle(y.anahtar));
  }, [kayitModu, yaz, yukle]);

  const yapistir = useCallback((e: ClipboardEvent) => {
    const gorseller = Array.from(e.clipboardData.items)
      .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
      .map((i) => i.getAsFile())
      .filter((f): f is File => f !== null);
    if (gorseller.length === 0) return; // düz metin yapıştırma etkilenmez
    e.preventDefault();
    ekle(gorseller);
  }, [ekle]);

  const surukle = {
    onDragEnter: (e: DragEvent) => { if (dosyaVarMi(e)) { e.preventDefault(); setSuruklemede(!kayitModu); } },
    onDragOver: (e: DragEvent) => {
      if (!dosyaVarMi(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = kayitModu ? 'none' : 'copy';
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSuruklemede(false);
    },
    onDrop: (e: DragEvent) => {
      if (!dosyaVarMi(e)) return;
      e.preventDefault(); // aksi halde pencere dosyaya gider
      setSuruklemede(false);
      ekle(Array.from(e.dataTransfer.files));
    },
  };

  return {
    ekler, mesaj, suruklemede, ekle, kaldir, temizle, yapistir, surukle,
    gonderilebilir: ekler.every((x) => x.durum === 'tamam'),
    tamamIdleri: ekler.filter((x) => x.durum === 'tamam').map((x) => x.ekId),
  };
}

/** Çubuktaki ikon düğme: görsel dosyası seçtirir. */
export function EkDugmesi({ ek, kayitModu }: { ek: EkDurumu; kayitModu: boolean }) {
  const girdi = useRef<HTMLInputElement>(null);
  if (kayitModu) return null;
  return (
    <>
      <button type="button" className="ek-ekle" aria-label="Görsel ekle" title="Görsel ekle" onClick={() => girdi.current?.click()}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" />
          <circle cx="5.5" cy="6.5" r="1.1" />
          <path d="M2.5 12l3.6-3.6 2.4 2.4 2-2 3.5 3.2" />
        </svg>
      </button>
      <input
        ref={girdi} type="file" hidden multiple accept={EK_KABUL} aria-label="Görsel dosyası seç"
        onChange={(e) => { ek.ekle(Array.from(e.target.files ?? [])); e.target.value = ''; }}
      />
    </>
  );
}

/** Çubuğun üstündeki çipler, uyarı ve ilerleme. */
export function EkCipleri({ ek, kayitModu }: { ek: EkDurumu; kayitModu: boolean }) {
  const hatali = ek.ekler.some((x) => x.durum === 'hata');
  if (ek.mesaj === null && (kayitModu || ek.ekler.length === 0)) return null;
  return (
    <div className="ek-alani">
      {ek.mesaj !== null && <p className="ek-bilgi" role="alert">{ek.mesaj}</p>}
      {!kayitModu && ek.ekler.length > 0 && (
        <>
          <ul className="t-cipler ek-liste" aria-label="Eklenen görseller">
            {ek.ekler.map((x) => (
              <li key={x.anahtar} className="t-cip ek-cip" data-durum={x.durum}>
                {x.onizleme !== null && <img className="ek-kucuk" src={x.onizleme} alt="" />}
                <span className="ek-ad" title={x.ad}>{x.ad}</span>
                <span className="ek-boyut">{boyutMetni(x.boyut)}</span>
                {(x.durum === 'yukleniyor' || x.durum === 'bekliyor') && (
                  <progress value={x.ilerleme} max={1} aria-label={`${x.ad} yükleniyor`} />
                )}
                {x.durum === 'hata' && <span role="status">{x.hata}</span>}
                <button type="button" aria-label={`${x.ad} görselini kaldır`} onClick={() => ek.kaldir(x.anahtar)}>×</button>
              </li>
            ))}
          </ul>
          <p className="ek-bilgi">Görseller redakte edilemez; hassas bilgi içermediğinden emin ol.</p>
          {hatali && <p className="ek-bilgi">Hatalı görseli kaldırmadan görev verilemez.</p>}
        </>
      )}
    </div>
  );
}
