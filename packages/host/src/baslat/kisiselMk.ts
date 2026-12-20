// Takvim, notlar ve kişisel finans aynı etkin kasa ve onaylı yapılandırmayı kullanır.
// Kişisel finans yalnız yerel rapordur; sağlayıcı koşusu kurulmaz (öneri 2).
import { constants, accessSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact, type MacTeslimDurumu, type OfisYaml } from '@ofis/contracts';
import type { RuntimeBinleri } from '../adapters/ortak/saglayiciTipi.js';
import { FetchSarmal, type FetchSarmalSecenekleri } from '../ag/fetchSarmal.js';
import type { MacKanali } from '../bildirim/macKanali.js';
import { GoogleApi } from '../google/api.js';
import { GOOGLE_AG_HEDEFLERI, GoogleOAuth, type GoogleOAuthSecenekleri } from '../google/oauth.js';
import { KeychainGoogleSirDeposu, type GoogleSirDeposu } from '../google/sirDeposu.js';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import { ilanMetotlariKaydet } from '../kisisel/ilan/rpc.js';
import { ilanServisiKur, type IlanTerminali } from '../kisisel/ilan/servis.js';
import { kfinansMetotlariKaydet } from '../kisisel/kfinans/rpc.js';
import { kfinansServisiKur } from '../kisisel/kfinans/servis.js';
import type { AtamaGoreviniBul, GorevOlusturucu } from '../kisisel/notlar/ata.js';
import { notBildirimleriKur } from '../kisisel/notlar/bildirim.js';
import { notlarMetotlariKaydet } from '../kisisel/notlar/rpc.js';
import { notlarServisiKur } from '../kisisel/notlar/servis.js';
import { eventKitCalistiriciKur, type EventKitCalistirici } from '../kisisel/takvim/eventkit.js';
import { takvimMetotlariKaydet } from '../kisisel/takvim/rpc.js';
import { takvimServisiKur } from '../kisisel/takvim/servis.js';
import type { OlayYazici } from '../olayYazici.js';
import type { OfisYollari } from '../yollar.js';
import { iptalliAg } from './izlenen.js';
import type { KasaTutucu } from './kisisel.js';

export interface KisiselMkKurulumu {
  sunucu: IpcSunucusu;
  kasa: Pick<KasaTutucu, 'al'>;
  yollar: Pick<OfisYollari, 'gelistirme'>;
  etkin: () => OfisYaml | null;
  gorevOlustur: () => GorevOlusturucu | undefined;
  /** Not atama talebinin görevini bulur (açılış uzlaştırması, gorevKoprusu). */
  gorevBul?: AtamaGoreviniBul;
  macKanali: MacKanali;
  /** Mac bildirim politikasının güncel kabulü (verilmezse not bildirimi gönderilmez). */
  macPolitikasiIzinli?: () => boolean;
  ag?: FetchSarmal;
  agSecenekleri?: Pick<FetchSarmalSecenekleri, 'fetchFn' | 'cozumleFn'>;
  runtime?: RuntimeBinleri | null;
  eventKit?: EventKitCalistirici;
  googleSirlar?: GoogleSirDeposu;
  googleLoopback?: GoogleOAuthSecenekleri['loopback'];
  saat?: () => number;
  log?: (s: string) => void;
  /** Not kalıcı yazımı sonrası (mobil push planı). */
  notDegisti?: () => void;
  /** `ilan.guncellendi` olayı (yalnız sayılar); verilmezse olay yazılmaz. */
  yazici?: Pick<OlayYazici, 'yaz'>;
}

function eventKitYoluBul(k: KisiselMkKurulumu): string | undefined {
  if (process.platform !== 'darwin') return undefined;
  const girisDizini = process.argv[1] === undefined ? undefined : resolve(process.argv[1], '..');
  const adaylar = [k.runtime?.binler['ofis-mac'], girisDizini && resolve(girisDizini, 'ofis-mac'),
    fileURLToPath(new URL('../../../../tools/ofis-mac/.build/release/ofis-mac', import.meta.url))];
  for (const yol of adaylar) {
    if (!yol || !isAbsolute(yol)) continue;
    try {
      accessSync(yol, constants.X_OK);
      return yol;
    } catch {
      // Yardımcı derlenmemiş olabilir.
    }
  }
  return undefined;
}

/**
 * D9 kisiselMk.ts:99: vadesi gelen notun Mac bildirimi. Yük nötrdür (`hatirlatma`); not metni `ad`
 * olarak verilir ve MacKanali'nın ad kapısından yalnız açık ayarla geçer. Kayıt modunda kanal itmez.
 */
export function notMacGondericisi(mac: Pick<MacKanali, 'gonder'>) {
  return (yuk: { outboxId: string; metin: string }, gecerlilikBitisi: number): MacTeslimDurumu => {
    const ad = yuk.metin.replace(/\s+/g, ' ').trim().slice(0, 120);
    return mac.gonder({
      outboxId: yuk.outboxId, tur: 'hatirlatma', ...(ad === '' ? {} : { ad }), eylemler: [],
    }, gecerlilikBitisi);
  };
}

function kisiselMkKur(k: KisiselMkKurulumu) {
  const saat = k.saat ?? Date.now;
  const ayar = () => k.etkin()?.kisisel;
  const acikKasa = () => {
    const kasa = k.kasa.al();
    return kasa?.durum === 'acik' ? kasa : null;
  };
  const eventKitYolu = k.eventKit === undefined ? eventKitYoluBul(k) : undefined;
  const eventKit = k.eventKit ?? (eventKitYolu === undefined ? undefined : eventKitCalistiriciKur(eventKitYolu));
  const agIptali = new AbortController();
  const ag = iptalliAg(k.ag ?? new FetchSarmal({ ...k.agSecenekleri, hedefler: GOOGLE_AG_HEDEFLERI,
    varsayilanTelegram: false, loopbackIzinli: false }), agIptali.signal);
  const sirlar = k.googleSirlar ?? new KeychainGoogleSirDeposu({ gelistirme: k.yollar.gelistirme });
  const istemciId = () => ayar()?.takvim?.etkin === true ? ayar()?.takvim?.googleIstemciId : undefined;
  const oauth = new GoogleOAuth({ ag, sirlar, istemciId, simdi: saat,
    ...(k.googleLoopback === undefined ? {} : { loopback: k.googleLoopback }) });
  const google = { oauth, sirlar, api: new GoogleApi(ag, oauth) };
  const takvim = takvimServisiKur({
    kasa: () => acikKasa()?.takvim() ?? null, ayar: () => ayar()?.takvim, google,
    macAcikMi: () => k.macKanali.bagliMi, simdi: saat,
    ...(eventKit === undefined ? {} : { eventKit }), ...(k.log === undefined ? {} : { log: k.log }),
  });
  const notKasasi = () => acikKasa()?.notlar() ?? null;
  const hariciGorevler = () => {
    if (!takvim.etkinMi()) return [];
    const { kaynaklar, gorevler } = takvim.liste();
    const baslikIzinliler = new Set(kaynaklar.filter(k => k.telegramGorunumu === 'baslik').map(k => k.id));
    // Google'da bugün tamamlananlar notlar/Telegram görünümüne açık iş olarak girmez.
    return gorevler.filter(g => !g.tamamlandi).map(g => ({ ...g, telegramBaslik: baslikIzinliler.has(g.kaynakId) }));
  };
  const notlar = notlarServisiKur({ kasa: notKasasi, ayar: () => ayar()?.notlar,
    harici: hariciGorevler, gorevOlustur: k.gorevOlustur, ...(k.gorevBul === undefined ? {} : { gorevBul: k.gorevBul }),
    simdi: saat, ...(k.notDegisti === undefined ? {} : { degisti: k.notDegisti }) });
  const macIzinli = k.macPolitikasiIzinli;
  const notBildirimleri = notBildirimleriKur({ kasa: notKasasi, servis: notlar, mac: k.macKanali,
    kayitModu: () => k.sunucu.kayitModu.acik,
    ...(macIzinli === undefined ? {} : { politikaIzinli: macIzinli, notuGonder: notMacGondericisi(k.macKanali) }),
  });
  const finansKasasi = () => {
    if (ayar()?.finans?.etkin !== true) throw new IpcHatasi('finans_kapali', 'Kişisel finans kapalı');
    const kasa = acikKasa();
    if (kasa === null) throw new IpcHatasi('kasa_kilitli', 'Kişisel finans kasası kilitli');
    return kasa.kfinans();
  };
  const servis = kfinansServisiKur(finansKasasi);
  const yazici = k.yazici;
  const ilan = ilanServisiKur({
    kasa: () => acikKasa()?.ilan() ?? null, ayar: () => ayar()?.ilan, hesaplar: () => k.etkin()?.hesaplar ?? [],
    kayitModu: () => k.sunucu.kayitModu.acik, simdi: saat,
    ...(yazici === undefined ? {} : { olay: (o) => yazici.yaz(o) }), ...(k.log === undefined ? {} : { log: k.log }),
  });
  takvimMetotlariKaydet(k.sunucu, takvim);
  notlarMetotlariKaydet(k.sunucu, notlar);
  kfinansMetotlariKaydet(k.sunucu, { servis });
  ilanMetotlariKaydet(k.sunucu, ilan);

  let sonIstemci = istemciId();
  return {
    // Meanval Cep Bugün paketi aynı servisleri okur (mobil-uygulama §5).
    notlar,
    takvim,
    async tik(simdi: number) {
      try { notBildirimleri.tik(simdi); } catch { k.log?.('not bildirimi tiki başarısız'); }
      await takvim.tik(simdi);
      try { await ilan.tik(simdi); } catch { k.log?.('ilan tiki başarısız'); }
    },
    /** Terminal katmanı kişisel modüllerden sonra kurulur; iş taraması onu geç bağlar. */
    ilanBagla(t: IlanTerminali) {
      ilan.bagla(t);
    },
    ayarDegisti() {
      const yeniIstemci = istemciId();
      if (sonIstemci !== yeniIstemci) oauth.kapat();
      sonIstemci = yeniIstemci;
    },
    ozetBloglari(gun: string, kayitModu: boolean): string[] {
      // Bir modülün hatası (kilitli kasa vb.) diğerinin bloğunu düşürmez.
      const guvenli = (f: () => string | null): string | null => { try { return f(); } catch { return null; } };
      return [guvenli(() => takvim.ozetBlogu(gun, kayitModu)), guvenli(() => notlar.ozetBlogu(gun, kayitModu))]
        .flatMap(blok => blok === null ? [] : [redact(blok)]);
    },
    async kapat() {
      notBildirimleri.kapat();
      agIptali.abort();
      await takvim.kapat();
    },
  };
}

export type KisiselMkKatmani = ReturnType<typeof kisiselMkKur>;

export function kisiselMkKaydet(k: KisiselMkKurulumu): ReturnType<typeof kisiselMkKur>;
export function kisiselMkKaydet(k: Pick<KisiselMkKurulumu, 'sunucu'>): ReturnType<typeof kisiselMkKur> | null;
export function kisiselMkKaydet(k: KisiselMkKurulumu | Pick<KisiselMkKurulumu, 'sunucu'>) {
  if ('kasa' in k) return kisiselMkKur(k);
  takvimMetotlariKaydet(k.sunucu, null);
  notlarMetotlariKaydet(k.sunucu, null);
  ilanMetotlariKaydet(k.sunucu, null);
  const kasaAl = (): never => { throw new IpcHatasi('kasa_kilitli', 'Kişisel finans kasası bağlı değil'); };
  kfinansMetotlariKaydet(k.sunucu, { servis: kfinansServisiKur(kasaAl) });
  return null;
}
