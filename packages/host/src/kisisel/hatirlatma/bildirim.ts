import type {
  HatirlatmaDeneParams, HatirlatmaKanali, HatirlatmaKaydetParams, HatirlatmaListeSonucu, HatirlatmaYanitlaParams,
  OfisYaml,
} from '@ofis/contracts';
import type { MacKanali } from '../../bildirim/macKanali.js';
import type { KayitModu } from '../../cikis/kayitModu.js';
import type { Db } from '../../db.js';
import type { OlayYazici } from '../../olayYazici.js';
import type { KanalHedefi } from '../../outbox/calisan.js';
import type { OutboxDeposu, OutboxGirdisi, OutboxKaydi } from '../../outbox/depo.js';
import { aliciOzeti, type OutboxPolitikasi } from '../../outbox/politika.js';
import type { CallbackEylemOlayi, UyanisBosaltSonucu } from '../../telegram/gelenTipler.js';
import { TelegramApiHatasi, hatirlatmaMesajiOlustur, type TelegramIstemci } from '../../telegram/istemci.js';
import { ALDIM_TTL_MS, eylemJetonuUret } from '../../telegram/jeton.js';
import type { Tik } from '../../zamanlayici/tik.js';
import { KasaKilitli, type Kasa } from '../kasa.js';
import { cikisKapisi } from '../kapi.js';
import { HATIRLATMA_KONUSU, MAC_HATIRLATMA_ALICISI, hatirlatmaAnahtari, hatirlatmaIzDeposuKur, hatirlatmaJetonCozucuKur, hatirlatmaRevizyonu, macKanalHedefiKur, macKanalKaynagiBagla } from './depolar.js';
import { HatirlatmaHatasi, aldimBitisi, bekliyorMu, bildirimAni, eylemler, gecerlilikBitisi, type HatirlatmaOrnegi } from './durum.js';
import { sonraki, type PlanTakvimi } from './plan.js';
import { uyanisBosaltmayiKur } from './uyanis.js';

export { hatirlatmaMetotlariKaydet, macKanalHedefiKur } from './depolar.js';

const KANALLAR = ['mac', 'telegram'] as const;
const GECMIS_MS = 30 * ALDIM_TTL_MS;
const Varsayilan = { gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 3 } as const;

export interface TelegramHatirlatmaHedefi {
  istemci: Pick<TelegramIstemci, 'sendMessage' | 'editMessageReplyMarkup'>;
  chatId: number | string;
  botKimligi: string;
}

type IlacAyari = NonNullable<NonNullable<OfisYaml['kisisel']>['ilac']>;
export interface HatirlatmaBagimliliklari {
  db: Db;
  kasaAl: () => Kasa | null;
  ayar: () => IlacAyari | undefined;
  kayitModu: KayitModu;
  depo: OutboxDeposu;
  politika: OutboxPolitikasi;
  macKanali: MacKanali;
  telegramHedefi?: () => TelegramHatirlatmaHedefi | null | Promise<TelegramHatirlatmaHedefi | null>;
  telegramDugmeliMi?: () => boolean;
  /** Telegram askı anahtarı; false iken Mac'siz plan Mac'e düşer (verilmezse açık). */
  telegramAcik?: () => boolean;
  uyanisBosalt?: () => Promise<UyanisBosaltSonucu | undefined>;
  yazici?: OlayYazici;
  simdi?: () => number;
}

export function hatirlatmaServisiKur(b: HatirlatmaBagimliliklari) {
  const simdi = b.simdi ?? Date.now;
  const izler = hatirlatmaIzDeposuKur(b.db);
  const sureler = () => {
    const a = b.ayar();
    return {
      gecerlilikDk: a?.gecerlilikDk ?? Varsayilan.gecerlilikDk,
      ertelemeDk: a?.ertelemeDk ?? Varsayilan.ertelemeDk,
      enFazlaErteleme: a?.enFazlaErteleme ?? Varsayilan.enFazlaErteleme,
    };
  };
  const acikKasa = () => {
    const kasa = b.kasaAl();
    if (kasa?.durum !== 'acik') throw new KasaKilitli();
    return kasa;
  };
  const kasaAl = () => acikKasa().hatirlatma();
  const telegramKipi = () => b.ayar()?.telegram ?? 'dugmeli';
  const dugmeli = () => telegramKipi() === 'dugmeli' && b.telegramDugmeliMi?.() === true;
  const telegramAl = () => telegramKipi() === 'kapali' ? null : b.telegramHedefi?.();
  const telegramHash = (h: TelegramHatirlatmaHedefi) => aliciOzeti('telegram', String(h.chatId));
  const botHash = (h: TelegramHatirlatmaHedefi) => aliciOzeti('telegram', JSON.stringify([h.botKimligi, String(h.chatId)]));
  const seciliHam = (t?: PlanTakvimi) => t?.deneme ? [t.deneme.kanal] : t?.zamanlama?.kanallar ?? KANALLAR;
  const secili = (t?: PlanTakvimi) => b.telegramAcik?.() === false && !t?.deneme && !seciliHam(t).includes('mac') ? ['mac' as const] : seciliHam(t);
  let uyanisBekliyor = false;
  let onceDugmeli = false;
  const uyanisiDene = uyanisBosaltmayiKur(b.uyanisBosalt);

  function dogrulamaHedefi(kanal: HatirlatmaKanali, tg: TelegramHatirlatmaHedefi | null | undefined): string | null {
    const izin = b.politika.izin(kanal, HATIRLATMA_KONUSU);
    if (kanal === 'mac') return izin?.aliciHash === MAC_HATIRLATMA_ALICISI ? MAC_HATIRLATMA_ALICISI : null;
    return tg && izin?.aliciHash === telegramHash(tg) ? botHash(tg) : null;
  }

  function kanallar(kasa: ReturnType<typeof kasaAl>, tg: TelegramHatirlatmaHedefi | null | undefined) {
    const planlar = kasa.plan.takvimler();
    return KANALLAR.flatMap(kanal => {
      const hedef = dogrulamaHedefi(kanal, tg);
      if (hedef === null) return [];
      return {
        sinif: 'saglik' as const, kanal,
        dogrulandi: planlar.some(p => p.deneme?.kanal === kanal && p.deneme.hedef === hedef &&
          kasa.durum.denemeYanitlandiMi(p.id, kanal)),
      };
    });
  }

  function kuyrugaAl(o: HatirlatmaOrnegi, t: PlanTakvimi, an: number): void {
    for (const kanal of secili(t)) {
      if (kanal === 'telegram' && telegramKipi() === 'kapali') continue;
      const izin = b.politika.izin(kanal, HATIRLATMA_KONUSU);
      if (!izin) continue;
      const girdi: OutboxGirdisi = {
        refId: o.id, dedupeKey: hatirlatmaAnahtari(o.id, o.revizyon), topic: HATIRLATMA_KONUSU,
        channel: kanal, sensitivity: 'saglik', policyRevision: izin.revizyon,
      };
      if (b.yazici === undefined) b.depo.ekle(girdi, an);
      else b.depo.olaylaEkle(b.yazici, girdi, an);
    }
  }

  function kuyrukOrnegi(k: OutboxKaydi) {
    const revizyon = hatirlatmaRevizyonu(k);
    if (revizyon === null || k.ref_id === null || b.ayar()?.etkin !== true ||
      (k.channel === 'telegram' && telegramKipi() === 'kapali')) return 'iptal';
    if (b.kasaAl()?.durum !== 'acik' || (uyanisBekliyor && k.channel === 'telegram')) return 'ertele';
    const kasa = kasaAl();
    const o = kasa.durum.ornek(k.ref_id);
    if (!o || o.revizyon !== revizyon || !bekliyorMu(o) || simdi() >= gecerlilikBitisi(o, sureler())) return 'iptal';
    const t = kasa.plan.takvimAl(o.planId);
    if (!t || (!t.etkin && !t.deneme) || !secili(t).includes(k.channel)) return 'iptal';
    return { kasa, o, t };
  }

  function izGecerliMi(iz: ReturnType<typeof izler.acikIzler>[number]): boolean {
    const o = kasaAl().durum.ornek(iz.fireId);
    return b.ayar()?.etkin === true && (iz.kanal !== 'telegram' || dugmeli()) && iz.bitis > simdi() && o?.revizyon === iz.revizyon &&
      (bekliyorMu(o) || o.durum === 'kacirildi');
  }

  function macKapat(): void {
    for (const iz of izler.acikIzler()) {
      if (iz.kanal !== 'mac' || izGecerliMi(iz)) continue;
      b.macKanali.kapat(iz.outboxId);
      izler.kapandi(iz.outboxId);
    }
  }

  async function dugmeleriKapat(): Promise<void> {
    macKapat();
    const kapatilacak = izler.acikIzler().filter(iz => iz.kanal === 'telegram' && !izGecerliMi(iz));
    if (kapatilacak.length === 0) return;
    const hedef = await b.telegramHedefi?.();
    if (!hedef || b.politika.izin('telegram', HATIRLATMA_KONUSU)?.aliciHash !== telegramHash(hedef)) return;
    const sinyal = AbortSignal.timeout(5_000);
    for (const iz of kapatilacak.slice(0, 10)) {
      if (iz.hedef !== botHash(hedef) || iz.mesaj === undefined) continue;
      try {
        await hedef.istemci.editMessageReplyMarkup({ chatId: hedef.chatId, messageId: iz.mesaj, replyMarkup: { inline_keyboard: [] }, sinyal });
      } catch (hata) {
        if (!(hata instanceof TelegramApiHatasi) || hata.errorCode !== 400) break;
      }
      izler.kapandi(iz.outboxId);
    }
  }

  const macKaynaginiBirak = macKanalKaynagiBagla(b.macKanali, {
    gosterildiMi: izler.macGosterildiMi,
    hazirla(kayit, mod) {
      const hazir = kuyrukOrnegi(kayit);
      if (typeof hazir === 'string') return hazir;
      if (mod.rev !== b.kayitModu.rev || b.kayitModu.acik) return 'ertele';
      const { kasa, o, t } = hazir;
      const saglik = kasa.plan.ornekSaglikAl(o.id);
      const ad = b.ayar()?.macBildirimdeAd === true && !t.deneme ? saglik?.ad.slice(0, 120) : undefined;
      return {
        yuk: {
          outboxId: kayit.id, tur: t.deneme ? 'deneme' : 'hatirlatma', dilim: saglik?.dilim ?? t.dilim,
          ...(ad === undefined ? {} : { ad }), eylemler: t.deneme ? ['aldim'] : ['aldim', 'ertele'],
        },
        bitis: gecerlilikBitisi(o, sureler()),
        itildi() {
          if (!izler.izVarMi(kayit.id)) {
            izler.izBirak({ outboxId: kayit.id, fireId: o.id, revizyon: o.revizyon, kanal: 'mac', bitis: aldimBitisi(o) });
          }
          kasa.durum.bildirimBasladi(o.id, o.revizyon);
        },
      };
    },
  });

  /** Normal Telegram hedefinin yalnız hatırlatma konusunu devralır. */
  function telegramKanaliKur(diger?: KanalHedefi): KanalHedefi {
    return async () => {
      const temel = await diger?.();
      const tg = await telegramAl();
      if (!tg) return temel ? {
        ...temel,
        gonder: (kayit, mod, sinyal) => kayit.topic === HATIRLATMA_KONUSU
          ? Promise.resolve({ durum: telegramKipi() === 'kapali' ? 'iptal' : 'ertele' })
          : temel.gonder(kayit, mod, sinyal),
      } : null;
      const aliciHash = telegramHash(tg);
      return {
        aliciHash,
        hizSiniriKimligi: botHash(tg),
        // Vade grubu yalnız aynı alıcıya gider; alıcı ayrışınca satırlar tek tek ertelenir.
        ...(temel?.vade && temel.aliciHash === aliciHash ? { vade: temel.vade } : {}),
        async gonder(kayit, mod, sinyal) {
          if (kayit.topic !== HATIRLATMA_KONUSU) {
            return temel?.aliciHash !== aliciHash ? { durum: 'ertele' } : temel.gonder(kayit, mod, sinyal);
          }
          const hazir = kuyrukOrnegi(kayit);
          if (typeof hazir === 'string') return { durum: hazir };
          if (mod.acik && b.ayar()?.kayitModunda === 'ertele') return { durum: 'ertele' };
          const { kasa, o, t } = hazir;
          if (t.deneme && t.deneme.hedef !== botHash(tg)) return { durum: 'iptal' };
          const dugme = dugmeli();
          const depo = acikKasa().jetonDeposu();
          const [aldim, ertele] = dugme ? await Promise.all([
            eylemJetonuUret(depo, { fireId: o.id, revision: o.revizyon, action: 'aldim', expiresAt: aldimBitisi(o) - 1 }),
            eylemJetonuUret(depo, { fireId: o.id, revision: o.revizyon, action: 'ertele', expiresAt: gecerlilikBitisi(o, sureler()) - 1 }),
          ]) : [];
          if (sinyal.aborted || mod.rev !== b.kayitModu.rev || dugmeli() !== dugme ||
            (mod.acik && b.ayar()?.kayitModunda === 'ertele')) {
            return { durum: 'ertele' };
          }
          if (typeof kuyrukOrnegi(kayit) === 'string' || b.politika.izin('telegram', HATIRLATMA_KONUSU)?.revizyon !== kayit.policy_revision) {
            return { durum: 'iptal' };
          }
          const govde = aldim && ertele
            ? hatirlatmaMesajiOlustur({ dilim: t.dilim, kayitModu: mod.acik, aldimJetonu: aldim.token, erteleJetonu: ertele.token })
            : { text: mod.acik ? 'Hatırlatma' : kasa.plan.bildirimMetni(t.id, 'telegram') ?? 'Hatırlatma' };
          if (t.deneme && 'replyMarkup' in govde && govde.replyMarkup) govde.replyMarkup.inline_keyboard[0]?.pop();
          kasa.durum.bildirimBasladi(o.id, o.revizyon);
          const mesaj = await tg.istemci.sendMessage({ chatId: tg.chatId, ...govde, sinyal });
          if (!Number.isSafeInteger(mesaj.message_id) || mesaj.message_id < 1 || String(mesaj.chat?.id) !== String(tg.chatId)) {
            throw new Error('Telegram teslim makbuzu geçersiz');
          }
          if (dugme) izler.izBirak({
            outboxId: kayit.id, fireId: o.id, revizyon: o.revizyon, kanal: 'telegram', bitis: aldimBitisi(o),
            mesaj: mesaj.message_id, hedef: botHash(tg),
          });
          return { durum: 'teslim', kanalRef: String(mesaj.message_id) };
        },
      };
    };
  }

  function yanitla(p: HatirlatmaYanitlaParams, kanal: 'mac' | 'telegram' | 'panel', uyanista = false) {
    if (b.ayar()?.etkin !== true) throw new HatirlatmaHatasi('ilac_kapali');
    const sonuc = kasaAl().durum.yanitla(p.id, p.revizyon, p.eylem, kanal, simdi(), sureler(), uyanista);
    if (!sonuc) throw new HatirlatmaHatasi('hatirlatma_yok');
    if (sonuc.uygulandi && kanal !== 'telegram') macKapat();
    return sonuc;
  }

  const macDinlemeyiBirak = b.macKanali.sonucDinle((id, sonuc) => {
    const kayit = b.depo.al(id);
    if (!kayit?.ref_id || kayit.channel !== 'mac' || !izler.izVarMi(id)) return;
    const revizyon = hatirlatmaRevizyonu(kayit);
    if (revizyon === null) return;
    if ('gosterildi' in sonuc) izler.macGosterildi(id);
    else yanitla({ id: kayit.ref_id, revizyon, eylem: sonuc.yanit }, 'mac');
  });

  function liste(): HatirlatmaListeSonucu {
    if (b.kayitModu.acik) return { planlar: [], hatirlatmalar: [] };
    const { plan, durum } = kasaAl();
    if (b.ayar()?.etkin !== true) throw new HatirlatmaHatasi('ilac_kapali'); // kasa önce; panel ilaç formunu gizler
    const an = simdi();
    const takvimler = new Map(plan.takvimler().map(t => [t.id, t]));
    const planlar = plan.panelGorunumu().flatMap(p => {
      const t = takvimler.get(p.id);
      if (t?.deneme) return [];
      const z = t?.zamanlama;
      const zamanlama = z ? { saat: z.saat, ...(z.kanallar === undefined ? {} : { kanallar: z.kanallar }) } : null;
      return { ...p, zamanlama: { sinif: 'saglik' as const, deger: zamanlama } };
    });
    const planHaritasi = new Map(planlar.map(p => [p.id, p]));
    const hatirlatmalar = durum.liste(an - GECMIS_MS).flatMap(o => {
      if (!planHaritasi.has(o.planId)) return [];
      const saglik = plan.ornekSaglikAl(o.id);
      if (!saglik) return [];
      const macSatiri = izler.macSatirlari(o.id)[0];
      const mac = macSatiri === undefined ? undefined
        : macSatiri.sent_at !== null || izler.macGosterildiMi(macSatiri.id) ? 'gosterildi' as const
          : o.durum === 'kacirildi' ? 'suresi_doldu' as const
            : macSatiri.status === 'bekliyor' && bekliyorMu(o) ? 'bekliyor' as const : undefined;
      return {
        id: o.id, planId: o.planId, durum: o.durum, zaman: o.zaman, revizyon: o.revizyon,
        ertelemeSayisi: o.ertelemeSayisi, islemAni: o.islemAni, islemKanali: o.islemKanali,
        ...saglik, sinif: 'saglik' as const,
        uyanistaIslendi: o.uyanistaIslendi === 1, eylemler: eylemler(o, sureler(), an),
        ...(mac === undefined ? {} : { mac }),
      };
    });
    return cikisKapisi('saglik', 'panel', { planlar, hatirlatmalar });
  }

  return {
    macHedefi: macKanalHedefiKur(b.macKanali), telegramKanaliKur, liste, macKapat,
    jetonCozucu: hatirlatmaJetonCozucuKur(() => acikKasa().jetonDeposu(), () => b.ayar()?.etkin === true && dugmeli(), macKapat),
    onEylem(o: CallbackEylemOlayi): void {
      if (!dugmeli()) throw new HatirlatmaHatasi('ilac_kapali');
      const sonuc = yanitla({ id: o.fireId, revizyon: o.revision, eylem: o.action }, 'telegram', o.uyanisBosaltmasi);
      if (!sonuc.uygulandi) throw new Error('Hatırlatma yanıtı geçersiz');
    },
    async tik(d: Tik): Promise<void> {
      const dugmeAktif = b.ayar()?.etkin === true && dugmeli();
      uyanisBekliyor = dugmeAktif && (uyanisBekliyor || d.acilis || d.uykudanDondu || !onceDugmeli);
      onceDugmeli = dugmeAktif;
      if (b.kasaAl()?.durum !== 'acik') {
        if (b.ayar()?.etkin !== true) izler.sonTikYaz(d.simdi);
        return;
      }
      if (uyanisBekliyor) uyanisBekliyor = !await uyanisiDene();
      if (b.kasaAl()?.durum !== 'acik') return;
      const kasa = kasaAl();
      const takvimler = new Map(kasa.plan.takvimler().map(p => [p.id, p]));
      const once = izler.sonTikOku() ?? d.simdi - ALDIM_TTL_MS;
      if (b.ayar()?.etkin === true) {
        for (const p of takvimler.values()) {
          if (!p.etkin || !p.zamanlama) continue;
          const zamanlar: number[] = [];
          const baslangic = Math.max(once, p.zamanlama.baslangic ?? p.olusturuldu);
          for (let zaman = sonraki(p.zamanlama, baslangic); zaman <= d.simdi; zaman = sonraki(p.zamanlama, zaman + 1)) {
            zamanlar.push(zaman);
          }
          kasa.durum.olustur(p.id, zamanlar);
        }
        const telegramIzleri = new Set(uyanisBekliyor ? izler.acikIzler().filter(iz => iz.kanal === 'telegram')
          .map(iz => hatirlatmaAnahtari(iz.fireId, iz.revizyon)) : []);
        for (const o of kasa.durum.bekleyenler()) {
          const p = takvimler.get(o.planId);
          if (d.simdi >= gecerlilikBitisi(o, sureler())) {
            if (d.simdi >= aldimBitisi(o) || !telegramIzleri.has(hatirlatmaAnahtari(o.id, o.revizyon))) {
              kasa.durum.kacirildi(o.id, o.revizyon);
            }
          } else if (p && (p.etkin || p.deneme) && d.simdi >= bildirimAni(o)) {
            kuyrugaAl(o, p, d.simdi);
          }
        }
      }
      izler.sonTikYaz(d.simdi);
      for (const satir of izler.bekleyenSatirlar()) {
        if (satir.channel === 'mac' && izler.macGosterildiMi(satir.id)) continue;
        if (kuyrukOrnegi(satir) === 'iptal') b.depo.anahtarlaIptal(satir.channel, satir.dedupe_key);
      }
      await dugmeleriKapat();
      izler.buda(d.simdi);
    },
    async kaydet(p: HatirlatmaKaydetParams) {
      if (b.ayar()?.etkin !== true) throw new HatirlatmaHatasi('ilac_kapali');
      const tg = await telegramAl();
      const kasa = kasaAl();
      if (b.kayitModu.acik) throw new HatirlatmaHatasi('kayit_modu');
      if (p.etkin && !kanallar(kasa, tg).some(k => k.dogrulandi && (p.zamanlama.kanallar ?? KANALLAR).includes(k.kanal))) {
        throw new HatirlatmaHatasi('kanal_dogrulanmadi');
      }
      const id = kasa.plan.kaydet(p, simdi());
      if (!id) throw new HatirlatmaHatasi('plan_yok');
      macKapat();
      return { sinif: 'saglik' as const, id };
    },
    sil(id: string) {
      if (!kasaAl().plan.sil(id)) throw new HatirlatmaHatasi('plan_yok');
      macKapat();
      return { sinif: 'saglik' as const, id };
    },
    yanitla: (p: HatirlatmaYanitlaParams) => yanitla(p, 'panel'),
    async dene(p: HatirlatmaDeneParams = {}) {
      if (b.ayar()?.etkin !== true) throw new HatirlatmaHatasi('ilac_kapali');
      const tg = await telegramAl();
      const kasa = kasaAl();
      if (b.kayitModu.acik) throw new HatirlatmaHatasi('kayit_modu');
      const durum = kanallar(kasa, tg);
      const denemeler = durum.flatMap(({ kanal }) => {
        const hedef = dogrulamaHedefi(kanal, tg);
        if (!hedef || !(p.kanallar ?? KANALLAR).includes(kanal)) return [];
        const id = kasa.plan.denemeKur(kanal, hedef, simdi());
        const o = kasa.durum.ornek(id);
        const t = o && kasa.plan.takvimAl(o.planId);
        if (o && t) kuyrugaAl(o, t, simdi());
        return { sinif: 'saglik' as const, kanal, id };
      });
      return { denemeler, kanallar: durum };
    },
    async ozet() {
      if (b.kayitModu.acik || b.ayar()?.etkin !== true) return {};
      const tg = await telegramAl();
      if (b.kayitModu.acik) return {};
      const { hatirlatmalar } = liste();
      return { ilac: {
        sinif: 'saglik' as const, bekleyen: hatirlatmalar.filter(h => h.durum === 'bildirildi' || h.durum === 'ertelendi' || h.durum === 'planlandi').length,
        kacirilan: hatirlatmalar.filter(h => h.durum === 'kacirildi').length, kanallar: kanallar(kasaAl(), tg),
      } };
    },
    kapat() { macKaynaginiBirak(); macDinlemeyiBirak(); },
  };
}

export type HatirlatmaServisi = ReturnType<typeof hatirlatmaServisiKur>;
