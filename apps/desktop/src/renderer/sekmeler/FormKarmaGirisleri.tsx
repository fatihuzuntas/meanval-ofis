// Form yolu: çok parçalı alan girişleri (hizmet satırları, alan adı, Coolify hedefi, proje). Model gerekmez.
import { useEffect, useState } from 'react';
import { OrtamYenileSonucuSemasi, type CoolifyPaneli } from '@ofis/contracts';
import { useOfis } from '../durum/baglam.js';
import {
  bosHizmetSatiri, HIZMET_TURLERI, HIZMET_TURU_ETIKETLERI, type AltAlanlar, type HizmetSatiri, type HizmetTuru,
} from './formKarma.js';

const PARA_BIRIMLERI = ['TRY', 'USD', 'EUR'] as const;
/** Yeni projeler her zaman bu kuruma yazılır; host yalnız bu kurumun panelini kabul eder. */
const PROJE_KURUMU = 'meanval';

interface HizmetProps {
  kimlik: string;
  satirlar: readonly HizmetSatiri[];
  degistir(v: readonly HizmetSatiri[]): void;
}

export function HizmetGirisi({ kimlik, satirlar, degistir }: HizmetProps) {
  const liste = satirlar.length === 0 ? [bosHizmetSatiri()] : satirlar;
  const guncelle = (i: number, ek: Partial<HizmetSatiri>) => degistir(liste.map((s, j) => (j === i ? { ...s, ...ek } : s)));
  return (
    <div className="hizmet-satirlari">
      {liste.map((s, i) => {
        const no = `${i + 1}. hizmet`;
        return (
          <div key={i} className="satir-dugmeler" role="group" aria-label={no}>
            <select id={i === 0 ? kimlik : undefined} aria-label={`${no} türü`} value={s.tur}
              onChange={(e) => guncelle(i, { tur: e.target.value as HizmetTuru })}>
              {HIZMET_TURLERI.map((t) => <option key={t} value={t}>{HIZMET_TURU_ETIKETLERI[t]}</option>)}
            </select>
            <input aria-label={`${no} etiketi`} value={s.etiket} placeholder="ör. Alan adı yenileme" onChange={(e) => guncelle(i, { etiket: e.target.value })} />
            <input aria-label={`${no} tutarı`} inputMode="decimal" value={s.tutar} placeholder="Tutar (boş olabilir)" onChange={(e) => guncelle(i, { tutar: e.target.value })} />
            <select aria-label={`${no} para birimi`} value={s.paraBirimi} onChange={(e) => guncelle(i, { paraBirimi: e.target.value })}>
              {PARA_BIRIMLERI.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <input aria-label={`${no} dönem sonu`} type="date" value={s.bitis} onChange={(e) => guncelle(i, { bitis: e.target.value })} />
            {liste.length > 1 && (
              <button type="button" className="ikincil kucuk" onClick={() => degistir(liste.filter((_, j) => j !== i))}>{`${no} satırını sil`}</button>
            )}
          </div>
        );
      })}
      <button type="button" className="ikincil kucuk" onClick={() => degistir([...liste, bosHizmetSatiri()])}>Satır ekle</button>
      <small className="ipucu">Dönem sonu zorunlu (kayıt için gerekir); tutar boşsa yalnız hizmet kaydedilir.</small>
    </div>
  );
}

export interface AltAlanTanimi {
  ad: string;
  etiket: string;
  tur?: 'metin' | 'tarih';
  ipucu?: string;
}

export const DOMAIN_ALT_ALANLARI: readonly AltAlanTanimi[] = [
  { ad: 'alanAdi', etiket: 'Alan adı', ipucu: 'ör. ornek.com' },
  { ad: 'registrar', etiket: 'Kayıt firması (isteğe bağlı)' },
  { ad: 'bitis', etiket: 'Bitiş (isteğe bağlı)', tur: 'tarih' },
];

export const PROJE_ALT_ALANLARI: readonly AltAlanTanimi[] = [
  { ad: 'projeAdi', etiket: 'Proje adı' },
  { ad: 'yerelKlasor', etiket: 'Yerel klasör (isteğe bağlı)' },
  { ad: 'repo', etiket: 'Depo (isteğe bağlı)' },
];

interface AltAlanProps {
  kimlik: string;
  alanlar: readonly AltAlanTanimi[];
  deger: AltAlanlar;
  degistir(v: AltAlanlar): void;
  /** Proje: geçici/aktif seçimi. */
  durumSecimi?: boolean;
}

export function AltAlanGirisi({ kimlik, alanlar, deger, degistir, durumSecimi = false }: AltAlanProps) {
  return (
    <div className="alt-alanlar">
      {alanlar.map((a, i) => (
        <input key={a.ad} id={i === 0 ? kimlik : undefined} aria-label={a.etiket} type={a.tur === 'tarih' ? 'date' : 'text'}
          value={deger[a.ad] ?? ''} placeholder={a.ipucu ?? a.etiket} onChange={(e) => degistir({ ...deger, [a.ad]: e.target.value })} />
      ))}
      {durumSecimi && (
        <select aria-label="Proje durumu" value={deger.durum ?? ''} onChange={(e) => degistir({ ...deger, durum: e.target.value })}>
          <option value="">Geçici (14 gün)</option>
          <option value="aktif">Aktif</option>
        </select>
      )}
    </div>
  );
}

type PanelDurumu = { tur: 'yukleniyor' } | { tur: 'hazir'; paneller: readonly CoolifyPaneli[] } | { tur: 'yok' };

/** Yapılandırmadaki Meanval Coolify panelleri; kayıt modunda ya da panel yoksa yalnız hedef notu. */
export function CoolifyGirisi({ kimlik, deger, degistir }: { kimlik: string; deger: AltAlanlar; degistir(v: AltAlanlar): void }) {
  const { istemci, kayitModu } = useOfis();
  const [durum, setDurum] = useState<PanelDurumu>(kayitModu ? { tur: 'yok' } : { tur: 'yukleniyor' });
  useEffect(() => {
    if (kayitModu) return undefined;
    let canli = true;
    void istemci.cagir('ortam.yenile', { kurumId: PROJE_KURUMU }, OrtamYenileSonucuSemasi).then((s) => {
      if (!canli) return;
      const paneller = s?.ok === true ? s.veri.coolify.filter((p) => p.kurumId === PROJE_KURUMU) : [];
      setDurum(paneller.length > 0 ? { tur: 'hazir', paneller } : { tur: 'yok' });
    });
    return () => { canli = false; };
  }, [istemci, kayitModu]);

  const panel = durum.tur === 'hazir' ? durum.paneller.find((p) => p.panelId === deger.panelId) : undefined;
  const not = (
    <input id={durum.tur === 'hazir' ? undefined : kimlik} aria-label="Hedef notu" value={deger.hedefNotu ?? ''}
      placeholder="Hedef notu (ör. ana panel, yeni uygulama)" onChange={(e) => degistir({ ...deger, hedefNotu: e.target.value })} />
  );
  return (
    <div className="alt-alanlar">
      {durum.tur === 'yukleniyor' && <small className="ipucu">Coolify panelleri yükleniyor…</small>}
      {durum.tur === 'hazir' && (
        <>
          <select id={kimlik} aria-label="Coolify paneli" value={deger.panelId ?? ''}
            onChange={(e) => degistir({ ...deger, panelId: e.target.value, applicationUuid: '' })}>
            <option value="">Panel seçin</option>
            {durum.paneller.map((p) => <option key={p.panelId} value={p.panelId}>{p.panelId}</option>)}
          </select>
          {panel !== undefined && panel.uygulamalar.length > 0 && (
            <select aria-label="Coolify uygulaması" value={deger.applicationUuid ?? ''}
              onChange={(e) => degistir({ ...deger, applicationUuid: e.target.value })}>
              <option value="">Uygulama (isteğe bağlı)</option>
              {panel.uygulamalar.map((u) => <option key={u.uuid} value={u.uuid}>{u.ad ?? u.uuid}</option>)}
            </select>
          )}
        </>
      )}
      {not}
      {durum.tur === 'yok' && (
        <small className="ipucu">
          {kayitModu ? 'Kayıt modunda panel listesi gösterilmez; hedefi not olarak yazın.' : 'Yapılandırmada Coolify paneli bulunamadı; hedefi not olarak yazın.'}
        </small>
      )}
    </div>
  );
}
