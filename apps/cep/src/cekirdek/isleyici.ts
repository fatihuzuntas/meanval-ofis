// Gelen Mac zarfı: aç (Mac Ed imzası, telefon X'i) → tekrar denetimi → durumu uygula → kalıcı yaz → teslim.
import {
  KIMLIK22_DESENI,
  MacYukSemasi,
  protokolHatasiMi,
  tekrarDenetle,
  tekrarKaydet,
  zarfAc,
  type MacYuk,
} from '@ofis/mobil-protokol';
import type { CepDepo } from './depo.js';
import { eskiKayitSay, macYukUygula, type DurumDeposu, type UygulamaSonucu } from './durum.js';
import type { GidenKutusu } from './gidenKutusu.js';
import { kaliciDilimYaz, type SifreliOnbellek } from './onbellek.js';
import type { TerminalEkranDeposu } from './terminalEkran.js';

export type IslemeSonucu =
  /** Uygulandı ve kalıcı yazıldı. */
  | { sonuc: 'uygulandi'; teslimId: string; tur: MacYuk['tur'] }
  /** Aynı id daha önce işlendi: yeniden uygulanmaz, teslim yine gönderilir. */
  | { sonuc: 'ayni'; teslimId: string }
  /** Geçersiz/yabancı/eski: atıldı. Kimliği okunabiliyorsa teslim edilir (rölede birikmesin). */
  | { sonuc: 'atildi'; neden: string; teslimId: string | null };

export type IsleyiciBagimliliklari = {
  depo: CepDepo;
  durum: DurumDeposu;
  onbellek: SifreliOnbellek;
  giden: GidenKutusu;
  saat: () => number;
  /** Canlı terminal ekranı (yalnız bellek). */
  ekran?: TerminalEkranDeposu;
};

function zarfIdOku(ham: unknown): string | null {
  if (typeof ham !== 'object' || ham === null || !('id' in ham)) return null;
  const id = (ham as { id: unknown }).id;
  return typeof id === 'string' && KIMLIK22_DESENI.test(id) ? id : null;
}

export class GelenIsleyici {
  private sira: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: IsleyiciBagimliliklari) {}

  /** Zarflar geliş sırasında, tek tek işlenir. */
  isle(ham: unknown): Promise<IslemeSonucu> {
    const sonuc = this.sira.then(
      () => this.isleTek(ham),
      () => this.isleTek(ham),
    );
    this.sira = sonuc.catch(() => undefined);
    return sonuc;
  }

  private async isleTek(ham: unknown): Promise<IslemeSonucu> {
    const id = zarfIdOku(ham);
    const [anahtarlar, esleme] = await Promise.all([this.d.depo.anahtarlarAl(), this.d.depo.eslemeAl()]);
    if (anahtarlar === null || esleme === null) return { sonuc: 'atildi', neden: 'eslenmedi', teslimId: null };
    const simdi = this.d.saat();
    let acilmis;
    try {
      acilmis = await zarfAc(ham, {
        aliciXGizli: anahtarlar.x.gizli,
        aliciXAcik: anahtarlar.x.acik,
        gonderenEdAcik: esleme.macE,
        simdi,
      });
    } catch (h) {
      return { sonuc: 'atildi', neden: protokolHatasiMi(h) ? h.kod : 'cozulemedi', teslimId: id };
    }
    const { baslik } = acilmis;
    if (baslik.yon !== 'mt' || baslik.alici !== esleme.cihazId) {
      return { sonuc: 'atildi', neden: 'yabanci_alici', teslimId: id };
    }
    // Tekrar denetimi burada: imzalı yük okunabilsin diye zarfAc'a depo verilmez.
    const tekrar = await tekrarDenetle(this.d.depo.tekrar, baslik);
    if (tekrar === 'ayni') return { sonuc: 'ayni', teslimId: baslik.id };
    const yuk = MacYukSemasi.parse(acilmis.yuk);
    if (tekrar === 'tekrar') {
      // Aynı sırayı başka kimlikle kullanan imzalı kayit.modu: Mac geri yüklendi; kurtarma uyarısına sayılır.
      if (yuk.tur === 'kayit.modu') this.d.durum.guncelle(eskiKayitSay);
      return { sonuc: 'atildi', neden: 'tekrar', teslimId: baslik.id };
    }
    if (yuk.tur === 'terminal.ekran') {
      await tekrarKaydet(this.d.depo.tekrar, baslik);
      const a = this.d.durum.anlik();
      // Kayıt modunda ya da eski modRev'li ekran gösterilmez.
      if (a.kayit.acik || yuk.modRev < a.modRev) return { sonuc: 'atildi', neden: 'eski_modrev', teslimId: baslik.id };
      this.d.ekran?.yaz(yuk);
      return { sonuc: 'uygulandi', teslimId: baslik.id, tur: yuk.tur };
    }
    const uygulanan = await this.uygula(yuk, simdi, baslik.zaman);
    await tekrarKaydet(this.d.depo.tekrar, baslik);
    if (!uygulanan) {
      // Yalnız bellekte sayılır; modRev, içerik ve önbellek değişmez.
      if (yuk.tur === 'kayit.modu') this.d.durum.guncelle(eskiKayitSay);
      return { sonuc: 'atildi', neden: 'eski_modrev', teslimId: baslik.id };
    }
    return { sonuc: 'uygulandi', teslimId: baslik.id, tur: yuk.tur };
  }

  /** Durumu günceller ve değişen dilimleri önbelleğe yazar; yazım bitmeden dönmez. */
  private async uygula(yuk: MacYuk, simdi: number, macZamani: number): Promise<boolean> {
    const kutu: { s: UygulamaSonucu; degismedi: boolean } = { s: null, degismedi: false };
    this.d.durum.guncelle((a) => {
      kutu.s = macYukUygula(a, yuk, simdi, macZamani);
      kutu.degismedi = kutu.s?.anlik === a;
      return kutu.s === null ? a : kutu.s.anlik;
    });
    const s = kutu.s;
    if (s === null) return false;
    if (s.hassasSil) await this.d.onbellek.hassasSil();
    if (s.hassasSil) this.d.ekran?.temizle();
    // Kaydı tutulmayan işlemin sonucu (ör. 2 sn'lik terminal ekranı isteği) hiçbir dilimi değiştirmez.
    const dilimler = yuk.tur === 'islem.sonuc' && kutu.degismedi ? [] : s.dilimler;
    for (const dilim of new Set(dilimler)) await kaliciDilimYaz(this.d.onbellek, s.anlik, dilim);
    if (yuk.tur === 'islem.sonuc') {
      await this.d.giden.sonucIsle(yuk.islemId, {
        durum: yuk.durum,
        ...(yuk.kod === undefined ? {} : { kod: yuk.kod }),
        ...(yuk.mesaj === undefined ? {} : { mesaj: yuk.mesaj }),
        ...(yuk.gorevId === undefined ? {} : { gorevId: yuk.gorevId }),
      });
    }
    return true;
  }
}
