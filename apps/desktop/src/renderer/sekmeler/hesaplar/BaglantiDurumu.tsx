import type { HesapBaglantiNedeni, HesapBaglantiSonucu } from '@ofis/contracts';
import { zamanMetni } from '../../ortak/bicim.js';
import type { HesapSaglayicisi } from '../../ortak/SaglayiciLogosu.js';

const NEDENLER: Readonly<Record<HesapBaglantiNedeni, string>> = {
  ikili_yok: 'CLI bulunamadı.',
  dizin_yok: 'Hesap klasörü bulunamadı.',
  yanit_yok: 'CLI yanıt vermedi (zaman aşımı olabilir).',
};
const GIRIS_IPUCU: Readonly<Record<HesapSaglayicisi, string>> = {
  claude: 'Terminal’de claude auth login ile giriş yap.',
  codex: 'Terminal’de codex login ile giriş yap.',
  agy: 'Terminal’de agy açıp giriş yap.',
};

// claude/codex testi yalnız yerel CLI oturum durumudur (token okunmaz); sağlayıcı erişimi kota yoklamasında görülür.
const YEREL_OTURUM = 'Yerel CLI oturumu açık. Sağlayıcıya erişim Yokla ile denetlenir.';

/** Bağlantı sonucu; durum renkle birlikte metinle de verilir. */
export function BaglantiDurumu({ sonuc, testEdiliyor, saglayici, varsayilan }: {
  sonuc: HesapBaglantiSonucu | null;
  testEdiliyor: boolean;
  saglayici: HesapSaglayicisi;
  varsayilan: boolean;
}) {
  return (
    <span className="hesap-baglanti" aria-live="polite">
      {testEdiliyor ? <span className="ipucu">Test ediliyor…</span> : <>
        {sonuc === null && <span className="rozet gri">Bağlantı test edilmedi</span>}
        {sonuc?.durum === 'bagli' && <span className="rozet yesil">Bağlı</span>}
        {sonuc?.durum === 'bagli' && saglayici !== 'agy' && <small className="ipucu">{YEREL_OTURUM}</small>}
        {sonuc?.durum === 'bagliDegil' && <span className="rozet kirmizi">Bağlı değil</span>}
        {sonuc?.durum === 'denetlenemedi' && <span className="rozet sari">Denetlenemedi</span>}
        {sonuc?.durum === 'denetlenemedi' && sonuc.neden !== null && <small className="ipucu">{NEDENLER[sonuc.neden]}</small>}
        {sonuc?.durum === 'bagliDegil' && varsayilan && <small className="ipucu">{GIRIS_IPUCU[saglayici]}</small>}
        {sonuc !== null && <small className="ipucu">Son test {zamanMetni(sonuc.testZamani)}</small>}
      </>}
    </span>
  );
}
