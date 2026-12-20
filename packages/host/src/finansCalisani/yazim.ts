// Finans çalışanının yazım hattı: kart aç → (yalnız doğrudan yazımda) önizle → onay satırına koşu/görev damgası →
// uygula. Doğrudan yazım: UI'dan açılmış görev, `tam` erişim ve hedef kaydın müşterisi bu koşuda `musteri_detay` ile
// okunmuş olmalı; değilse yalnız kart açılır ve istenen eylem kartın kanıt özetine yazılır. Koşu başına en çok 40 yazım.
// Kayıt modu ve koşu durumu her gönderimden hemen önce yeniden denetlenir. Showcase'e giden iş tek kuyruktan.
import type { OneriGirdisi } from '@ofis/contracts';
import { IpcHatasi } from '../ipc/tipler.js';
import type { YazimKuyrugu } from './hiz.js';
import { FinansHatasi, type FinansKosu, type FinansServisleri, type KartOzeti } from './tipler.js';

/** Kullanıcının kararı (27 Kas): çalışan ilk günden kendisi yazar; silme ve toplu işlem yine kalkan kartına düşer. */
export const FINANS_DOGRUDAN_YAZIM = true;
export const KOSU_YAZIM_TAVANI = 40;

export type YazimDurumu = 'uygulandi' | 'kart_acildi' | 'kart_acilmadi' | 'bekleyen_makbuz' | 'hata';

export interface YazimSonucu {
  oneriId: number;
  durum: YazimDurumu;
  hata?: string;
  mesaj?: string;
}

/**
 * Yazımın müşteri kapsamı: `musteriId` modelin girdisi, `hedefMusteri` hedef kaydın yansımadaki müşterisi. Uyuşmazsa
 * yazım reddedilir; `musteriId` null (yeni müşteri) ise yalnız kart. `null` kapsam: insan onaylı toplu işlem.
 */
export interface YazimKapsami {
  musteriId: string | null;
  hedefMusteri: string | null;
}

export interface YazimSecenekleri {
  girdi?: OneriGirdisi;
  kapsam: YazimKapsami | null;
  /** false: tavandan düşmez (toplu işlemin kalemleri; toplu işlem bir kez düşer). */
  say?: boolean;
  /** Gönderimden hemen önce kuyrukta çalışır; atarsa yazım yapılmaz. */
  onKosul?: () => void;
}

function sonucCevir(kart: KartOzeti): YazimSonucu {
  if (kart.durum === 'uygulandi') return { oneriId: kart.id, durum: 'uygulandi' };
  if (kart.bekleyenMakbuz || kart.durum === 'uygulaniyor') return { oneriId: kart.id, durum: 'bekleyen_makbuz' };
  return { oneriId: kart.id, durum: 'hata', hata: kart.hata ?? 'uygulanamadi', mesaj: 'Kart uygulanmadı; Onay kutusunda açık' };
}

export class FinansYazici {
  constructor(
    private readonly s: FinansServisleri,
    private readonly kosu: FinansKosu,
    private readonly kuyruk: YazimKuyrugu,
  ) {}

  /** Salt okuma, kayıt modu ve yazım tavanı; tavan dolduysa kart da açılmaz. */
  hakAl(say = true): void {
    if (!this.kosu.yazabilir) throw new FinansHatasi('salt_okunur', 'Bu koşu salt okunur; yazım yapılamaz');
    this.#gonderimDenetle();
    if (!say) return;
    if (this.kosu.yazimSayisi >= KOSU_YAZIM_TAVANI) {
      throw new FinansHatasi('yazim_tavani', `Bu koşuda en çok ${KOSU_YAZIM_TAVANI} yazım yapılabilir; yeni görev aç`);
    }
    this.kosu.yazimSayisi += 1;
  }

  #gonderimDenetle(): void {
    if (this.kosu.kayitModuAcik()) throw new FinansHatasi('kayit_modu', 'Kayıt modunda finans yazımı yapılamaz');
    if (!this.kosu.surer()) throw new FinansHatasi('kosu_bitti', 'Koşu bitti; yazım yapılmadı');
    if (!this.s.hedefGecerli()) throw new FinansHatasi('hedef_degisti', 'Showcase bağı değişti; yansıma eşitlenmeli');
  }

  /** Kapsam doğrudan yazıma izin veriyor mu; hedef başka müşterinin kaydıysa yazım reddedilir. */
  dogrudanMi(kapsam: YazimKapsami | null): boolean {
    if (!this.kosu.dogrudan) return false;
    if (kapsam === null) return true;
    if (kapsam.musteriId === null || kapsam.hedefMusteri === null) return false;
    if (kapsam.hedefMusteri !== kapsam.musteriId) throw new FinansHatasi('musteri_uyusmuyor', 'Kayıt bu müşteriye ait değil');
    return this.kosu.okunanMusteriler.has(kapsam.musteriId);
  }

  /** Yansıma güncel değilse yazımdan önce eşitlenir (bakım ve fatura önizlemesi güncel kesit ister). */
  async #tazele(): Promise<void> {
    if (this.s.musteri.yansimaGuncelMi()) return;
    await this.s.musteri.esitleTaze().catch(() => undefined);
  }

  /** Kartı `ac` ile açar; doğrudan yazımda aynı girdiyle uygular, değilse kart istenen eylemle onay bekler. */
  async yaz(ac: () => number | Promise<number>, sec: YazimSecenekleri): Promise<YazimSonucu> {
    this.hakAl(sec.say !== false);
    const dogrudan = this.dogrudanMi(sec.kapsam);
    await this.#tazele();
    const oneriId = await ac();
    if (!dogrudan) {
      this.niyetYaz(oneriId, sec.girdi);
      return { oneriId, durum: 'kart_acildi' };
    }
    return this.#uygula(oneriId, sec);
  }

  /** Yalnız kart yolunda istenen eylem kartın kanıt özetine eklenir (Kullanıcı kartta görür). */
  niyetYaz(oneriId: number, girdi?: OneriGirdisi): void {
    const not = girdi === undefined ? 'kartı olduğu gibi onayla' : JSON.stringify(girdi);
    this.s.db.run(`UPDATE musteri_oneri SET kanit_ozeti = substr(kanit_ozeti || ' · Finans çalışanı önerisi: ' || ?, 1, 500),
      guncelleme_at = ? WHERE id = ?`, not, this.s.saat(), oneriId);
  }

  /**
   * Alacağa "fatura gerekmez": fatura kartı (`fatura.kartAc`) üzerinden. Varsayılanla muaf alacakta kart açmak yerel
   * "fatura gerekli" işareti yazar: yazım uygulanırsa önceki işaret geri konur; uygulanmazsa işaret ve elle açılış geri
   * alınır, kart geçersizlenir (yanıltıcı fatura taslağı kalmaz).
   */
  async faturaGerekmez(odemeId: string, gerekce: string, kapsam: YazimKapsami | null, say = true): Promise<YazimSonucu> {
    const fatura = this.s.fatura();
    if (fatura === null) throw new FinansHatasi('yansima_eski', 'Fatura servisi hazır değil');
    const isaret = (): boolean | null => fatura.depo.gerekliIsaretler().get(odemeId) ?? null;
    const once = isaret();
    let degisti = false;
    const sonuc = await this.yaz(() => {
      const id = fatura.kartAc(odemeId).oneriId;
      degisti = isaret() !== once;
      return id;
    }, { girdi: { eylem: 'showcase_fatura_gerekmez', gerekce }, kapsam, say });
    if (!degisti || sonuc.durum === 'bekleyen_makbuz') return sonuc;
    fatura.depo.gerekliYaz(odemeId, once, this.s.saat());
    if (sonuc.durum === 'uygulandi') return sonuc;
    fatura.depo.elleSil(odemeId);
    this.s.db.run(`UPDATE musteri_oneri SET durum = 'gecersiz', approval_id = NULL, guncelleme_at = ?
      WHERE id = ? AND durum IN ('acik', 'onay_bekliyor')`, this.s.saat(), sonuc.oneriId);
    return sonuc.durum === 'kart_acildi'
      ? { oneriId: sonuc.oneriId, durum: 'kart_acilmadi', mesaj: 'Alacak varsayılanla zaten "fatura gerekmez"; Showcase işareti yalnız doğrudan yazımda' }
      : sonuc;
  }

  async #uygula(oneriId: number, sec: YazimSecenekleri): Promise<YazimSonucu> {
    const params = { oneriId, ...(sec.girdi === undefined ? {} : { girdi: sec.girdi }) };
    try {
      const kart = await this.kuyruk.sirala(async () => {
        await this.s.onizlemeOncesi?.(params).catch(() => undefined);
        this.#gonderimDenetle();
        sec.onKosul?.();
        const o = this.s.uygulayici.onizle(params);
        if (o.onayId !== null) this.#damgala(o.onayId);
        this.#gonderimDenetle();
        const r = await this.s.uygulayici.uygula({
          oneriId, ...(o.onayId === null ? {} : { onayId: o.onayId }), ...(o.hash === null ? {} : { hash: o.hash }),
        });
        try {
          this.s.uygulamaSonrasi?.(oneriId);
        } catch {
          // Yerel iz yazılamadıysa Showcase yazımı yine tamamdır.
        }
        return r.kart;
      }, () => this.kosu.surer());
      return sonucCevir(kart);
    } catch (hata) {
      if (hata instanceof IpcHatasi) return { oneriId, durum: 'hata', hata: hata.kod, mesaj: hata.message };
      throw hata;
    }
  }

  /** Onayı veren koşu ve görev: kart onayı kullanıcının tıklaması değil, finans çalışanının yazımıdır. */
  #damgala(onayId: string): void {
    this.s.db.run('UPDATE approval SET run_id = ?, task_id = ? WHERE id = ? AND run_id IS NULL',
      this.kosu.runId, this.kosu.gorevId, onayId);
  }
}
