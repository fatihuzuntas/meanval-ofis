// Mac kanalı RPC kaydı (v4 §27.0): `bildirim.abone` ve `bildirim.macSonuc`. Yalnız `ui` rolü.
// Renderer ile main aynı soketi paylaşır: renderer'ı bu metotlardan desktop köprüsü
// (YALNIZ_MAIN_METOTLARI) keser. Host ayrıca yanıtı yalnız itilen bildirimin sunduğu eylemlerle
// kabul eder ve aynı kimliğe ikinci yanıtı reddeder (macKanali.sonucAl).
import {
  BildirimAboneSonucuSemasi,
  MacSonucParamsSemasi,
  MacSonucSonucuSemasi,
  type SonucSozlesmesi,
} from '@ofis/contracts';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import type { MacKanali } from './macKanali.js';

const ABONE_SONUCU: SonucSozlesmesi = { sema: BildirimAboneSonucuSemasi, adIcermez: true };
const MAC_SONUCU: SonucSozlesmesi = { sema: MacSonucSonucuSemasi, adIcermez: true };

export function bildirimMetotlariKaydet(sunucu: IpcSunucusu, kanal: MacKanali): void {
  // Abonelik bağlantıya bağlıdır; bağlantı kopunca kanal main'i kaybeder, yeni bağlantı yeniden abone olur.
  sunucu.metotKaydet(
    'bildirim.abone',
    (_params, baglam) => {
      if (baglam.rol !== 'ui') throw new IpcHatasi('yetkisiz', 'Bu rol bu metodu çağıramaz');
      kanal.abone(baglam);
      return { abone: true };
    },
    { roller: ['ui'], sonuc: ABONE_SONUCU },
  );

  sunucu.metotKaydet(
    'bildirim.macSonuc',
    (params, baglam) => {
      const p = MacSonucParamsSemasi.safeParse(params);
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      return kanal.sonucAl(baglam.baglantiNo, p.data);
    },
    { roller: ['ui'], sonuc: MAC_SONUCU },
  );
}
