// Senaryo testi (docs/senaryolar.md) SIR-19: rutin yapılandırma doğrulaması ve gerçek orkestra başlatıcısıyla
// uçtan uca akış (tik, telafi kartı, kapı, tavan). Gerçek DB, OlayYazici, OrkestraServisi; sahte taşıyıcı,
// enjekte saat; ağ yok. Saatler İstanbul yerel saatidir (UTC+03).
import { rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { orkestraRutinBaslaticisi } from '../../src/rutinler/baslatici.js';
import { RutinServisi, type RutinSecenekleri } from '../../src/rutinler/servis.js';
import { bekle, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum } from '../orkestrasyon/yardimci.js';

const utc = (z: string) => Date.parse(`${z}Z`);
const DK = 60_000;
const GUN = 86_400_000;
const GUN0 = utc('2026-11-23T06:00:00'); // 09:00 İstanbul

let dizin: string;
let k: Kurulum | undefined;
let saat: number;
beforeEach(async () => {
  dizin = await geciciDizin();
  saat = GUN0 - 60 * DK;
});
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

type Rutin = NonNullable<OfisYaml['rutinler']>[number];
const rutin = (id: string, calisan: string, ek: Partial<Rutin> = {}): Rutin => ({ id, her: 'gun', saat: '09:00', calisan, etkin: true, ...ek });

async function veriKur(rutinler: Rutin[]): Promise<OfisYaml> {
  const taban = await ofisYaml(dizin);
  return ofisYaml(dizin, {
    projeler: {
      ...taban.projeler,
      eski: { kurum: 'meanval', yol: taban.projeler!['kukla']!.yol, durum: 'arsiv', sorumlu: { saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali' } },
    },
    rutinler,
  });
}

let claude: SahteAdaptor;
let codex: SahteAdaptor;
async function servisKur(rutinler: Rutin[], ek: Partial<RutinSecenekleri> = {}): Promise<RutinServisi> {
  claude = new SahteAdaptor('claude', () => ({ oturumId: 'o', olaylar: [{ type: 'started' }, { type: 'done', rapor: 'ok' }] }));
  codex = new SahteAdaptor('codex', () => ({ oturumId: 'c', olaylar: [{ type: 'started' }, { type: 'done', rapor: 'ok' }] }));
  k = await kur(dizin, kayit(claude, codex), { saat: () => saat }, await veriKur(rutinler));
  await k.servis.baslat();
  return rutinServisi(ek);
}
function rutinServisi(ek: Partial<RutinSecenekleri> = {}): RutinServisi {
  const y = k!.yazici;
  return new RutinServisi({
    db: k!.db, etkin: () => k!.veri, olayYaz: (o) => y.yaz(o), baslat: orkestraRutinBaslaticisi(k!.servis, k!.db), saat: () => saat, ...ek,
  });
}
async function tikle(s: RutinServisi, t: number): Promise<void> {
  saat = t;
  await s.tik({ simdi: t });
}
const gorevSayisi = () => k!.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM task WHERE source = 'rutin'")?.n ?? 0;
const fire = (id: string) => k!.db.all<{ scheduled_for: number; outcome: string }>(
  'SELECT scheduled_for, outcome FROM routine_fire WHERE routine_id = ? ORDER BY scheduled_for', id);
const tetikler = () => k!.olaylar().filter((o) => o.type === 'rutin.tetik').map((o) => JSON.parse(o.payload) as Record<string, unknown>);

describe('SIR-19 rutin yapılandırma doğrulaması', () => {
  it('kusur 29: projeli rol çalışanına bağlı rutin yapılandırmayı düşürmez; devre dışı kalır, hiç görev açmaz', async () => {
    const taban = await ofisYaml(dizin);
    const ham = {
      ...taban,
      calisanlar: [...taban.calisanlar ?? [], { id: 'gelistirici', oda: 'beyin', rol: 'Geliştirici', saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', projeler: 'tum-aktif' }],
      rutinler: [rutin('haftalik', 'gelistirici', { her: 'hafta' }), rutin('ozet', 'yazar')],
    };
    // Eski onaylı yapılandırma okunabilmeli: şema hatası değil (diğer ayarlar yüklenir).
    const s = OfisYamlSemasi.safeParse(ham);
    expect(s.success).toBe(true);
    // Tanımsız çalışan hâlâ şema hatasıdır.
    expect(OfisYamlSemasi.safeParse({ ...ham, rutinler: [rutin('a', 'kimse')] }).success).toBe(false);
    claude = new SahteAdaptor('claude', () => ({ oturumId: 'o', olaylar: [{ type: 'started' }, { type: 'done', rapor: 'ok' }] }));
    codex = new SahteAdaptor('codex', () => ({ oturumId: 'c', olaylar: [{ type: 'started' }, { type: 'done', rapor: 'ok' }] }));
    k = await kur(dizin, kayit(claude, codex), { saat: () => saat }, s.data);
    await k.servis.baslat();
    const loglar: string[] = [];
    const servis = rutinServisi({ log: (l) => loglar.push(l) });
    expect(servis.liste().rutinler.find((r) => r.rutinId === 'haftalik')).toMatchObject({ etkin: false, sonraki: null });
    // Pazartesi 09:00 (haftalık slot) ve günlük slot geçer: yalnız uyumlu rutin görev açar.
    await tikle(servis, GUN0 - DK);
    await tikle(servis, GUN0 + 30_000);
    await bekle(() => claude.tanimlar.length === 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(codex.tanimlar).toHaveLength(0);
    expect(fire('haftalik')).toEqual([]);
    await expect(servis.calistir({ rutinId: 'haftalik', zaman: GUN0 })).rejects.toMatchObject({ kod: 'rutin_kapali' });
    expect(loglar.filter((l) => l.includes('haftalik'))).toHaveLength(1);
    // Projesiz rol çalışanı ve proje sorumlusu uyumlu kalır.
    expect(servis.liste().rutinler.find((r) => r.rutinId === 'ozet')).toMatchObject({ etkin: true });
  });
});

describe('SIR-19 rutin uçtan uca', () => {
  it('arşivdeki projenin rutini görev açmaz; aktif projenin rutini tek görev açar, olayda istem yok', async () => {
    const s = await servisKur([rutin('ark', 'kukla'), rutin('arsivli', 'eski')]);
    await tikle(s, GUN0 - DK);
    await tikle(s, GUN0 + 30_000);
    await bekle(() => codex.tanimlar.length === 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(gorevSayisi()).toBe(1);
    expect(codex.tanimlar).toHaveLength(1);
    expect(codex.tanimlar[0]?.calisanId).toBe('kukla');
    expect(fire('arsivli')).toEqual([{ scheduled_for: GUN0, outcome: 'atlandi' }]);
    const yukler = tetikler();
    expect(yukler.find((y) => y['rutinId'] === 'ark')).toMatchObject({ durum: 'calisti' });
    expect(JSON.stringify(yukler)).not.toContain('Rutin görevi');
  });

  it('ertesi gün geç açılış: tek telafi kartı; iki kez çalıştır tek görev açar', async () => {
    const s = await servisKur([rutin('ark', 'kukla')]);
    await tikle(s, GUN0 - DK);
    await tikle(s, GUN0 + 30_000);
    await bekle(() => codex.tanimlar.length === 1);
    // Host kapalıydı; ertesi gün 09:07'de yeni servis açılır.
    const yeni = rutinServisi();
    await tikle(yeni, GUN0 + GUN + 7 * DK);
    expect(fire('ark').filter((f) => f.outcome === 'bekliyor')).toEqual([{ scheduled_for: GUN0 + GUN, outcome: 'bekliyor' }]);
    expect(yeni.liste().rutinler[0]?.bekleyenZaman).toBe(GUN0 + GUN);
    const sonuclar = await Promise.allSettled([
      yeni.calistir({ rutinId: 'ark', zaman: GUN0 + GUN }), yeni.calistir({ rutinId: 'ark', zaman: GUN0 + GUN }),
    ]);
    expect(sonuclar.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(sonuclar.find((r) => r.status === 'rejected')).toMatchObject({ reason: { kod: 'telafi_yok' } });
    expect(gorevSayisi()).toBe(2);
  });

  it('seven_day ofisDur üstünde: rutin.calistir süreç başlatmaz, kart bekler; atla kartı kapatır', async () => {
    const s = await servisKur([rutin('ozet', 'yazar')]);
    k!.servis.kota.kosuGozlemi({
      type: 'rate_limit', status: 'allowed_warning', window: 'seven_day', utilization: 0.95, resetsAt: Math.floor((GUN0 + 3 * GUN) / 1000),
      ts: saat, provider: 'claude', accountId: 'claude-ana', runId: 'r', seq: 0,
    });
    await tikle(s, GUN0 - DK);
    await tikle(s, GUN0 + 30 * DK); // tolerans dışı → telafi kartı
    await expect(s.calistir({ rutinId: 'ozet', zaman: GUN0 })).rejects.toMatchObject({ kod: 'ofis_dur' });
    expect(claude.tanimlar).toHaveLength(0);
    expect(fire('ozet')).toEqual([{ scheduled_for: GUN0, outcome: 'bekliyor' }]);
    expect(s.atla({ rutinId: 'ozet', zaman: GUN0 })).toMatchObject({ durum: 'atlandi' });
    expect(gorevSayisi()).toBe(0);
  });

  it('kusur 45: eski slotun telafisi günlük tavana sayılır', async () => {
    const s = await servisKur([rutin('ozet', 'yazar')], { gunlukTavan: 1 });
    await tikle(s, GUN0 - 2 * GUN);
    await tikle(s, GUN0 - GUN + 60 * DK); // dünkü 09:00 kaçtı → kart
    expect(fire('ozet')).toEqual([{ scheduled_for: GUN0 - GUN, outcome: 'bekliyor' }]);
    saat = GUN0 + 10_000; // bugün 09:00:10: kart çalıştırılır
    await s.calistir({ rutinId: 'ozet', zaman: GUN0 - GUN });
    await tikle(s, GUN0 + 30_000); // aynı dakikada bugünkü slot
    expect(fire('ozet').at(-1)).toEqual({ scheduled_for: GUN0, outcome: 'atlandi' });
    expect(tetikler().at(-1)).toMatchObject({ durum: 'atlandi', neden: 'rutin_tavan' });
    expect(gorevSayisi()).toBe(1);
  });
});
