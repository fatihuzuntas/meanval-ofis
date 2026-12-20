// ofis.yaml kurum ve çapraz referans kuralları.
import type { z } from 'zod';
import type { OfisYaml, SaglayiciSemasi } from './ofisYaml.js';

export const AYRILMIS_KURUM_KIMLIKLERI = ['meanval', 'kisisel'] as const;
export const MUSTERI_FINANSI_KURUMU = 'meanval' as const;

type Saglayici = z.infer<typeof SaglayiciSemasi>;

function hataEkle(ctx: z.RefinementCtx, path: Array<string | number>, message: string): void {
  ctx.addIssue({ code: 'custom', path, message });
}

function yinelenenIdDenetle(
  liste: ReadonlyArray<{ id: string }> | undefined,
  alan: Array<string | number>,
  ctx: z.RefinementCtx,
): Set<string> {
  const gorulen = new Set<string>();
  for (const [i, oge] of (liste ?? []).entries()) {
    if (gorulen.has(oge.id)) hataEkle(ctx, [...alan, i, 'id'], `Yinelenen kimlik: "${oge.id}"`);
    gorulen.add(oge.id);
  }
  return gorulen;
}

function hesapDenetle(
  hesapHaritasi: Map<string, Saglayici>,
  hesapId: string,
  saglayici: Saglayici,
  yol: Array<string | number>,
  ctx: z.RefinementCtx,
): void {
  const kayitli = hesapHaritasi.get(hesapId);
  if (!kayitli) hataEkle(ctx, yol, `Tanımsız hesap referansı: "${hesapId}"`);
  else if (kayitli !== saglayici) {
    hataEkle(ctx, yol, `Hesap sağlayıcısı (${kayitli}) beklenen sağlayıcı (${saglayici}) ile uyuşmuyor`);
  }
}

export function caprazReferansDenetle(veri: OfisYaml, ctx: z.RefinementCtx): void {
  const kurumAdlari = new Set(Object.keys(veri.kurumlar));
  for (const ayrilmis of AYRILMIS_KURUM_KIMLIKLERI) {
    const kurum = Object.hasOwn(veri.kurumlar, ayrilmis) ? veri.kurumlar[ayrilmis] : undefined;
    if (!kurum) hataEkle(ctx, ['kurumlar', ayrilmis], `Ayrılmış kurum kimliği zorunludur: "${ayrilmis}"`);
    else if (kurum.arsiv === true) hataEkle(ctx, ['kurumlar', ayrilmis, 'arsiv'], `Ayrılmış kurum arşivlenemez: "${ayrilmis}"`);
    if (ayrilmis === 'kisisel' && kurum?.prestijli === true) {
      hataEkle(ctx, ['kurumlar', ayrilmis, 'prestijli'], 'Kişisel kurum prestijli olamaz');
    }
  }

  // Proje tohumu tek kuruma aittir: aynı proje iki kurumda önerilemez.
  const tohumKurumu = new Map<string, string>();
  for (const [kurumId, kurum] of Object.entries(veri.kurumlar)) {
    for (const [i, projeId] of (kurum.projeTohumlari ?? []).entries()) {
      const onceki = tohumKurumu.get(projeId);
      if (onceki === undefined) tohumKurumu.set(projeId, kurumId);
      else if (onceki === kurumId) hataEkle(ctx, ['kurumlar', kurumId, 'projeTohumlari', i], `Yinelenen proje tohumu: "${projeId}"`);
      else hataEkle(ctx, ['kurumlar', kurumId, 'projeTohumlari', i], `Proje tohumu birden fazla kurumda: "${projeId}" ("${onceki}" kurumunda da var)`);
    }
  }

  const hesapHaritasi = new Map<string, Saglayici>();
  const chromeCihazlari = new Set<string>();
  for (const [i, hesap] of (veri.hesaplar ?? []).entries()) {
    if (hesapHaritasi.has(hesap.id)) hataEkle(ctx, ['hesaplar', i, 'id'], `Yinelenen hesap kimliği: "${hesap.id}"`);
    hesapHaritasi.set(hesap.id, hesap.saglayici);
    if (hesap.chromeCihazi === undefined) continue;
    if (hesap.saglayici !== 'claude') {
      hataEkle(ctx, ['hesaplar', i, 'chromeCihazi'], 'Chrome cihazı yalnız Claude hesabına atanabilir');
    }
    if (chromeCihazlari.has(hesap.chromeCihazi)) {
      hataEkle(ctx, ['hesaplar', i, 'chromeCihazi'], 'Chrome cihazı birden fazla hesaba atanamaz');
    }
    chromeCihazlari.add(hesap.chromeCihazi);
  }

  const odaIdleri = yinelenenIdDenetle(veri.odalar, ['odalar'], ctx);
  for (const [i, oda] of (veri.odalar ?? []).entries()) {
    if (oda.kurum === undefined) continue;
    if (oda.tur === 'ortak-proje') {
      hataEkle(ctx, ['odalar', i, 'kurum'], 'Ortak proje odasına kurum atanamaz');
    } else if (!kurumAdlari.has(oda.kurum)) {
      hataEkle(ctx, ['odalar', i, 'kurum'], `Tanımsız kurum referansı: "${oda.kurum}"`);
    }
  }

  const panelIdleri = yinelenenIdDenetle(veri.ortamlar?.coolify, ['ortamlar', 'coolify'], ctx);
  for (const [i, panel] of (veri.ortamlar?.coolify ?? []).entries()) {
    if (!kurumAdlari.has(panel.kurum)) hataEkle(ctx, ['ortamlar', 'coolify', i, 'kurum'], `Tanımsız kurum referansı: "${panel.kurum}"`);
    // Okuma adı ofis.coolify.<id>, yazma adı ofis.coolify.<id>.yazma: `.yazma` ile biten kimlik çakışır.
    if (panel.id.endsWith('.yazma')) hataEkle(ctx, ['ortamlar', 'coolify', i, 'id'], 'Panel kimliği ".yazma" ile bitemez');
  }

  const projeler = veri.projeler ?? {};
  const projeSorumlulari = new Set<string>();
  for (const [projeId, proje] of Object.entries(projeler)) {
    if (!kurumAdlari.has(proje.kurum)) hataEkle(ctx, ['projeler', projeId, 'kurum'], `Tanımsız kurum referansı: "${proje.kurum}"`);
    if (proje.oda !== undefined && !odaIdleri.has(proje.oda)) hataEkle(ctx, ['projeler', projeId, 'oda'], `Tanımsız oda referansı: "${proje.oda}"`);
    if (proje.sorumlu) {
      projeSorumlulari.add(projeId);
      hesapDenetle(hesapHaritasi, proje.sorumlu.hesap, proje.sorumlu.saglayici, ['projeler', projeId, 'sorumlu', 'hesap'], ctx);
      if (proje.sorumlu.tarayici !== undefined && proje.sorumlu.saglayici !== 'claude') {
        hataEkle(ctx, ['projeler', projeId, 'sorumlu', 'tarayici'], 'Tarayıcı kipi yalnız Claude proje sorumlusuna atanabilir');
      }
    }
    const panel = proje.canli?.coolify?.panel;
    if (panel !== undefined && !panelIdleri.has(panel)) {
      hataEkle(ctx, ['projeler', projeId, 'canli', 'coolify', 'panel'], `Tanımsız Coolify paneli: "${panel}"`);
    }
    yinelenenIdDenetle(proje.calistir, ['projeler', projeId, 'calistir'], ctx);
  }

  const calisanIdleri = yinelenenIdDenetle(veri.calisanlar, ['calisanlar'], ctx);
  for (const [i, calisan] of (veri.calisanlar ?? []).entries()) {
    if (projeSorumlulari.has(calisan.id)) {
      hataEkle(ctx, ['calisanlar', i, 'id'], `Çalışan kimliği proje sorumlusu ile çakışıyor: "${calisan.id}"`);
    }
    if (!odaIdleri.has(calisan.oda)) hataEkle(ctx, ['calisanlar', i, 'oda'], `Tanımsız oda referansı: "${calisan.oda}"`);
    hesapDenetle(hesapHaritasi, calisan.hesap, calisan.saglayici, ['calisanlar', i, 'hesap'], ctx);
    if (calisan.tarayici !== undefined && calisan.saglayici !== 'claude') {
      hataEkle(ctx, ['calisanlar', i, 'tarayici'], 'Tarayıcı kipi yalnız Claude çalışanına atanabilir');
    }
    if (calisan.mcpProfili === 'finans' && calisan.saglayici !== 'claude') {
      hataEkle(ctx, ['calisanlar', i, 'mcpProfili'], 'Finans MCP profili yalnız Claude çalışanına atanabilir');
    }
    if (Array.isArray(calisan.projeler)) {
      for (const [j, hedefProje] of calisan.projeler.entries()) {
        if (!Object.hasOwn(projeler, hedefProje)) hataEkle(ctx, ['calisanlar', i, 'projeler', j], `Tanımsız proje referansı: "${hedefProje}"`);
      }
    }
  }

  yinelenenIdDenetle(veri.rutinler, ['rutinler'], ctx);
  for (const [i, rutin] of (veri.rutinler ?? []).entries()) {
    // Projesi verilmemiş projeli rol rutini şema hatası değildir (eski onaylı yapılandırma yüklenebilmeli);
    // host onu devre dışı sayar ve uyarır (host `rutinler/servis.ts`).
    if (!calisanIdleri.has(rutin.calisan) && !projeSorumlulari.has(rutin.calisan)) {
      hataEkle(ctx, ['rutinler', i, 'calisan'], `Tanımsız çalışan referansı: "${rutin.calisan}"`);
    }
    if (rutin.aralikGun !== undefined && rutin.her !== 'gun') {
      hataEkle(ctx, ['rutinler', i, 'aralikGun'], 'aralikGun yalnız günlük rutinde kullanılabilir');
    }
    if (rutin.proje === undefined) continue;
    if (!Object.hasOwn(projeler, rutin.proje)) {
      hataEkle(ctx, ['rutinler', i, 'proje'], `Tanımsız proje referansı: "${rutin.proje}"`);
    } else if (projeSorumlulari.has(rutin.calisan)) {
      hataEkle(ctx, ['rutinler', i, 'proje'], 'Proje sorumlusunun rutinine proje verilemez');
    } else {
      const kapsam = veri.calisanlar?.find((c) => c.id === rutin.calisan)?.projeler;
      const kapsamda = kapsam === 'tum-aktif' || (Array.isArray(kapsam) && kapsam.includes(rutin.proje));
      if (!kapsamda) hataEkle(ctx, ['rutinler', i, 'proje'], `Proje çalışanın kapsamında değil: "${rutin.proje}"`);
    }
  }

  if (veri.crm) {
    const kaynakProje = Object.hasOwn(projeler, veri.crm.kaynak) ? projeler[veri.crm.kaynak] : undefined;
    if (!kaynakProje) hataEkle(ctx, ['crm', 'kaynak'], `CRM kaynak projesi tanımlı değil: "${veri.crm.kaynak}"`);
    else if (kaynakProje.kurum !== MUSTERI_FINANSI_KURUMU) {
      hataEkle(ctx, ['crm', 'kaynak'], `CRM kaynak projesi "${MUSTERI_FINANSI_KURUMU}" kurumunda olmalıdır (bulunan: "${kaynakProje.kurum}")`);
    }
  }

  if (veri.telegram?.olaylar) {
    const gorulenOlaylar = new Set<string>();
    for (const [i, olay] of veri.telegram.olaylar.entries()) {
      if (gorulenOlaylar.has(olay)) hataEkle(ctx, ['telegram', 'olaylar', i], `Yinelenen Telegram olay türü: "${olay}"`);
      gorulenOlaylar.add(olay);
    }
  }

  const ilac = veri.kisisel?.ilac;
  if (ilac?.etkin === true && (ilac.telegram ?? 'dugmeli') === 'dugmeli' && veri.telegram?.dugmeYaniti !== true) {
    hataEkle(ctx, ['kisisel', 'ilac', 'telegram'], 'kisisel.ilac.telegram "dugmeli" iken telegram.dugmeYaniti true olmalıdır');
  }

  // Chrome eşi eksikliği şema hatası değildir; host çalışma anında `chrome_yok` döner.
  const ilan = veri.kisisel?.ilan;
  if (ilan?.etkin === true && ilan.hesap !== undefined) {
    hesapDenetle(hesapHaritasi, ilan.hesap, 'claude', ['kisisel', 'ilan', 'hesap'], ctx);
  }
}
