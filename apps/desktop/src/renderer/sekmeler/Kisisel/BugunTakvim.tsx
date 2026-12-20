// Bugün ekranının takvim kartı (öneri 7, v4 §26.6): sıradaki etkinlik, tüm-gün kayıtları, vadesi gelen görevler
// ve verinin tazeliği. Yalnız host'un takvim önbelleğini okur (`takvim.liste`); izin istemez, yenileme başlatmaz.
// Kayıt modunda Kişisel sekmesi hiç kurulmadığından başlıklar DOM'a girmez.
import { useEffect, useState } from 'react';
import type { TakvimListeSonucu } from '@ofis/contracts';
import { zamanMetni } from '../../ortak/bicim.js';
import {
  bugunTakvimOzeti, gorevGunu, gorevleriSirala, gorevYazilabilirMi, izinGerekliMi, KASA_KILITLI, KASA_KILITLI_METNI, olaySaati,
  ROZET_METINLERI, TAKVIM_KAPALI_METNI, yazilabilirKaynaklar,
} from './takvimGosterim.js';
import { GorevEkle } from './GorevEkle.js';
import { GorevHataKutusu, GorevSatiri } from './GorevSatiri.js';
import { useGorevYazim } from './useGorevYazim.js';

const DAKIKA_MS = 60_000;
const SAAT_YOKLAMA_MS = 1_000;

/** Sıradaki etkinlik saat ilerledikçe değişir: sekme açıkken dakika sınırına hizalı yerel saat; host'a çağrı yok.
 *  Saniyelik yoklama yalnız dakika değişince durumu günceller (aynı dakikada yeniden çizim yok). */
export function useDakikalikSaat(aktif: boolean): number {
  const [simdi, setSimdi] = useState(() => Date.now());
  useEffect(() => {
    if (!aktif) return;
    setSimdi(Date.now());
    const t = setInterval(() => {
      const n = Date.now();
      setSimdi((o) => (Math.floor(o / DAKIKA_MS) === Math.floor(n / DAKIKA_MS) ? o : n));
    }, SAAT_YOKLAMA_MS);
    return () => clearInterval(t);
  }, [aktif]);
  return simdi;
}

function Tazelik({ v }: { v: TakvimListeSonucu }) {
  const izin = izinGerekliMi(v.mac?.takvim);
  return (
    <p className="ipucu" role="status" aria-label="Takvim verisinin tazeliği">
      {v.eski && <><span className="rozet sari">Eski</span>{' '}</>}
      {v.sonYenileme === null ? 'Takvim henüz okunmadı.' : `Son yenileme ${zamanMetni(v.sonYenileme)}.`}
      {izin && ' Mac Takvim izni gerekli; Takvim bölümünden verilebilir.'}
    </p>
  );
}

export interface BugunTakvimOzellikleri {
  readonly veri: TakvimListeSonucu | null;
  readonly hata: string | null;
  readonly hataKodu?: string | null;
  readonly simdi: number;
  takvimeGit(): void;
  /** Listeyi yeniden okur (görev yazımından sonra). */
  yenile?(): void;
}

export function BugunTakvim({ veri, hata, hataKodu = null, simdi, takvimeGit, yenile = () => undefined }: BugunTakvimOzellikleri) {
  const yazim = useGorevYazim(veri, yenile);
  const kapaliMetni = hataKodu === 'takvim_kapali' ? TAKVIM_KAPALI_METNI : hataKodu === KASA_KILITLI ? KASA_KILITLI_METNI : null;
  const kapali = kapaliMetni !== null;
  const goster = yazim.veri;
  const o = goster === null ? null : bugunTakvimOzeti(goster.olaylar, goster.gorevler, simdi);
  const yazilabilirKaynak = goster === null || kapali ? [] : yazilabilirKaynaklar(goster.kaynaklar);
  return (
    <section className="kart" aria-label="Bugünkü takvim">
      <div className="sekme-basligi">
        <h3>Takvim</h3>
        <button type="button" className="ikincil kucuk" onClick={takvimeGit}>Takvimi aç</button>
      </div>
      {kapali && <p role="status" className="ipucu">{kapaliMetni}</p>}
      {!kapali && hata !== null && <p role="alert" className="hata">{hata}</p>}
      {veri === null && hata === null && <p className="ipucu" role="status">Takvim yükleniyor…</p>}
      {veri !== null && o !== null && (
        <>
          {o.siradaki === null ? <p className="ipucu">Bugün başka saatli etkinlik yok.</p> : (
            <p aria-label="Sıradaki etkinlik">
              <strong>{o.suruyor ? 'Şimdi' : 'Sıradaki'}</strong> ·{' '}
              <time dateTime={new Date(o.siradaki.baslangic).toISOString()}>{olaySaati(o.siradaki)}</time> ·{' '}
              <span>{o.siradaki.baslik.deger}</span> <span className="rozet gri">{ROZET_METINLERI[o.siradaki.rozet]}</span>
              {o.siradakiCakisiyor && <> <span className="rozet sari">Çakışıyor</span></>}
              {o.kalan > 1 && <span className="ipucu"> · bugün {o.kalan - 1} etkinlik daha</span>}
            </p>
          )}
          {o.tumGun.length > 0 && (
            <>
              <h4>Tüm gün</h4>
              <ul aria-label="Tüm gün kayıtları">{o.tumGun.map((t, i) => (
                <li key={`${t.kaynakId}-${t.baslangic}-${i}`}>{t.baslik.deger} <span className="rozet gri">{ROZET_METINLERI[t.rozet]}</span></li>
              ))}</ul>
            </>
          )}
          {(o.gorevler.length > 0 || yazilabilirKaynak.length > 0) && (
            <>
              <h4>Vadesi gelen görevler</h4>
              <GorevHataKutusu yazim={yazim} git={takvimeGit} gitMetni="Takvimi aç" />
              <ul aria-label="Vadesi gelen görevler">{gorevleriSirala(o.gorevler).map((g) => (
                <GorevSatiri key={`${g.kaynakId}-${g.gorevId}`} g={g} yazim={yazim}
                  yazilabilir={gorevYazilabilirMi(g, goster!.kaynaklar)} gecikti={(gorevGunu(g) ?? o.gun) < o.gun} />
              ))}</ul>
              <GorevEkle kaynaklar={yazilabilirKaynak} yazim={yazim} />
            </>
          )}
          <Tazelik v={veri} />
        </>
      )}
    </section>
  );
}
