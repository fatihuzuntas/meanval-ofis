// PWA girişi: eşleme parçası çizimden ÖNCE okunup adresten silinir; service worker kaydı; kök çizim.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { IdbDepo } from './cekirdek/idbDepo.js';
import { derinBagAl } from './cekirdek/derinBag.js';
import { EslemeHatasi, eslemeParcasiniAl } from './cekirdek/esleme.js';
import { tarayiciWebAuthn } from './cekirdek/kilit.js';
import { paylasimMetniniAl } from './cekirdek/paylasim.js';
import { tarayiciWsFabrikasi } from './cekirdek/roleIstemci.js';
import { tarayiciYuzeyi } from './bilesenler/CepBaglami.js';
import { Uygulama, type IlkEsleme, type UygulamaOrtami } from './Uygulama.js';

function ilkEslemeyiOku(): IlkEsleme {
  try {
    return { qr: eslemeParcasiniAl(location, history), hata: null };
  } catch (h) {
    return { qr: null, hata: h instanceof EslemeHatasi ? h.kod : 'gecersiz_baglanti' };
  }
}

async function baslat(): Promise<void> {
  const ilkEsleme = ilkEslemeyiOku();
  const paylasilan = paylasimMetniniAl(location, history);
  const derinBag = derinBagAl(location, history);
  const kok = document.getElementById('kok');
  if (kok === null) throw new Error('#kok bulunamadı');
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  }
  const depo = await IdbDepo.ac();
  const tarayici = tarayiciYuzeyi();
  const ortam: UygulamaOrtami = {
    depo,
    fetch: (u, i) => fetch(u, i),
    wsFabrikasi: tarayiciWsFabrikasi,
    zaman: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as number) },
    saat: () => Date.now(),
    kok: location.origin,
    swKaydi: tarayici.swKaydi,
    webauthn: tarayiciWebAuthn(),
    tarayici,
    gecmis: history,
  };
  createRoot(kok).render(
    <StrictMode>
      <Uygulama ortam={ortam} ilkEsleme={ilkEsleme} paylasilan={paylasilan} derinBag={derinBag} />
    </StrictMode>,
  );
}

void baslat();
