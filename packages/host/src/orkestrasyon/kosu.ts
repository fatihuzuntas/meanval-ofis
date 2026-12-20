// Tek koşunun yürütülmesi (plan §6.2, §10.3): adaptör → olay yazıcı (event, redaksiyonlu) →
// raw.jsonl → rapor `ciktilar/<gorevId>/rapor.md`. Tavan/zaman aşımı bekçisi her koşuda çalışır.
// Prompt yalnız adaptöre (stdin/SDK) gider; olaylara, DB'ye ve rapora girmez (tek istisna: bitmiş göreve yanıt, raporda redakteli).
import {
  redact,
  type KosuKayitDurumu, type KosuNedeni, type KosuOlayi, type KosuSonucu, type KosuTanimi, type Olay,
} from '@ofis/contracts';
import { realpathSync } from 'node:fs';
import { degisiklikOzeti } from '../git/anlikGoruntu.js';
import { temizDepoyuSabitle, yerelCommit, type TemizDepo } from '../git/yerelCommit.js';
import { grupCanli } from './surecKaydi.js';
import { disRetler, KARTLI_TASIYICILAR, yalnizDisEylemReddi } from '../kalkan/disRet.js';
import { surecBaslangici } from '../adapters/ortak/yetim.js';
import { HamKayit } from '../adapters/ortak/hamKayit.js';
import { calisanIsTanimi } from './isTanimi.js';
import { kurumBilgisi } from './kurumBilgisi.js';
import { kartFarkiBul, kartGoruntusuAl, kartRaporu, kartUyarisi, uyariBirlestir, type KartGoruntusu } from './kartButunlugu.js';
import type { Adaptor, KosuTutamaci } from '../adapters/ortak/sozlesme.js';
import type { GorevDeposu } from './depo.js';
import type { HesapKotasi } from './kota.js';
import { tanimKur, type SabitProfil } from './profil.js';
import { raporEkle } from './rapor.js';
import { pidKaydiYaz } from './surecKaydi.js';
import { TavanBekcisi } from './tavan.js';
import { araMesajPromptu, yonlendirmePromptu } from './yanit.js';

/**
 * Kalkan/git/artefakt modüllerinin bağlanacağı dikiş (LEAD'E NOT: kalkan `kurallar.ts` ekTalimat'ı,
 * git `anlikGoruntu.ts` once'yi, atıf taraması + artefakt toplayıcı sonra'yı sağlar).
 */
export interface KosuKancalari {
  /** §7.8 ofis kuralları metni; verilmezse kısa varsayılan. */
  ekTalimat?(t: KosuTanimi): string;
  /** Koşu öncesi (pre_head/pre_stash, kanca dağıtımı). Fırlatırsa koşu başlamaz. */
  once?(t: KosuTanimi): Promise<{ preHead?: string | null; preStash?: string | null } | undefined>;
  /** Koşu sonrası; hatası koşu sonucunu bozmaz. `ek`: taşıyıcının dosya olayı ve oturum kimliği. */
  sonra?(t: KosuTanimi, s: KosuSonucu, ek?: KosuSonrasiBilgi): Promise<void>;
}

/** Artefakt sahipliği için koşuya bağlı kanıt (D7 m3.ts:158). */
export interface KosuSonrasiBilgi {
  /** Taşıyıcının kendi dosya olayındaki yollar; taşıyıcı bildirmiyorsa tanımsız. */
  degisenYollar?: readonly string[];
  /** Sağlayıcı oturum (konuşma) kimliği: sağlayıcının koşuya ayrılmış çıktı dizinini bulur. */
  oturumId?: string | null;
}

export const VARSAYILAN_EK_TALIMAT = [
  'Meanval Ofis kuralları:',
  '- Yalnız verilen proje klasöründe çalış; kişisel kasaya ve ofis.* Keychain öğelerine dokunma.',
  '- Commit mesajlarına AI/Claude/Codex/Gemini atfı ekleme.',
  '- git push, deploy, yayın ve dış mesaj gönderme yapma; gerekiyorsa raporda öner.',
  '- Bitirince kısa bir rapor yaz: ne değişti, nasıl doğrulandı, açık kalanlar.',
].join('\n');

/** Ham çıktıyı kendisi yazan taşıyıcılar (CLI satırı); diğerlerinde normalize olay yazılır. */
const HAM_KENDI_YAZAN: ReadonlySet<string> = new Set(['codex', 'agy']);

export interface YurutucuBaglami {
  depo: GorevDeposu;
  kota: HesapKotasi;
  olayYaz: (o: Olay) => void;
  kosularDizini: string;
  ciktilarDizini: string;
  saat: () => number;
  log: (satir: string) => void;
  kancalar?: KosuKancalari;
  zamanAsimiPayiMs?: number;
  depoBosMu?: () => boolean;
  /** ofis.yaml dizini: kurum bilgisi (`kurumlar/<id>/BILGI.md`) buradan okunur. */
  ofisKoku?: string;
}

export interface KosuIsi {
  runId: string;
  gorevId: string;
  adimId: string;
  deneme: number;
  profil: SabitProfil;
  prompt: string;
  resumeSessionId?: string;
  /** Bitmiş göreve kullanıcının yanıtı (prompt'a girer; rapora da yazılır). */
  yanit?: string;
  adaptor: Adaptor;
}

export interface KosuBitisSonucu {
  durum: KosuKayitDurumu;
  neden: KosuNedeni;
  oturumId: string | null;
  /** Koşunun rapor metni (zincirde sonraki adımın girdisi, §11.2). */
  rapor: string;
  /** Son `done` seçenekli soru taşıdı: ajan kullanıcının seçimini bekliyor (zincir ilerlemez). */
  soru?: boolean;
}

export interface CalisanKosu {
  readonly isi: KosuIsi;
  readonly bitti: Promise<KosuBitisSonucu>;
  /** `iptal` kullanıcı isteği; `interrupted` host kapanışı (devam edilebilir). */
  durdur(neden: 'iptal' | 'interrupted'): Promise<void>;
  mesajGonder(metin: string): 'iletildi' | 'kapali' | 'mesgul' | 'desteklenmiyor';
  yumusakKes(metin: string): Promise<boolean>;
  mudahaleMesgul(): boolean; // koşu başlıyor ya da yumuşak kesme sürüyor
  onayCoz(reqId: string, izin: boolean): boolean;
  gitOnayiBekliyor(bekliyor: boolean): void;
}

function sonucNedeni(s: KosuSonucu, bekci: TavanBekcisi['neden'], istenen: 'iptal' | 'interrupted' | null): [KosuKayitDurumu, KosuNedeni] {
  if (bekci !== null) return ['hata', bekci];
  if (istenen === 'interrupted') return ['interrupted', 'interrupted'];
  if (istenen === 'iptal' || s.durum === 'iptal') return ['iptal', 'iptal'];
  if (s.durum === 'tamam') return ['bitti', 'tamam'];
  if (s.durum === 'zamanAsimi') return ['hata', 'zamanAsimi'];
  if (s.durum === 'limitli') return ['limit_bekliyor', 'limitli'];
  return ['hata', 'hata'];
}

/** Koşu boyunca gözlenen bitiş kanıtı (D9 kosu.ts:111): dış eylem reddi tek bitiş nedeni mi. */
export interface DisRetKaniti {
  /** Sağlayıcı işi bitirdiğini bildirdi (`done` olayı). */
  tamamlandi: boolean;
  /** Ret dışı bağımsız sağlayıcı hatası görüldü (bağlantı kopması, sağlayıcı hatası …). */
  bagimsizHata: boolean;
}

/** Retle birlikte gelen ve bağımsız hata sayılmayan hata kodları (ret bildirimi, öğe hatası, çıkış kodu). */
// agy reddi `izin_deny` / `izin_ask` / `izin_ret` koduyla gelir (adapters/agy/olayAyristir.ts).
const RET_ESLIK_KODLARI: ReadonlySet<string> = new Set([
  'izin_reddedildi', 'izin_deny', 'izin_ask', 'izin_ret', 'oge_hatasi', 'surec',
]);

/** Koşu olayından kanıtı günceller. Kodsuz ya da bilinmeyen kodlu hata bağımsız sayılır (fail-closed). */
export function disRetKanitiIsle(k: DisRetKaniti, o: KosuOlayi): void {
  if (o.type === 'done') k.tamamlandi = true;
  else if (o.type === 'error' && !RET_ESLIK_KODLARI.has(o.kod ?? '')) k.bagimsizHata = true;
}

/**
 * agy/Codex yalnız kartlı dış eylem (push, deploy, yayın) reddettiyse koşu hata değildir: iş bitti,
 * eylem karta dönüşür (kalkan/disRet.ts). Sağlayıcı işi bitirdiğini bildirmediyse ya da retten bağımsız
 * hata (ör. bağlantı koptu) görüldüyse sonuç olduğu gibi kalır; başka ret varsa da kalır.
 */
export function disRetDuzelt(saglayici: string, cwd: string, s: KosuSonucu, kanit: DisRetKaniti): KosuSonucu {
  if (s.durum !== 'hata' || !KARTLI_TASIYICILAR.has(saglayici) || !kanit.tamamlandi || kanit.bagimsizHata
    || !yalnizDisEylemReddi(s.reddedilenler, cwd)) return s;
  const kalan: KosuSonucu = { ...s, durum: 'tamam' };
  delete kalan.hata;
  return kalan;
}

/** Hassas görevin (`ozel`/`finans`) olay gövdesi kalıcı yazımdan önce boşaltılır (tür ve kimlik kalır). */
const HASSAS_BOS_ALANLAR: Readonly<Record<string, Readonly<Record<string, string | readonly never[]>>>> = {
  text: { text: '' },
  reasoning: { text: '' },
  done: { rapor: '', reddedilenler: [] },
  tool_use: { ad: '', ozet: '', akisAdi: '' },
  waiting_permission: { ozet: '' },
  error: { mesaj: '' },
  bilgi: { metin: '' },
};

/**
 * D9 kosu.ts:151: `task.sensitivity` `ozel`/`finans` olan görevin sağlayıcı olayı `ofis.db`'ye (ve oradan
 * yedeğe) içerik taşımaz: metin, rapor, araç adı/özeti, iş akışı adı ve hata metni boşalır. Rapor yalnız koşunun
 * kendi çıktı dosyasına yazılır.
 */
export function hassasOlay(o: KosuOlayi): KosuOlayi {
  const bos = HASSAS_BOS_ALANLAR[o.type];
  if (bos === undefined) return o;
  const kopya: Record<string, unknown> = { ...o };
  for (const [alan, deger] of Object.entries(bos)) if (alan in kopya) kopya[alan] = Array.isArray(deger) ? [] : deger;
  delete kopya['soru']; // done.soru düşer (seçenekli soru metni)
  delete kopya['yapilacaklar']; // bilgi.yapilacaklar düşer (madde metinleri)
  return kopya as KosuOlayi;
}

export function kosuBaslat(b: YurutucuBaglami, isi: KosuIsi, durumDegisti: () => void): CalisanKosu {
  const { runId, profil } = isi;
  let tutamac: KosuTutamaci | null = null;
  const araMesajlar: string[] = [];
  let girdiKapali = false;
  let istenen: 'iptal' | 'interrupted' | null = null;
  let temiz: TemizDepo | null = null;
  let preHead: string | null | undefined;
  let gercekKok: string | undefined;
  let pgid: number | undefined;
  let oturum: string | null = isi.resumeSessionId ?? null;
  let kartlar: KartGoruntusu | undefined;
  // Hassasiyet koşu başında okunur (ekli yanıt `is` → `ozel` yükseltmesi koşudan önce); okunamazsa hassas (fail-closed).
  let hassas: boolean;
  try {
    hassas = b.depo.gorev(isi.gorevId)?.sensitivity !== 'is';
  } catch {
    hassas = true;
  }
  const kanit: DisRetKaniti = { tamamlandi: false, bagimsizHata: false };
  const olay = (o: Olay) => {
    try {
      b.olayYaz(o);
    } catch {
      b.log('koşu olayı yazılamadı');
    }
  };
  const ofisOlayi = (type: 'adim.basladi' | 'adim.bitti' | 'adim.hata', durum: KosuKayitDurumu, neden?: KosuNedeni,
    uyari?: string) => olay({
    type, ts: b.saat(), gorevId: isi.gorevId, adimId: isi.adimId, runId, calisanId: profil.calisanId,
    ...(profil.projeId === null ? {} : { projeId: profil.projeId }), durum, ...(neden === undefined ? {} : { neden }),
    ...(uyari === undefined ? {} : { uyari }),
  });
  const bekci = new TavanBekcisi(profil.tavan, () => { void tutamac?.iptal(); }, b.zamanAsimiPayiMs);

  const hostCommit = profil.saglayici === 'codex' && profil.erisim === 'tam' && profil.hostCommit !== false;
  const tanim = tanimKur(profil, runId, isi.prompt, '', isi.resumeSessionId);
  tanim.ekTalimat = b.kancalar?.ekTalimat?.(tanim) ?? VARSAYILAN_EK_TALIMAT;
  if (hostCommit) {
    tanim.ekTalimat += '\n- Commit\'i host atar; sen commit atmaya çalışma.'
      + '\n- Dosyaları yalnız apply_patch ile düzenle (kabuk yönlendirmesiyle yazma); host yalnız bildirilen dosya değişikliklerini commit\'ler.'
      + '\n- Yerel Git kaydını host değerlendirecek. Raporun ilk satırına yaptığın işi özetle.';
  }

  const onaylar = new Set<string>();
  let soruVar = false;
  const yay = (ham: HamKayit | undefined) => (o: KosuOlayi): void => {
    const kalici: KosuOlayi = hassas ? { ...hassasOlay(o), hassas: true } : o;
    olay(kalici);
    disRetKanitiIsle(kanit, o);
    if (o.type === 'done') soruVar = o.soru !== undefined;
    if (ham !== undefined) void ham.yaz(JSON.stringify(kalici)).catch(() => undefined);
    if (o.sessionId !== undefined && o.sessionId !== oturum) {
      oturum = o.sessionId;
      b.depo.oturumYaz(runId, o.sessionId);
    }
    bekci.olay(o);
    if (o.type === 'started') {
      b.depo.kosuDurumu(runId, onaylar.size || b.depo.gitOnayiBekliyor(runId) ? 'onay_bekliyor' : 'calisiyor');
      if (o.pid !== undefined) pidKaydet(o.pid);
    } else if (o.type === 'rate_limit') {
      b.kota.kosuGozlemi(o);
    } else if (o.type === 'waiting_permission' || o.type === 'permission_resolved') {
      const bekliyor = o.type === 'waiting_permission';
      bekci.onayBekle(o.reqId, bekliyor);
      if (bekliyor) onaylar.add(o.reqId);
      else onaylar.delete(o.reqId); // Yerel ve uzak yanıt beklemeyi kapatır.
      b.depo.kosuDurumu(runId, onaylar.size || b.depo.gitOnayiBekliyor(runId) ? 'onay_bekliyor' : 'calisiyor');
      durumDegisti();
    }
  };
  const pidKaydet = (pid: number) => {
    pgid = pid;
    b.depo.pidYaz(runId, pid);
    void surecBaslangici(pid).then(async (ms) => {
      if (ms !== null) await pidKaydiYaz(b.kosularDizini, runId, { pid, pgid: pid, baslangicMs: ms, hostPid: process.pid });
    }).catch(() => b.log('pid kaydı yazılamadı'));
  };

  const calistir = async (): Promise<KosuBitisSonucu> => {
    const baslangic = b.saat();
    let sonuc: KosuSonucu;
    let ham: HamKayit | undefined;
    try {
      await Promise.resolve(); // Tutamaç kayıtlı olmadan koşu kancası başlamaz.
      if (istenen !== null) throw new Error('Koşu başlamadan durduruldu');
      if (hostCommit && b.depoBosMu?.() === true) {
        try {
          gercekKok = realpathSync(tanim.cwd);
          temiz = await temizDepoyuSabitle(gercekKok);
        } catch {
          b.log('yerel commit için depo doğrulanamadı');
        }
      }
      const once = await b.kancalar?.once?.(tanim);
      // Rolün iş tanımı (çalışan klasörü CLAUDE.md); okuma hatası koşuyu düşürmez.
      const isTanimi = await calisanIsTanimi(tanim, profil).catch(() => null);
      if (isTanimi !== null) tanim.ekTalimat += `\n\n${isTanimi}`;
      // Kurumun sesi/hedef kitlesi (kurumlar/<kurumId>/BILGI.md); okuma hatası koşuyu düşürmez.
      const kurum = await kurumBilgisi(tanim, profil.kurumId, b.ofisKoku).catch(() => null);
      if (kurum !== null) tanim.ekTalimat += `\n\n${kurum}`;
      preHead = once?.preHead;
      if (istenen !== null) throw new Error('Koşu başlamadan durduruldu');
      b.depo.kosuBasladi(runId, baslangic, once ?? {});
      b.depo.adimDurumu(isi.adimId, 'calisiyor');
      ofisOlayi('adim.basladi', 'basliyor');
      if (!HAM_KENDI_YAZAN.has(profil.saglayici)) {
        ham = await HamKayit.ac(b.kosularDizini, runId).catch(() => undefined);
      }
      // Kalkansız taşıyıcıda ofis kartları özetlenip yedeklenir; hata koşuyu düşürmez.
      if (KARTLI_TASIYICILAR.has(profil.saglayici) && b.ofisKoku !== undefined) {
        kartlar = await kartGoruntusuAl(b.ofisKoku, b.kosularDizini, runId).catch(() => {
          b.log('ofis kartı yedeği alınamadı');
          return undefined;
        });
      }
      if (istenen !== null) throw new Error('Koşu başlamadan durduruldu');
      tutamac = isi.adaptor.baslat(tanim, yay(ham));
      if (bekci.neden !== null) void tutamac.iptal();
      sonuc = await tutamac.bitti;
    } catch (e) {
      sonuc = { durum: istenen === null ? 'hata' : 'iptal', rapor: '', cikisKodu: null, reddedilenler: [],
        hata: redact(e instanceof Error ? e.message : 'Koşu başlatılamadı') };
    } finally {
      girdiKapali = true;
      bekci.kapat();
      await ham?.kapat().catch(() => undefined);
    }
    return bitir(baslangic, sonuc);
  };

  const bitir = async (baslangic: number, hamSonuc: KosuSonucu): Promise<KosuBitisSonucu> => {
    const s = disRetDuzelt(profil.saglayici, tanim.cwd, hamSonuc, kanit);
    const [durum, neden] = sonucNedeni(s, bekci.neden, istenen);
    const bekleyenEylem = neden === 'tamam' && KARTLI_TASIYICILAR.has(profil.saglayici)
      ? disRetler(s.reddedilenler, tanim.cwd).length : 0;
    const kartFarki = kartlar === undefined ? null : await kartFarkiBul(kartlar).catch(() => {
      b.log('ofis kartları karşılaştırılamadı');
      return null;
    });
    const uyari = uyariBirlestir([bekleyenEylem > 0 ? `${bekleyenEylem} eylem onay bekliyor` : undefined,
      kartFarki === null ? undefined : kartUyarisi(kartFarki)]);
    const kartDetayi = kartFarki === null || kartlar === undefined ? undefined : kartRaporu(kartFarki, kartlar);
    const bitis = b.saat();
    const depoSakin = () => b.depoBosMu?.() === true && (pgid === undefined || !grupCanli(pgid));
    let degisiklik: string | undefined;
    let yerelKayit = false;
    if (depoSakin() && (preHead !== undefined || temiz !== null)) {
      try {
        if (gercekKok && temiz && neden === 'tamam') {
          const kosuYollari = tutamac?.degisenYollar?.() ?? null;
          yerelKayit = await yerelCommit(gercekKok, temiz, s.rapor, () => istenen === null && depoSakin(), kosuYollari);
        }
        const onceki = preHead === undefined ? temiz?.head : preHead;
        if (onceki != null) degisiklik = (await degisiklikOzeti(tanim.cwd, onceki)).slice(0, 12_000);
      } catch {
        b.log('koşu sonrası git denetimi tamamlanamadı');
      }
    }
    const k = s.kullanim;
    const kullanim = k === undefined ? bekci.kullanim
      : { tokIn: k.in, tokOut: k.out, tokCache: k.cache ?? null, maliyet: k.costUsd ?? bekci.kullanim.maliyet };
    oturum = s.sessionId ?? oturum;
    if (neden === 'limitli') b.kota.limitIsaretle(profil.hesapId, null);
    const hata = neden === 'tamam' ? null
      : neden === 'tavanAsildi' ? 'Görev tavanı (bütçe) aşıldı; koşu durduruldu.'
        : neden === 'zamanAsimi' ? `Zaman aşımı (${profil.tavan.zamanAsimiDk} dk); süreç grubu durduruldu.`
          : (s.hata ?? null);
    const raporYolu = await raporEkle(b.ciktilarDizini, {
      gorevId: isi.gorevId, runId, deneme: isi.deneme, calisanId: profil.calisanId, projeId: profil.projeId,
      saglayici: profil.saglayici, hesapId: profil.hesapId, model: profil.model, neden, baslangic, bitis,
      ...kullanim, reddedilenler: s.reddedilenler, hata, metin: s.rapor,
      ...(degisiklik === undefined ? {} : { degisiklik }), ...(isi.yanit === undefined ? {} : { yanit: isi.yanit }),
      ...(araMesajlar.length === 0 ? {} : { araMesajlar }),
      ...(hostCommit && neden === 'tamam' ? { yerelKayit } : {}),
      ...(uyari === undefined ? {} : { uyari: kartDetayi === undefined ? uyari : `${uyari}\n${kartDetayi}` }),
    }).catch(() => {
      b.log('rapor yazılamadı');
      return null;
    });
    b.depo.kosuBitti(runId, { durum, bitis, oturumId: oturum, ...kullanim, raporYolu });
    b.depo.adimDurumu(isi.adimId, durum);
    const degisenYollar = tutamac?.degisenYollar?.();
    await b.kancalar?.sonra?.(tanim, s, { ...(degisenYollar === undefined ? {} : { degisenYollar }), oturumId: oturum })
      .catch(() => b.log('koşu sonrası kanca başarısız'));
    ofisOlayi(durum === 'bitti' ? 'adim.bitti' : 'adim.hata', durum, neden, uyari);
    return { durum, neden, oturumId: oturum, rapor: s.rapor, ...(soruVar ? { soru: true } : {}) };
  };

  const bitti = calistir();
  return {
    isi,
    bitti,
    mesajGonder(metin) {
      if (hassas || girdiKapali || istenen !== null) return hassas ? 'desteklenmiyor' : 'kapali';
      if (tutamac === null || tutamac.mudahaleMesgul?.() === true) return 'mesgul';
      const sonuc = tutamac.mesajGonder?.(araMesajPromptu(metin)) ?? 'desteklenmiyor';
      if (sonuc === 'iletildi') araMesajlar.push(metin);
      return sonuc;
    },
    async yumusakKes(metin) {
      if (hassas || girdiKapali || istenen !== null || !await tutamac?.yumusakKes?.(yonlendirmePromptu(metin))) return false;
      araMesajlar.push(metin);
      bekci.sureyiYenile();
      return true;
    },
    mudahaleMesgul: () => !girdiKapali && istenen === null && (tutamac === null || tutamac.mudahaleMesgul?.() === true),
    async durdur(neden) {
      istenen ??= neden;
      await tutamac?.iptal();
      await bitti.catch(() => undefined);
    },
    gitOnayiBekliyor(bekliyor) {
      bekci.onayBekle('git', bekliyor);
      tutamac?.gitOnayiBekliyor?.(bekliyor);
    },
    onayCoz(reqId, izin) {
      if (tutamac === null) return false;
      tutamac.onayCoz(reqId, izin);
      return true;
    },
  };
}
