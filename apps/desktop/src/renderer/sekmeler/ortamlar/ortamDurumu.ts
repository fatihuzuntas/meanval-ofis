// Ortamlar sekmesi saf mantığı: durum → ton eşlemesi, sıralama, özet sayıları.
import type { CoolifyPaneli, CoolifySorun, CoolifySorunNedeni, CoolifyUygulamasi, HijyenRaporu, HijyenUyarisi } from '@ofis/contracts';
import { aramaEslesir, aramaSozcukleri } from '../../ortak/arama.js';
import { kurumAdi, type KurumBilgisi } from '../../ortak/kurumlar.js';
import { enKotuTon, TON_ONCELIGI, type Ton } from '../../tasarim/ton.js';

export const SAGLIK = { saglikli: 'Sağlıklı', sagliksiz: 'Sağlıksız', healthcheck_yok: 'Sağlık denetimi yok', bilinmiyor: 'Bilinmiyor' };
export const UYGULAMA = {
  running: 'Çalışıyor', exited: 'Sonlandı', degraded: 'Kısıtlı çalışıyor', restarting: 'Yeniden başlıyor',
  starting: 'Başlıyor', stopped: 'Durdu', unknown: 'Bilinmiyor',
};
export const DEPLOY = {
  queued: 'Kuyrukta', in_progress: 'Sürüyor', finished: 'Tamamlandı',
  failed: 'Başarısız', cancelled: 'İptal edildi', unknown: 'Bilinmiyor',
};
export const HIJYEN: Record<HijyenUyarisi['tur'], string> = {
  duz_metin_sir: 'Düz metin sır', yedek: 'Yedek dosya', izlenen_env: 'Git’te izlenen ortam dosyası',
  izlenen_dokum: 'Git’te izlenen döküm', env_yigini: 'Ortam dosyası yığını', git_yok: 'Git kaydı yok',
  egitim_belirsiz: 'Eğitim ayarı belirsiz', ayristirma: 'Ayrıştırma hatası', okunamadi: 'Dosya okunamadı',
  global_coolify_mcp: 'Global Coolify MCP',
};
export const SORUN: Record<CoolifySorunNedeni, string> = {
  anahtar_yok: 'Okuma anahtarı Keychain’de bulunamadı.',
  yetki: 'Panel okuma anahtarını kabul etmedi.',
  erisilemedi: 'Panele erişilemedi.',
  zaman_asimi: 'Panel zamanında yanıt vermedi.',
  sunucu_hatasi: 'Panel sunucu hatası döndürdü.',
  hiz_siniri: 'Panel istek sınırına ulaştı; bekleme süresinden sonra yeniden denenecek.',
  desteklenmiyor: 'Panelin sürümü ya da adresi desteklenmiyor.',
};

export function sorunMetni(s: CoolifySorun): string {
  const metin = SORUN[s.neden];
  return s.httpDurum === null ? metin : `${metin.slice(0, -1)} (HTTP ${s.httpDurum}).`;
}

export interface DurumBilgisi { ton: Ton; etiket: string }

export function uygulamaDurumu(u: CoolifyUygulamasi): DurumBilgisi {
  const deploy = u.sonDeploy?.deploymentStatus;
  if (u.durum === 'exited') return { ton: 'hata', etiket: 'Sonlandı' };
  if (u.saglik === 'sagliksiz') return { ton: 'hata', etiket: 'Sağlıksız' };
  if (deploy === 'queued' || deploy === 'in_progress') return { ton: 'surec', etiket: 'Dağıtılıyor' };
  if (u.durum === 'starting') return { ton: 'surec', etiket: 'Başlıyor' };
  if (u.durum === 'restarting') return { ton: 'surec', etiket: 'Yeniden başlıyor' };
  if (u.durum === 'degraded') return { ton: 'uyari', etiket: 'Kısıtlı çalışıyor' };
  if (deploy === 'failed') return { ton: 'uyari', etiket: 'Son dağıtım başarısız' };
  if (u.durum === 'stopped') return { ton: 'durgun', etiket: 'Durdu' };
  if (u.durum === 'unknown') return { ton: 'bilinmiyor', etiket: 'Bilinmiyor' };
  return { ton: 'iyi', etiket: 'Çalışıyor' };
}

export function panelTonu(p: CoolifyPaneli): Ton {
  if (p.sorun != null) return 'hata';
  if (p.durum === 'incelenmedi') return 'bilinmiyor';
  if (p.uygulamalar.length === 0) return 'durgun';
  const en = enKotuTon(p.uygulamalar.map((u) => uygulamaDurumu(u).ton));
  return p.stale ? enKotuTon([en, 'uyari']) : en;
}

/** Sorunlu üstte; `sira` özgün indekstir (kayıt modu "Uygulama N" için). */
export function uygulamalariSirala(liste: readonly CoolifyUygulamasi[]): { uygulama: CoolifyUygulamasi; sira: number }[] {
  return liste
    .map((uygulama, sira) => ({ uygulama, sira }))
    .sort((a, b) =>
      TON_ONCELIGI[uygulamaDurumu(a.uygulama).ton] - TON_ONCELIGI[uygulamaDurumu(b.uygulama).ton]
      || (a.uygulama.ad ?? a.uygulama.uuid).localeCompare(b.uygulama.ad ?? b.uygulama.uuid, 'tr'));
}

/** Kararlı sıralama: en kötü ton üstte, eşitlikte özgün sıra. */
export function panelleriSirala(paneller: readonly CoolifyPaneli[]): CoolifyPaneli[] {
  return paneller
    .map((p, i) => ({ p, i, o: TON_ONCELIGI[panelTonu(p)] }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map((x) => x.p);
}

export interface OrtamOzetiSayilari {
  hata: number; uyari: number; surec: number; iyi: number; durgun: number; bilinmiyor: number;
  okunamayanPanel: number; incelenmeyenPanel: number; eskiPanel: number;
}

export function ortamOzeti(paneller: readonly CoolifyPaneli[]): OrtamOzetiSayilari {
  const s: OrtamOzetiSayilari = {
    hata: 0, uyari: 0, surec: 0, iyi: 0, durgun: 0, bilinmiyor: 0, okunamayanPanel: 0, incelenmeyenPanel: 0, eskiPanel: 0,
  };
  for (const p of paneller) {
    if (p.sorun != null) s.okunamayanPanel++;
    if (p.durum === 'incelenmedi') s.incelenmeyenPanel++;
    for (const u of p.uygulamalar) s[uygulamaDurumu(u).ton]++;
    if (p.stale && p.uygulamalar.length > 0 && p.sorun == null) s.eskiPanel++;
  }
  return s;
}

/** Arama: panel (kimlik/kurum) eşleşirse tüm uygulamaları kalır; yoksa yalnız eşleşen uygulamalar. `sabit`: bekleyen onay kartı olan uygulama uuid'leri, hiç gizlenmez. */
export function panelleriAramaSuz(
  paneller: readonly CoolifyPaneli[], sorgu: string, kurumlar: readonly KurumBilgisi[], sabit: ReadonlySet<string> = new Set(),
): CoolifyPaneli[] {
  const t = aramaSozcukleri(sorgu);
  if (t.length === 0) return [...paneller];
  const sonuc: CoolifyPaneli[] = [];
  for (const p of paneller) {
    const kurum = kurumAdi(kurumlar, p.kurumId);
    const ustEsler = aramaEslesir(t, [p.panelId, p.kurumId, kurum]);
    const uyg = ustEsler ? p.uygulamalar : p.uygulamalar.filter((u) => sabit.has(u.uuid)
      || aramaEslesir(t, [u.ad, u.uuid, p.panelId, kurum, ...u.fqdn, uygulamaDurumu(u).etiket, UYGULAMA[u.durum], SAGLIK[u.saglik]]));
    if (ustEsler || uyg.length > 0) sonuc.push({ ...p, uygulamalar: uyg });
  }
  return sonuc;
}

/** Arama: MCP çipleri (sağlayıcı, ad, tür) ve uyarılar (tür metni, proje/hesap, öneri, yol). */
export function hijyenAramaSuz(h: HijyenRaporu, sorgu: string): HijyenRaporu {
  const t = aramaSozcukleri(sorgu);
  if (t.length === 0) return h;
  return {
    ...h,
    mcp: h.mcp.filter((m) => aramaEslesir(t, [m.saglayici, m.ad, m.tur])),
    uyarilar: h.uyarilar.filter((u) => aramaEslesir(t, [HIJYEN[u.tur], u.projeId, u.hesapId, u.oneri, u.yol])),
  };
}
