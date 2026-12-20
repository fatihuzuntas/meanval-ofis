// Gömülü Claude terminali kurulumu (plan 8): depo, akış, kanca RPC, geçmiş, servis, iş girişi ve zsh kabuğu kurulur, 16 terminal.*
// metodu kaydedilir (secim, baslat, isVer, liste, disGecmis, surdur, abone, birak, onay, yaz, boyut, ekle, kapat, izle, kabukBaslat, kabukListe). Açılışta yarım kalan `canli` kayıtlar `kesildi` olur ve kesilen oturumların kosular/<termId>
// dizinleri (ekler dahil) sahiplik doğrulanarak silinir; kayıt modu değişimi akışa iletilir; kapanışta PTY'ler
// sonlandırılır. Kurulum süreç başlatmaz, node-pty'yi ilk terminalde yükler.
import { lstatSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type {
  OfisYaml, TerminalBaslatParams, TerminalBaslatSonucu, TerminalHedef, TerminalOturumDurumu,
} from '@ofis/contracts';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { ConfigYukleyici } from '../config/yukleyici.js';
import type { Db } from '../db.js';
import type { EkServisi } from '../ekler/servis.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { KaynakKoruma, PtyDuraklamaBildirimi } from '../kaynak/izleyici.js';
import type { GmRouter } from '../orkestrasyon/router.js';
import { SAGLAYICILAR, type RuntimeBinleri } from '../saglayicilar.js';
import type { OfisYamlBagi } from '../showcase/bag.js';
import type { SimdiServisi } from '../simdi/servis.js';
import type { AcmaGirdisi } from '../terminal/acilis.js';
import { TerminalAkisi } from '../terminal/akis.js';
import { BostaKapatici, TERMINAL_BOSTA_KAPAT_ACIK } from '../terminal/bostaKapat.js';
import { terminalAyariYaz } from '../terminal/ayar.js';
import { terminalEkBagla } from '../terminal/ekDizini.js';
import { TerminalEkranAynasi } from '../terminal/ekranAyna.js';
import { calismaKokuCoz, kisiselKonuEslemesi } from '../terminal/calismaAlani.js';
import { TerminalDepo } from '../terminal/depo.js';
import { TerminalGecmisi } from '../terminal/gecmis.js';
import { TerminalIsGirisi, type TerminalIsKapisi } from '../terminal/isGirisi.js';
import { KabukServisi } from '../terminal/kabuk.js';
import { terminalKancaRpcKur } from '../terminal/kancaRpc.js';
import type { GecmisKaynagi } from '../terminal/listeCocugu.js';
import { terminalMcpKur } from '../terminal/mcp.js';
import {
  ciktiKanitiSarmala, TerminalMobilDurumu, type TerminalDinleyici, type TerminalMobilKaynagi,
} from '../terminal/mobilDurum.js';
import { nodePtyBaslatici, type PtyBaslatici } from '../terminal/pty.js';
import { terminalRpcKaydet } from '../terminal/rpc.js';
import { TerminalServisi } from '../terminal/servis.js';
import { projeYeniRpcKaydet, YeniProjeServisi } from '../terminal/yeniProje.js';
import { sdkYuvalari, terminalYuvalari } from '../terminal/yuva.js';
import { bagsizDizinMi, terminalEkKoku, type OfisYollari } from '../yollar.js';
import { kosuHesapDizini } from './adaptorler.js';

export interface TerminalKurulumu {
  sunucu: IpcSunucusu;
  db: Db;
  kayitModu: KayitModu;
  /** `gelistirme` terminal MCP'sinin Keychain servis adını seçer (yoksa üretim). */
  yollar: Pick<OfisYollari, 'veri' | 'hostSock' | 'ofisYaml'> & Partial<Pick<OfisYollari, 'gelistirme'>>;
  etkin: () => OfisYaml | null;
  runtime: RuntimeBinleri | null;
  gm: Pick<GmRouter, 'hedefOner'>;
  ekler?: Pick<EkServisi, 'terminaleBagla'>;
  simdi?: Pick<SimdiServisi, 'terminalPidleriBagla'>;
  /** Terminal yuvası boşalınca SDK kuyruğu (orkestra.pompala). */
  pompala?: () => void;
  log: (satir: string) => void;
  saat?: () => number;
  ptyBaslat?: PtyBaslatici;
  /** Testte dış geçmiş kaynağı (varsayılan SDK çocuk süreci). */
  gecmisKaynagi?: GecmisKaynagi;
  /** Testte iş girişi beklemeleri (varsayılan setTimeout). */
  isBekle?: (ms: number) => Promise<void>;
  /** Disk/bellek koruması ve PTY duraklama gözlemcisi (yoksa testlerde devre dışı). */
  kaynak?: KaynakKoruma & { ptyDuraklama?(olay: PtyDuraklamaBildirimi): void };
  /** Yeni proje önerisi/onayı (proje.yeniOner / proje.yeniKarar) için ofis.yaml bağı. */
  yamlBagi?: OfisYamlBagi;
  /** Onay sonrası ofis.yaml sıcak yüklemesi. */
  yukleyici?: Pick<ConfigYukleyici, 'yukle'> | null;
  /** Onay sonrası config.degisti olayını ve bağlı servisleri tetikler. */
  configDegisti?: () => void;
  /** Testte ev dizini. */
  ev?: string;
}

export interface TerminalKatmani {
  servis: TerminalServisi;
  /** zsh kabukları (kalkansız, DB'siz, Cep'siz; yalnız bellekte). */
  kabuk: KabukServisi;
  /** Telefon görünümü (Cep is.liste terminal satırları ve push; içeriksiz) ve iş girişi (is.gonder/yanitla/durdur). */
  mobil: TerminalMobilKaynagi & TerminalIsKapisi;
  /** İş ilanı taraması için yeni oturum (servis kayıt modunu kendisi denetler); `ic` ilan kipi kalkanını açar. */
  baslat(p: TerminalBaslatParams, ic?: Pick<AcmaGirdisi, 'ilanKipi' | 'chromeZorunlu'>): Promise<TerminalBaslatSonucu>;
  oturumKapat(termId: string): { ok: boolean };
  /** Hedefin çalışma kökü (kişiselde klasörü oluşturur); iş ilanı taraması talimatı için. */
  kokCoz(hedef: TerminalHedef): Promise<string>;
  /** Hesabın Chrome yuvası boş mu (terminal ve SDK koşuları birlikte). */
  chromeBos(hesapId: string): Promise<boolean>;
  oturumDurumu(termId: string): TerminalOturumDurumu | undefined;
  canliSayisi(): number;
  kapat(): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Kesilen oturumların `<kok>/<termId>` dizinleri silinir (kök: `kosular` ayar dizinleri ya da `<veri>-ekler`).
 * Eski düzendeki `kosular/<termId>/ekler` de ayar diziniyle gider. Senkron: RPC kaydından önce
 * biter, sürdürülen oturumun yeni dizinini silemez. Yalnız bu kullanıcıya ait gerçek dizin (bağ değil) silinir;
 * yarıda kalırsa sonraki açılış kalanı siler (idempotent).
 */
export function kesilenDizinleriTemizle(depo: TerminalDepo, kokDizini: string, uid = process.getuid?.()): number {
  let silinen = 0;
  for (const o of depo.liste()) {
    if (o.durum === 'canli' || !UUID.test(o.termId)) continue;
    const dizin = join(kokDizini, o.termId);
    try {
      const bilgi = lstatSync(dizin);
      if (!bilgi.isDirectory() || (uid !== undefined && bilgi.uid !== uid)) continue;
      rmSync(dizin, { recursive: true, force: true });
      silinen += 1;
    } catch {
      // Dizin yok ya da silinemedi: sonraki açılışta yeniden denenir.
    }
  }
  return silinen;
}

export function terminalKur(k: TerminalKurulumu): TerminalKatmani {
  const saat = k.saat ?? Date.now;
  const depo = new TerminalDepo(k.db);
  const kosularDizini = join(k.yollar.veri, 'kosular');
  // Host çöktüyse DB'de `canli` kalan oturum sürdürmeyi kilitlemesin; dizinleri ve ekleri temizlenir.
  const kesilen = depo.acilistaKesilenleriIsaretle(saat());
  if (kesilen > 0) k.log(`terminal: ${kesilen} yarım oturum kesildi olarak işaretlendi`);
  // Ek kökü bağa dönmüşse altı silinmez (bağ izlenmez); kök her açılışta ve ekte onarılır.
  const ekKoku = terminalEkKoku(k.yollar.veri);
  const temizlenen = kesilenDizinleriTemizle(depo, kosularDizini) + (bagsizDizinMi(ekKoku) ? kesilenDizinleriTemizle(depo, ekKoku) : 0);
  if (temizlenen > 0) k.log(`terminal: ${temizlenen} kesik oturum dizini temizlendi`);
  // Nesil tabanı saat: host yeniden başlasa da aynı termId'nin nesli geri gitmez.
  const duraklama = k.kaynak?.ptyDuraklama !== undefined
    ? { duraklamaBildir: (o: PtyDuraklamaBildirimi) => k.kaynak?.ptyDuraklama?.(o) } : {};
  const akis = new TerminalAkisi({ kayitModuAcik: () => k.kayitModu.acik, modRev: () => k.kayitModu.rev, nesilTabani: saat(), saat, ...duraklama });
  const kokCoz = (hedef: TerminalHedef): Promise<string> =>
    calismaKokuCoz(hedef, { veri: k.etkin(), ofisYamlYolu: k.yollar.ofisYaml, db: k.db, ...(k.ev === undefined ? {} : { ev: k.ev }) });
  const hesapDizini = (hesapId: string): string | undefined => kosuHesapDizini(k.etkin(), hesapId);
  const yuvalar = terminalYuvalari(k.db);
  let servis: TerminalServisi | null = null;
  const mobil = new TerminalMobilDurumu({ depo, saat, acilistaKesilen: kesilen });
  const uzaktanCanli = new Map<string, boolean>();
  // Boşta kapatma taraması bayrakla açılır. Olay bağlantıları hazır durur.
  const bosta = new BostaKapatici({
    saat, onayda: (termId) => mobil.yazilabilirlik(termId) === 'onayda',
    kapat: (termId) => { if (servis?.kapat(termId).ok) k.log('terminal: boşta kalan oturum kapatıldı'); },
  });
  const dinleyici: TerminalDinleyici = {
    acildi(o) {
      if (o.uzaktan) uzaktanCanli.set(o.termId, false);
      bosta.acildi(o.termId);
      mobil.acildi(o);
    },
    girdi(termId, veri) {
      bosta.girdi(termId);
      mobil.girdi(termId, veri);
    },
    kapandi(termId, durum, kullanici) {
      uzaktanCanli.delete(termId);
      bosta.kapandi(termId);
      mobil.kapandi(termId, durum, kullanici);
    },
  };
  // Onay sonrası çıktı kanıtı: PTY bayt sayısı ve boyut değişimi telefon durumuna gider (içerik gitmez).
  // Ekran aynası Cep'in istediği görünen ekranı bellekte tutar (terminal.ekran.iste).
  const hamPty = k.ptyBaslat ?? nodePtyBaslatici();
  const ayna = new TerminalEkranAynasi();
  const ptyBaslat: PtyBaslatici = (bin, args, sec) => {
    const p = hamPty(bin, args, sec);
    const termId = sec.env.OFIS_TERM_ID;
    return termId === undefined ? p : ciktiKanitiSarmala(ayna.sarmala(p, termId, sec.cols, sec.rows), termId, mobil);
  };
  const kanca = terminalKancaRpcKur(k.sunucu, k.yollar.hostSock, (termId, olay) => {
    servis?.kancaOlayi(termId, olay);
    bosta.olay(termId, olay);
    mobil.olay(termId, olay);
  }, { veriDizini: k.yollar.veri });
  const gecmis = new TerminalGecmisi({
    depo, kayitModu: k.kayitModu, kokCoz, hesapDizini, canliMi: (sessionId) => yuvalar.canliSessionMi(sessionId),
    ...(k.gecmisKaynagi === undefined ? {} : { kaynak: k.gecmisKaynagi }),
  });
  const ekler = k.ekler;
  const kurulan = new TerminalServisi({
    depo, akis, gecmis, kanca, yuvalar, kokCoz, hesapDizini, kisiselKonular: () => kisiselKonuEslemesi(k.etkin()),
    sdkYuvalari: () => sdkYuvalari(k.db, kosularDizini),
    kayitModuAcik: () => k.kayitModu.acik,
    etkin: k.etkin,
    secim: {
      etkin: k.etkin, hedefOner: (soru) => k.gm.hedefOner(soru), veriDizini: k.yollar.veri, ofisYamlYolu: k.yollar.ofisYaml,
      db: k.db, ...(k.ev === undefined ? {} : { ev: k.ev }),
    },
    claudeBin: () => {
      if (k.runtime === null) throw new Error('runtime.json yok');
      return SAGLAYICILAR.claude.bin(k.runtime);
    },
    veriDizini: k.yollar.veri,
    ofisKoku: dirname(k.yollar.ofisYaml),
    ptyBaslat,
    ayarYaz: (sec) => terminalAyariYaz({ ...sec, log: k.log }),
    mcp: terminalMcpKur({ etkin: k.etkin, gelistirme: k.yollar.gelistirme === true, log: k.log }),
    ...(ekler === undefined ? {} : { ekBagla: (ekId: string, dizin: string) => terminalEkBagla((id, d) => ekler.terminaleBagla(id, d), ekId, dizin) }),
    ...(k.pompala === undefined ? {} : { yuvaBirakildi: k.pompala }),
    log: k.log,
    saat,
    dinleyici,
    ...(k.kaynak === undefined ? {} : { kaynak: k.kaynak }),
  });
  servis = kurulan;
  const kapi = new TerminalIsGirisi({
    servis: kurulan, mobil, yuvalar, depo, kokCoz, kayitModuAcik: () => k.kayitModu.acik, ayna, saat, log: k.log,
    ...(k.isBekle === undefined ? {} : { bekle: k.isBekle }),
  });
  // Kabuk ham PTY'yi kullanır: ayna ve çıktı kanıtı (Cep) dışında kalır.
  const kabuk = new KabukServisi({
    akis, ptyBaslat: hamPty, kokCoz, etkin: k.etkin, kayitModuAcik: () => k.kayitModu.acik, log: k.log, saat,
    ...(k.kaynak === undefined ? {} : { kaynak: k.kaynak }),
  });
  terminalRpcKaydet(k.sunucu, kurulan, akis, kapi, kabuk);
  const yeniProje = k.yamlBagi === undefined ? null : new YeniProjeServisi({
    db: k.db, bag: k.yamlBagi, yukleyici: k.yukleyici ?? null,
    ...(k.configDegisti === undefined ? {} : { configDegisti: k.configDegisti }),
    isVer: (p) => kapi.isVer(p), kayitModuAcik: () => k.kayitModu.acik, veriDizini: k.yollar.veri,
    ...(k.ev === undefined ? {} : { ev: k.ev }), saat,
  });
  if (yeniProje !== null) projeYeniRpcKaydet(k.sunucu, yeniProje);
  // Kayıt modu kapanınca duraklatılmış PTY'ler yeniden değerlendirilir; açılınca RC'li canlı oturumlar kapatılır.
  const modBirak = k.kayitModu.degisince(() => {
    try {
      if (!k.kayitModu.acik) return;
      for (const [termId, kapatmaIstendi] of uzaktanCanli) {
        if (kapatmaIstendi) continue;
        uzaktanCanli.set(termId, true);
        if (kurulan.kapat(termId).ok || !uzaktanCanli.has(termId)) continue;
        if (!kurulan.kapat(termId).ok && uzaktanCanli.has(termId)) uzaktanCanli.set(termId, false);
      }
    } finally {
      akis.kayitModuDegisti();
    }
  });
  k.simdi?.terminalPidleriBagla(() => kurulan.pidler());
  const bostaBirak = TERMINAL_BOSTA_KAPAT_ACIK ? bosta.baslat() : () => undefined;
  return {
    servis: kurulan,
    kabuk,
    mobil: {
      acilistaKesilen: mobil.acilistaKesilen,
      oturumlar: (esik, sinir) => mobil.oturumlar(esik, sinir),
      dinle: (fn) => mobil.dinle(fn),
      adres: (termId) => mobil.adres(termId),
      isVer: (p) => kapi.isVer(p, { bellekMuaf: true }),
      mesaj: (termId, metin, ekler) => kapi.mesaj(termId, metin, ekler, { bellekMuaf: true }),
      durdur: (termId, metin, kosul) => kapi.durdur(termId, metin, kosul),
      kayitli: (termId) => kapi.kayitli(termId),
      sonradanAcildi: (esik) => kapi.sonradanAcildi(esik),
      ekran: (termId) => kapi.ekran(termId),
      tus: (termId, tus) => kapi.tus(termId, tus),
      kapat: (termId) => kapi.kapat(termId),
    },
    baslat: (p, ic) => kurulan.baslat(p, ic),
    oturumKapat: (termId) => kurulan.kapat(termId),
    kokCoz,
    chromeBos: async (hesapId) => yuvalar.tarayiciBos(hesapId, await sdkYuvalari(k.db, kosularDizini)),
    oturumDurumu: (termId) => depo.getir(termId)?.durum,
    canliSayisi: () => kurulan.canliSayisi,
    async kapat() {
      modBirak();
      bostaBirak();
      yeniProje?.kapat();
      uzaktanCanli.clear();
      kabuk.hepsiniKapat();
      await kurulan.hepsiniKapat();
      ayna.hepsiniKapat();
    },
  };
}
