// "Kayıt düzeltme" kartı gövdesi: müşteri başına tek kart; ilişki, hizmet güncellemeleri ve yeni hizmetler özetlenir.
import { hizmetTuruEtiketi, type EksikHizmetDegisikligi, type KayitDuzeltmeVerisi, type YeniHizmet } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { MUSTERI_DURUMU_ETIKETLERI } from '../musteriler/eksikler/eksikMantik.js';
import { HESAP_SAHIBI_ETIKETLERI, iliskiEtiketi, ODEYEN_ETIKETLERI, YANSITMA_ETIKETLERI } from '../musteriler/musteriGosterim.js';

/** Para birimi bilinmiyorsa TRY varsayılmaz; sayı birimsiz gösterilir. */
const tutarMetni = (kurus: number, para: string | undefined): string =>
  para === undefined ? (kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : paraMetni(kurus, para);

/** Güncellemede değişen alanlar, okunur kısa metinlerle. */
export function degisiklikMetinleri(s: EksikHizmetDegisikligi): string[] {
  const m: string[] = [];
  if (s.tanimlayici !== undefined) m.push(`Tanımlayıcı: ${s.tanimlayici}`);
  if (s.saglayici !== undefined) m.push(`Sağlayıcı: ${s.saglayici ?? '—'}`);
  if (s.tutarKurus !== undefined) m.push(`Tutar: ${s.tutarKurus === null ? '—' : tutarMetni(s.tutarKurus, s.paraBirimi)}`);
  else if (s.paraBirimi !== undefined) m.push(`Para birimi: ${s.paraBirimi}`);
  if (s.donemBaslangic !== undefined) m.push(`Dönem başlangıcı: ${s.donemBaslangic === null ? '—' : tarihMetni(s.donemBaslangic)}`);
  if (s.hesapSahibi !== undefined) m.push(`Hesap sahibi: ${HESAP_SAHIBI_ETIKETLERI[s.hesapSahibi]}`);
  if (s.odeyen !== undefined) m.push(`Ödeyen: ${ODEYEN_ETIKETLERI[s.odeyen]}`);
  if (s.yansitma !== undefined) m.push(`Yansıtma: ${YANSITMA_ETIKETLERI[s.yansitma]}`);
  if (s.aktif !== undefined) m.push(s.aktif ? 'Etkin' : 'Pasife alınacak');
  return m;
}

/** Güncelleme satırının adı: girilen tanımlayıcı, yoksa hizmet kimliğinin kısa hali (kartta başka ad yok). */
export const guncellemeAdi = (g: { hizmetId: string; set: EksikHizmetDegisikligi }): string => g.set.tanimlayici ?? `Hizmet ${g.hizmetId.slice(0, 8)}`;

/** Yeni hizmet satırı özeti. */
export function yeniHizmetMetni(h: YeniHizmet): string {
  const ad = [hizmetTuruEtiketi(h.tur), h.tanimlayici ?? h.etiket].filter((x): x is string => x !== null && x !== '').join(' · ');
  const tutar = h.tutarKurus === null ? 'tutar yok' : paraMetni(h.tutarKurus, h.paraBirimi);
  return `${ad} · ${tarihMetni(h.donemBitis)} bitiş · ${tutar} · ${HESAP_SAHIBI_ETIKETLERI[h.hesapSahibi]}/${ODEYEN_ETIKETLERI[h.odeyen]}/${YANSITMA_ETIKETLERI[h.yansitma]}`;
}

export function KayitKartGovdesi({ veri }: { veri: KayitDuzeltmeVerisi }) {
  const m = veri.musteri;
  return (
    <div className="kayit-kart">
      <p>
        {m.mod === 'yeni' ? `Yeni müşteri: ${m.ad}${m.sirket === null ? '' : ` (${m.sirket})`} · ${m.slug} · ${iliskiEtiketi(m.iliski)}`
          : ['Mevcut müşteri', ...(m.iliski === undefined ? [] : [`İlişki: ${iliskiEtiketi(m.iliski)}`]), ...(m.durum === undefined ? [] : [`Durum: ${MUSTERI_DURUMU_ETIKETLERI[m.durum]}`])].join(' · ')}
      </p>
      {veri.guncellemeler.length > 0 && (
        <>
          <p className="t-meta">{veri.guncellemeler.length} hizmet güncellenecek</p>
          <ul>{veri.guncellemeler.map((g) => <li key={g.hizmetId}>{guncellemeAdi(g)}: {degisiklikMetinleri(g.set).join(' · ')}</li>)}</ul>
        </>
      )}
      {veri.yeniHizmetler.length > 0 && (
        <>
          <p className="t-meta">{veri.yeniHizmetler.length} yeni hizmet</p>
          <ul>{veri.yeniHizmetler.map((h, i) => <li key={`${h.tur}-${h.tanimlayici ?? i}-${i}`}>{yeniHizmetMetni(h)}</li>)}</ul>
        </>
      )}
    </div>
  );
}
