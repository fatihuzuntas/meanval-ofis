// agy adaptörü (plan §6.5, §7.3; spike S3): `agy -p ""` stream-json taşıyıcısı.
// Koşu başına 0600 --settings (kalkan ask), CLAUDE.md gömme (24 kB), denied_actions ret denetimi,
// süreç grubu iptali, resume (--conversation) ve tokensız yokla().
import {
  redact,
  type HesapDurumu,
  type KosuOlayi,
  type KosuOlayiGovdesi,
  type KosuSonucu,
  type KosuTanimi,
} from '@ofis/contracts';
import { kisiselAlanVarMi } from '../../olayYazici.js';
import { HamKayit } from '../ortak/hamKayit.js';
import type { OrtamSecenekleri } from '../../surec/ortam.js';
import { kosuKancaOrtami } from '../ortak/kancaOrtami.js';
import { Normalizer } from '../ortak/normalizer.js';
import type { RuntimeBinleri } from '../ortak/saglayiciTipi.js';
import type { Adaptor, KosuTutamaci } from '../ortak/sozlesme.js';
import { surecBaslat, type CalisanSurec, type SurecKaydi } from '../ortak/surecGrubu.js';
import { agyArgumanlari, agyErisimiDogrula } from './argumanlar.js';
import {
  AGY_YETENEKLERI,
  oturumAyarDosyasiYaz,
  oturumAyarlariOlustur,
  type AgyYetenekleri,
  type OturumAyarDosyasi,
} from './ayarlar.js';
import { agySatirAyristir } from './olayAyristir.js';
import { agyGirdisi } from './tablo.js';
import { projeTalimatiOku, promptHazirla, stdinSatiriOlustur, type TalimatSecenekleri } from './talimat.js';
import { agyYokla } from './yokla.js';

export interface AgyAdaptorSecenekleri {
  runtime: RuntimeBinleri;
  /** Verilirse `kosularDizini/<runId>/raw.jsonl` redaksiyonlu ham kayıt yazar. */
  kosularDizini?: string;
  /** Koşuya özel `--settings` dosyaları için dizin (varsayılan tmpdir). */
  ayarDizini?: string;
  /** Kalkan açıkken varsayılanlara eklenecek agy ask kuralları. */
  ekAskKurallari?: readonly string[];
  askKurallari?: (t: KosuTanimi) => readonly string[];
  komutReddi?: (t: KosuTanimi, komut: string) => void;
  /** Alt süreç ek/kanca ortam değişkenleri (`surecOrtami` filtresinden geçer). */
  ortam?: OrtamSecenekleri;
  kosuOrtami?: (t: KosuTanimi) => OrtamSecenekleri;
  kaynakOrtam?: NodeJS.ProcessEnv;
  talimat?: TalimatSecenekleri;
  simdi?: () => number;
  iptalBeklemeMs?: number;
  yoklaZamanAsimiMs?: number;
  yoklaArgs?: readonly string[];
  onBasla?: (kayit: SurecKaydi) => void;
}

export class AgyAdaptor implements Adaptor {
  readonly id = 'agy' as const;
  readonly yetenekler: AgyYetenekleri = AGY_YETENEKLERI;

  constructor(private readonly sec: AgyAdaptorSecenekleri) {}

  yokla(hesapId: string): Promise<HesapDurumu> {
    const { ek, projeSirlari } = this.sec.ortam ?? {};
    return agyYokla({
      runtime: this.sec.runtime,
      hesapId,
      ortam: { ...(ek ? { ek } : {}), ...(projeSirlari ? { projeSirlari } : {}) },
      ...(this.sec.kaynakOrtam ? { kaynakOrtam: this.sec.kaynakOrtam } : {}),
      ...(this.sec.yoklaZamanAsimiMs !== undefined ? { zamanAsimiMs: this.sec.yoklaZamanAsimiMs } : {}),
      ...(this.sec.yoklaArgs ? { args: this.sec.yoklaArgs } : {}),
    });
  }

  baslat(t: KosuTanimi, yay: (o: KosuOlayi) => void): KosuTutamaci {
    let iptalIstendi = false;
    let calisan: CalisanSurec | undefined;
    let gitBekliyor = false;

    const yurut = async (): Promise<KosuSonucu> => {
      const normalizer = new Normalizer({
        provider: 'agy',
        accountId: t.hesapId,
        runId: t.runId,
        ...(t.resumeSessionId ? { sessionId: t.resumeSessionId } : {}),
        ...(this.sec.simdi ? { simdi: this.sec.simdi } : {}),
      });

      let rapor = '';
      let sessionId = t.resumeSessionId;
      let kullanim: KosuSonucu['kullanim'];
      let hataMesaji: string | undefined;
      let hataKodu: string | undefined;
      let hataYayildi = false;
      let limitli = false;
      let aboneHatasi: string | undefined;
      let baslangicPid: number | undefined;
      const reddedilenSet = new Set<string>();
      const ekleRet = (deger: string): void => {
        if (deger.length > 0) reddedilenSet.add(redact(deger));
      };

      const gonder = (govde: KosuOlayiGovdesi): KosuOlayi | undefined => {
        if (aboneHatasi !== undefined) return undefined;
        try {
          const olay = normalizer.normalle(govde);
          yay(olay);
          return olay;
        } catch (e) {
          aboneHatasi = e instanceof Error ? e.message : String(e);
          void calisan?.iptal();
          return undefined;
        }
      };

      let ayarDosyasi: OturumAyarDosyasi | undefined;
      let hamKayit: HamKayit | undefined;

      try {
        agyErisimiDogrula(t.erisim);
        if (kisiselAlanVarMi(t)) throw new Error('Koşu tanımı kişisel alan taşıyor');
        const bin = agyGirdisi.bin(this.sec.runtime);
        const ayar = oturumAyarlariOlustur({
          kalkan: t.kalkan,
          tamErisim: t.erisim === 'tam',
          ...(t.kalkan && this.sec.askKurallari ? { temelAskKurallari: this.sec.askKurallari(t) } : {}),
          ...(this.sec.ekAskKurallari ? { ekAskKurallari: this.sec.ekAskKurallari } : {}),
        });
        if (ayar !== null) {
          ayarDosyasi = await oturumAyarDosyasiYaz(ayar, t.runId, this.sec.ayarDizini);
        }
        if (iptalIstendi) {
          return { durum: 'iptal', rapor: '', ...(sessionId ? { sessionId } : {}), cikisKodu: null, reddedilenler: [] };
        }

        const projeTalimati = await projeTalimatiOku(t.cwd, this.sec.talimat);
        const birlesikPrompt = promptHazirla(t, projeTalimati);
        const stdin = stdinSatiriOlustur(birlesikPrompt);
        const args = agyArgumanlari(t, {
          ...(ayarDosyasi ? { ayarDosyasi: ayarDosyasi.yol } : {}),
        });

        if (this.sec.kosularDizini !== undefined) {
          hamKayit = await HamKayit.ac(this.sec.kosularDizini, t.runId, this.sec.simdi);
        }
        if (iptalIstendi) {
          return { durum: 'iptal', rapor: '', ...(sessionId ? { sessionId } : {}), cikisKodu: null, reddedilenler: [] };
        }

        const ortam = this.sec.kosuOrtami?.(t);
        const surec = surecBaslat({
          bin,
          args,
          cwd: t.cwd,
          stdin,
          ortam: {
            ek: { ...this.sec.ortam?.ek, ...ortam?.ek },
            projeSirlari: { ...this.sec.ortam?.projeSirlari, ...ortam?.projeSirlari },
            ...kosuKancaOrtami(t, ortam?.kanca ?? this.sec.ortam?.kanca),
          },
          ...(this.sec.kaynakOrtam ? { kaynakOrtam: this.sec.kaynakOrtam } : {}),
          zamanAsimiMs: Math.ceil(t.tavan.zamanAsimiDk * 60_000),
          ...(this.sec.iptalBeklemeMs !== undefined ? { iptalBeklemeMs: this.sec.iptalBeklemeMs } : {}),
          onBasla: kayit => {
            baslangicPid = kayit.pid;
            this.sec.onBasla?.(kayit);
          },
          onSatir: satir => {
            if (hamKayit) void hamKayit.yaz(satir, 'stdout').catch(() => undefined);
            const ayrisanlar = agySatirAyristir(satir);
            for (const oge of ayrisanlar) {
              if (oge.sessionId !== undefined) {
                sessionId = oge.sessionId;
                normalizer.oturumAyarla(oge.sessionId);
              }
              const govde = oge.govde.type === 'started' && baslangicPid !== undefined
                ? { ...oge.govde, pid: baslangicPid }
                : oge.govde;
              const olay = gonder(govde);
              if (!olay) break;
              switch (olay.type) {
                case 'usage':
                  kullanim = {
                    in: olay.in,
                    out: olay.out,
                    ...(olay.cache === undefined ? {} : { cache: olay.cache }),
                    ...(olay.costUsd === undefined ? {} : { costUsd: olay.costUsd }),
                  };
                  break;
                case 'tool_use':
                  if (olay.reddedildi === true) {
                    ekleRet(olay.ad + ':' + olay.ozet);
                    if (t.kalkan && olay.kind === 'command' && olay.ozet !== olay.ad &&
                        govde.type === 'tool_use' && olay.ozet === govde.ozet) this.sec.komutReddi?.(t, olay.ozet);
                  }
                  break;
                case 'rate_limit':
                  if (olay.status === 'rejected') limitli = true;
                  break;
                case 'done':
                  rapor = olay.rapor;
                  for (const r of olay.reddedilenler ?? []) ekleRet(r);
                  break;
                case 'error':
                  hataYayildi = true;
                  hataMesaji = olay.mesaj;
                  hataKodu = olay.kod;
                  if (olay.kod === 'limitli') limitli = true;
                  break;
                default:
                  break;
              }
            }
          },
        });
        calisan = surec;
        if (gitBekliyor) surec.zamanAsimiBekle('git', true);
        baslangicPid = surec.pid;
        if (iptalIstendi) void surec.iptal();

        const surecSonucu = await surec.bitti;
        const reddedilenler = [...reddedilenSet];

        if (aboneHatasi !== undefined) {
          return {
            durum: 'hata', rapor, ...(sessionId ? { sessionId } : {}),
            cikisKodu: surecSonucu.kod, reddedilenler, hata: redact(aboneHatasi),
            ...(kullanim ? { kullanim } : {}),
          };
        }

        if (iptalIstendi || surecSonucu.neden === 'iptal') {
          return {
            durum: 'iptal', rapor, ...(sessionId ? { sessionId } : {}),
            cikisKodu: surecSonucu.kod, reddedilenler, ...(kullanim ? { kullanim } : {}),
          };
        }

        if (surecSonucu.neden === 'zamanAsimi' || hataKodu === 'print_timeout') {
          const mesaj = hataMesaji ?? 'agy koşusu zaman aşımına uğradı';
          if (!hataYayildi) gonder({ type: 'error', mesaj, kurtarilabilir: true, kod: 'print_timeout' });
          return {
            durum: 'zamanAsimi', rapor, ...(sessionId ? { sessionId } : {}),
            cikisKodu: surecSonucu.kod, reddedilenler, hata: redact(mesaj),
            ...(kullanim ? { kullanim } : {}),
          };
        }

        if (limitli) {
          const mesaj = hataMesaji ?? 'agy kullanım limitine ulaşıldı';
          return {
            durum: 'limitli', rapor, ...(sessionId ? { sessionId } : {}),
            cikisKodu: surecSonucu.kod, reddedilenler, hata: redact(mesaj),
            ...(kullanim ? { kullanim } : {}),
          };
        }

        // S3 zorunlu kuralı: çıkış kodu 0 ve status=SUCCESS olsa da ret varsa "tamam" sayılmaz.
        if (reddedilenler.length > 0) {
          const mesaj = hataMesaji ?? `İzin reddedildi: ${reddedilenler.join(', ')}`;
          if (!hataYayildi) gonder({ type: 'error', mesaj, kurtarilabilir: true, kod: 'izin_reddedildi' });
          return {
            durum: 'hata', rapor, ...(sessionId ? { sessionId } : {}),
            cikisKodu: surecSonucu.kod, reddedilenler, hata: redact(mesaj),
            ...(kullanim ? { kullanim } : {}),
          };
        }

        if (
          surecSonucu.neden === 'baslatilamadi'
          || surecSonucu.neden === 'satirSiniri'
          || surecSonucu.kod !== 0
          || hataMesaji !== undefined
        ) {
          const mesaj = hataMesaji
            ?? surecSonucu.hata
            ?? `agy ${surecSonucu.kod ?? 'bilinmeyen'} koduyla çıktı`;
          if (!hataYayildi) gonder({ type: 'error', mesaj, kurtarilabilir: false });
          return {
            durum: 'hata', rapor, ...(sessionId ? { sessionId } : {}),
            cikisKodu: surecSonucu.kod, reddedilenler, hata: redact(mesaj),
            ...(kullanim ? { kullanim } : {}),
          };
        }

        return {
          durum: 'tamam', rapor, ...(sessionId ? { sessionId } : {}),
          cikisKodu: surecSonucu.kod, reddedilenler, ...(kullanim ? { kullanim } : {}),
        };
      } catch (e) {
        const mesaj = redact(e instanceof Error ? e.message : String(e));
        if (!hataYayildi) gonder({ type: 'error', mesaj, kurtarilabilir: false });
        return {
          durum: 'hata', rapor, ...(sessionId ? { sessionId } : {}),
          cikisKodu: null, reddedilenler: [...reddedilenSet], hata: mesaj,
          ...(kullanim ? { kullanim } : {}),
        };
      } finally {
        await ayarDosyasi?.temizle();
        await hamKayit?.kapat().catch(() => undefined);
      }
    };

    const calisanBitti = yurut();

    return {
      bitti: calisanBitti,
      async iptal(): Promise<void> {
        iptalIstendi = true;
        if (calisan) await calisan.iptal();
        await calisanBitti;
      },
      onayCoz(): void {
        // S3 §2: agy headless'ta koşu içi onay kanalı yoktur; etkisizdir.
      },
      // Git kapısı kartı beklerken host süreç sayacı duraklar (D7 codexAdaptor.ts:114).
      gitOnayiBekliyor(bekliyor: boolean): void {
        gitBekliyor = bekliyor;
        calisan?.zamanAsimiBekle('git', bekliyor);
      },
    };
  }
}
