// GitHub envanter senkronunun özeti: eksik senkronda neden ve çözüm önerisi (ham hata metni gösterilmez).
import type { EnvanterListeSonucu, SenkronHatasi, SenkronOzeti } from '@ofis/contracts';

const NEDEN: Record<SenkronHatasi['kod'], string> = {
  kimlik: 'GitHub oturumu bulunamadı ya da süresi doldu. Terminalde “gh auth login” komutunu çalıştırıp yeniden deneyin.',
  sso: 'Bazı kuruluşlar SSO yetkisi istiyor. Terminalde “gh auth refresh” ile kuruluşa yetki verin.',
  izin: 'Bazı depolara ya da kuruluşlara erişim izni yok.',
  kota: 'GitHub istek sınırına ulaşıldı; sınır sıfırlanınca yeniden denenecek.',
  ag: 'GitHub’a ulaşılamadı; ağ bağlantısını denetleyin.',
  gecersiz_yanit: 'GitHub beklenmeyen bir yanıt verdi.',
  bilinmeyen: 'GitHub senkronu bilinmeyen bir nedenle tamamlanamadı.',
};

export function SenkronDurumu({ kapsam, eksikSenkron, etiket, sonSenkron, gizli }: {
  kapsam: EnvanterListeSonucu['kapsamFarki'] | undefined;
  eksikSenkron: boolean;
  etiket: string | null;
  sonSenkron: SenkronOzeti | null;
  gizli: boolean;
}) {
  const nedenler = [...new Set((sonSenkron?.hatalar ?? []).map((h) => h.kod))];
  const baslik = etiket === null ? 'Eksik senkron' : etiket.charAt(0).toLocaleUpperCase('tr') + etiket.slice(1);
  return <>
    {kapsam && <p className="ipucu">
      GitHub{eksikSenkron && ' · son senkron eksik'} · {kapsam.tekilToplam} tekil depo · {kapsam.hamToplam} ham kayıt
      {' · '}{kapsam.ortusmeSayisi} örtüşme · {kapsam.forkToplam} fork
      {!gizli && kapsam.aciklama && <> · {kapsam.aciklama}</>}
    </p>}
    {eksikSenkron && <div className="uyari-kutusu" role="status">
      <strong>{baslik}</strong>
      {nedenler.length > 0 ? <ul>{nedenler.map((k) => <li key={k}>{NEDEN[k]}</li>)}</ul>
        : <p>Son senkron tamamlanamadı; liste eksik olabilir.</p>}
    </div>}
  </>;
}
