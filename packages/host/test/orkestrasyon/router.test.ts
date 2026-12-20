// GM router (plan §11.1, §23.3, §16 M6 kabul 1, 5-8): fixture planlar, bir düzeltme, host doğrulaması,
// Kime'de sıfır çağrı, Claude limitinde GM kapalı, yetenek rotaları, desteklenmeyen video/TTS.
// Router çağrısı sahte taşıyıcıyla; araçsız profil ayrıca gerçek Claude adaptörü + sahte query ile.
import { rm } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  YETENEK_SAGLAYICILARI,
  type KosuTanimi, type OfisYaml, type RouterPlani, type YetenekListeSonucu, type YetenekSaglayici, type YetenekSatiri,
} from '@ofis/contracts';
import { ClaudeAdaptor } from '../../src/adapters/claude/claudeAdaptor.js';
import { calisanListesiOlustur } from '../../src/ipc/calisanListe.js';
import { routerKur, type GmRouter } from '../../src/orkestrasyon/router.js';
import { gorevListesi } from '../../src/orkestrasyon/uzlastirma.js';
import { haftalikDerle } from '../../src/ozet/haftalik.js';
import { MCP_KATALOGU, YETENEK_KATALOGU } from '../../src/yetenek/katalog.js';
import { sahteQuery } from '../adapters/claude/yardimci.js';
import { png } from '../ekler/yardimci.js';
import { bekle, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

const tamam = () => () => ({ oturumId: 'o', olaylar: [{ type: 'started' as const }, { type: 'done' as const, rapor: 'Bitti.' }] });

/** Sahte etkin yetenek kaydı: verilen (yetenek → hazır sağlayıcılar) dışında her hücre "bilinmiyor". */
function liste(hazir: Record<string, readonly YetenekSaglayici[]>): YetenekListeSonucu {
  const satir = (id: string, ad: string, rota: readonly YetenekSaglayici[], yok: boolean): YetenekSatiri => {
    const h = hazir[id] ?? [];
    return {
      id, ad, rota: [...rota], dogrudanUretimYok: yok, durum: yok ? 'desteklenmiyor' : h.length > 0 ? 'hazir' : 'bilinmiyor',
      hucreler: YETENEK_SAGLAYICILARI.map((s) => ({
        saglayici: s, durum: h.includes(s) ? 'hazir' : 'bilinmiyor', kanit: null, tohumKanit: null, gozlemZamani: null, gerekce: 'x',
      })),
      gorevBaslatilabilir: h.length > 0, gerekce: yok ? 'Doğrudan üretim yok.' : 'x', elleDevam: yok ? 'Elle montaj.' : null,
    };
  };
  return {
    satirlar: YETENEK_KATALOGU.map((s) => satir(s.id, s.ad, s.rota, s.dogrudanUretimYok === true)),
    mcp: MCP_KATALOGU.map((m) => satir(m.id, m.ad, m.saglayicilar, false)),
    sonYoklama: null,
  };
}

const TUM_HAZIR: Record<string, readonly YetenekSaglayici[]> = {
  resim_uret: ['codex', 'agy'], web_arama: ['agy', 'claude'], dokuman: ['claude', 'codex'], kod: ['claude', 'codex', 'agy'],
  figma_tasarim: ['claude'], ga4_analitik: ['claude'], coolify_deploy: ['claude'], sheets: ['claude'],
};

async function veri(ek: Partial<Record<string, unknown>> = {}): Promise<OfisYaml> {
  const taban = await ofisYaml(dizin);
  return ofisYaml(dizin, {
    hesaplar: [...taban.hesaplar ?? [], { id: 'agy-ana', saglayici: 'agy', home: 'varsayilan' }],
    calisanlar: [
      { id: 'gm', oda: 'beyin', rol: 'Genel müdür', tur: 'yonetim', saglayici: 'claude', model: 'haiku', hesap: 'claude-yedek', kalkan: 'kapali' },
      { id: 'yazar', oda: 'beyin', rol: 'Yazar', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali' },
      { id: 'gorselci', oda: 'beyin', rol: 'Görselci', saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali' },
      { id: 'arastirmaci', oda: 'beyin', rol: 'Araştırmacı', saglayici: 'agy', model: 'gemini-4-hydrogen-low', hesap: 'agy-ana', kalkan: 'kapali' },
      { id: 'gelistirici', oda: 'beyin', rol: 'Geliştirici', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali', projeler: ['kukla'] },
    ],
    ...ek,
  });
}

interface Ortam { router: GmRouter; claude: SahteAdaptor; codex: SahteAdaptor; agy: SahteAdaptor; gmCagrilari: () => KosuTanimi[] }

/** `cevaplar`: sırayla router (calisanId 'gm') çağrılarının ham metni. */
type OnKosul = NonNullable<Parameters<typeof kur>[2]>['yetenekOnKosulu'];
async function ortam(cevaplar: string[], o: {
  hazir?: Record<string, readonly YetenekSaglayici[]>; ek?: Partial<Record<string, unknown>>; onKosul?: OnKosul;
} = {}): Promise<Ortam> {
  const kuyruk = [...cevaplar];
  const claude = new SahteAdaptor('claude', (t) => (t.calisanId === 'gm'
    ? { olaylar: [{ type: 'done', rapor: kuyruk.shift() ?? '' }] }
    : tamam()()));
  const codex = new SahteAdaptor('codex', tamam());
  const agy = new SahteAdaptor('agy', tamam());
  const hazir = o.hazir ?? TUM_HAZIR;
  k = await kur(dizin, kayit(claude, codex, agy), {
    yetenekOnKosulu: o.onKosul
      ?? (async (id) => ({ izin: (hazir[id] ?? []).length > 0, probeId: 'sahte-probe', durum: 'hazir', gerekce: 'x', elleDevam: null })),
  }, await veri(o.ek));
  await k.servis.baslat();
  const v = k.veri;
  const y = k.yazici;
  const { router } = routerKur({
    servis: k.servis, db: k.db, olayYaz: (e) => y.yaz(e), etkin: () => v, adaptorler: kayit(claude, codex, agy),
    yetenekListe: async () => liste(hazir), calismaDizini: join(dizin, 'gm-bos'),
  });
  return { router, claude, codex, agy, gmCagrilari: () => claude.tanimlar.filter((t) => t.calisanId === 'gm') };
}

const plan = (adimlar: RouterPlani['adimlar'], ozet = 'Plan'): string => JSON.stringify({ ozet, adimlar });
const GECERLI = plan([
  { birim: 'arastirmaci', gorev: 'Rakipleri ara', yetenek: 'web_arama', profilId: 'agy' },
  { birim: 'yazar', gorev: 'Raporu yaz', yetenek: 'dokuman', profilId: 'claude' },
]);
const gorevSayisi = () => k!.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM task')!.n;

describe('kabul 1: router fixture', () => {
  it('GM yalnız ek adedini alır; onay sonrası agy ve Claude aynı görevin görsellerini alır', async () => {
    const o = await ortam([GECERLI], { ek: { gm: { planOnayi: true } } });
    if (k === undefined) throw new Error('Orkestra kurulmadı');
    const { servis, db, veri } = k;
    let kayitModu = false;
    await servis.ekler.baslat(() => kayitModu);
    const ekId = 'gizli-ek';
    const b64 = png().toString('base64');
    await servis.ekler.yukle({ ekId, sira: 0, toplam: 1, b64 });
    // agy de görseli yol üzerinden okuyabiliyor (canlı deneme, 23 Kas): bayrak yok.
    expect(calisanListesiOlustur(veri, null).calisanlar.find((c) => c.id === 'arastirmaci')?.gorselDestegi).toBeUndefined();
    const istek = { prompt: 'Görseli incele', ekler: [ekId] };
    kayitModu = true;
    await expect(o.router.planla(istek)).rejects.toMatchObject({ kod: 'kayit_modu' });
    await expect(servis.olustur({ ...istek, calisanId: 'yazar' })).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(o.gmCagrilari()).toHaveLength(0);
    kayitModu = false;
    const s = await o.router.planla(istek);
    if (s.tur !== 'gorev') throw new Error('Görev bekleniyordu');
    expect(s.durum).toBe('plan_bekliyor');
    const gm = o.gmCagrilari()[0];
    expect(gm).toMatchObject({ erisim: 'aracsiz', ekDizinler: [], prompt: expect.stringContaining('1 görsel ekli') });
    expect(gm?.ekler).toBeUndefined();
    for (const gizli of [ekId, b64, dizin, 'Ekli görseller']) expect(gm?.prompt).not.toContain(gizli);
    const [yol] = servis.ekler.gorevYollari(s.gorevId);
    if (yol === undefined) throw new Error('Ek bağlanmadı');
    expect(isAbsolute(yol)).toBe(true);
    kayitModu = true;
    expect(gorevListesi(db, true).gorevler).toEqual([]);
    await expect(o.router.onayla(s.gorevId, true)).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(o.agy.tanimlar).toHaveLength(0);
    kayitModu = false;
    await o.router.onayla(s.gorevId, true);
    await bekle(() => servis.depo.gorev(s.gorevId)?.status === 'bitti');
    for (const t of [o.agy.tanimlar[0], o.claude.tanimlar.find(tanim => tanim.calisanId === 'yazar')]) {
      expect(t?.ekler).toEqual([yol]);
      expect(t?.ekDizinler).toContain(dirname(yol));
      expect(t?.ekDizinler).not.toContain(dirname(dirname(yol)));
      expect(t?.prompt).toContain(`Ekli görseller (mutlak yol)\n- ${yol}`);
    }
  });

  it('geçerli plan: tek çağrı, araçsız Haiku, zincir başlar ve biter', async () => {
    const o = await ortam([`İşte plan:\n\`\`\`json\n${GECERLI}\n\`\`\``]);
    const s = await o.router.planla({ prompt: 'Rakip analizi raporu' });
    expect(s).toMatchObject({ tur: 'gorev', kaynak: 'router', routerCagrisi: 1, durum: 'suruyor' });
    expect(o.gmCagrilari()).toHaveLength(1);
    expect(o.gmCagrilari()[0]).toMatchObject({ model: 'haiku', erisim: 'aracsiz', hesapId: 'claude-yedek', tavan: { maxTurns: 1 } });
    const istem = o.gmCagrilari()[0]?.prompt ?? '';
    expect(istem).toContain('<gorev guvenilmez="evet">');
    expect(istem).not.toContain(join(dizin, 'proje')); // yol gönderilmez
    if (s.tur !== 'gorev') throw new Error('görev bekleniyordu');
    await bekle(() => k!.db.get<{ status: string }>('SELECT status FROM task WHERE id = ?', s.gorevId)?.status === 'bitti');
    expect(o.agy.tanimlar).toHaveLength(1);
    expect(o.claude.tanimlar.filter((t) => t.calisanId === 'yazar')).toHaveLength(1);
  });

  it('bozuk JSON → bir düzeltme çağrısı → geçerli plan', async () => {
    const o = await ortam(['plan: {bozuk', GECERLI]);
    const s = await o.router.planla({ prompt: 'iş' });
    expect(s).toMatchObject({ tur: 'gorev', routerCagrisi: 2 });
    expect(o.gmCagrilari()[1]?.prompt).toContain('Önceki planın geçersizdi');
  });

  it('iki kez bozuk → kullanıcıya açılır, görev oluşmaz', async () => {
    const o = await ortam(['bozuk', '{"ozet": 1}']);
    const s = await o.router.planla({ prompt: 'iş' });
    expect(s).toMatchObject({ tur: 'kullanici', neden: 'gecersiz_plan', routerCagrisi: 2 });
    expect(o.gmCagrilari()).toHaveLength(2);
    expect(gorevSayisi()).toBe(0);
  });

  it('bilinmeyen birim ve projesiz rol adımı reddedilir (model metni yansıtılmaz)', async () => {
    const kotu = plan([
      { birim: 'hayalet-birim', gorev: 'x', yetenek: 'kod', profilId: 'claude' },
      { birim: 'gelistirici', gorev: 'Kodu düzelt', yetenek: 'kod', profilId: 'claude' },
    ]);
    const o = await ortam([kotu, kotu]);
    const s = await o.router.planla({ prompt: 'iş' });
    expect(s).toMatchObject({ tur: 'kullanici', neden: 'gecersiz_plan' });
    if (s.tur !== 'kullanici') throw new Error('kullanıcı bekleniyordu');
    expect(s.hatalar).toEqual(['Adım 1: bilinmeyen birim.', 'Adım 2: projesiz rol adımı; bu birim için proje zorunlu.']);
    expect(JSON.stringify(s)).not.toContain('hayalet');
    expect(gorevSayisi()).toBe(0);
  });

  it('projeli rol adımı ve proje sorumlusu kabul edilir; yanlış profil reddedilir', async () => {
    const iyi = plan([
      { birim: 'gelistirici', gorev: 'Kodu düzelt', proje: 'kukla', yetenek: 'kod', profilId: 'claude' },
      { birim: 'kukla', gorev: 'Test et', yetenek: 'kod', profilId: 'codex' },
    ]);
    const o = await ortam([plan([{ birim: 'yazar', gorev: 'x', yetenek: 'dokuman', profilId: 'codex' }]), iyi]);
    const s = await o.router.planla({ prompt: 'iş' });
    expect(s).toMatchObject({ tur: 'gorev', routerCagrisi: 2 });
    expect(o.gmCagrilari()[1]?.prompt).toContain('Adım 1: profil birimin sağlayıcısıyla uyuşmuyor.');
  });

  it('sorumlu adımı projesini kayda taşır; yanlış proje reddedilir; haftalık toplama bir kez girer', async () => {
    const yanlis = plan([{ birim: 'kukla', gorev: 'Test et', proje: 'baska', yetenek: 'kod', profilId: 'codex' }]);
    const o = await ortam([yanlis, plan([{ birim: 'kukla', gorev: 'Test et', yetenek: 'kod', profilId: 'codex' }])]);
    const s = await o.router.planla({ prompt: 'iş' });
    expect(s).toMatchObject({ tur: 'gorev', routerCagrisi: 2 });
    expect(o.gmCagrilari()[1]?.prompt).toContain('Adım 1: proje sorumlusu yalnız kendi projesinde çalışır.');
    if (s.tur !== 'gorev') throw new Error('görev bekleniyordu');
    await bekle(() => k!.servis.depo.gorev(s.gorevId)?.status === 'bitti');
    const db = k!.db;
    expect(JSON.parse(db.get<{ plan_json: string }>('SELECT plan_json FROM task WHERE id = ?', s.gorevId)!.plan_json).adimlar[0].proje).toBe('kukla');
    expect(db.get<{ project_id: string }>('SELECT project_id FROM step WHERE task_id = ?', s.gorevId)?.project_id).toBe('kukla');
    const olustu = k!.olaylar().filter((e) => e.type === 'gorev.olustu').map((e) => JSON.parse(e.payload));
    expect(olustu).toEqual([expect.objectContaining({ gorevId: s.gorevId, projeId: 'kukla' })]);
    expect(haftalikDerle(db, Date.now() + 1000).projeler).toEqual([expect.objectContaining({ projeId: 'kukla', kosu: 1 })]);
  });
});

describe('kabul 5-6: Kime ve GM kapısı', () => {
  it('Kime seçiliyken router çağrısı sıfır', async () => {
    const o = await ortam([GECERLI]);
    const s = await o.router.planla({ prompt: 'README düzelt', calisanId: 'yazar' });
    expect(s).toMatchObject({ tur: 'gorev', kaynak: 'kime', routerCagrisi: 0 });
    expect(o.gmCagrilari()).toHaveLength(0);
    expect(o.router.cagriSayisi).toBe(0);
  });

  it('Claude GM hesabı limitliyken GM kapalı (0 çağrı); sağlayıcı değişimi yalnız tıklamayla (Kime)', async () => {
    const o = await ortam([GECERLI]);
    k!.servis.kota.limitIsaretle('claude-yedek', Date.now() + 3_600_000);
    expect(await o.router.planla({ prompt: 'belirsiz iş' })).toEqual({ tur: 'gm_kapali', neden: 'limitli', routerCagrisi: 0 });
    expect(o.gmCagrilari()).toHaveLength(0);
    expect(o.codex.tanimlar).toHaveLength(0);
    expect(o.agy.tanimlar).toHaveLength(0);
    // Kullanıcının tıklaması: başka sağlayıcıdaki çalışana doğrudan görev.
    const s = await o.router.planla({ prompt: 'belirsiz iş', calisanId: 'arastirmaci' });
    expect(s).toMatchObject({ tur: 'gorev', kaynak: 'kime', routerCagrisi: 0 });
  });

  it('ofisDur üstünde GM kapalı', async () => {
    const o = await ortam([GECERLI]);
    k!.servis.kota.kosuGozlemi({
      runId: 'r', provider: 'claude', accountId: 'claude-yedek', seq: 1, ts: Date.now(),
      type: 'rate_limit', status: 'allowed_warning', window: 'seven_day', utilization: 0.95,
    });
    expect(await o.router.planla({ prompt: 'iş' })).toEqual({ tur: 'gm_kapali', neden: 'ofis_dur', routerCagrisi: 0 });
  });
});

describe('kabul 7-8: yetenek rotaları, eksik ve desteklenmeyen yetenek', () => {
  it('açık yetenekte 0 token: resim → Codex, web → agy, Figma/GA4/Sheets/Coolify → Claude', async () => {
    const o = await ortam([]);
    const bek: Array<[string, string]> = [
      ['resim_uret', 'gorselci'], ['web_arama', 'arastirmaci'], ['figma_tasarim', 'yazar'],
      ['ga4_analitik', 'yazar'], ['sheets', 'yazar'], ['coolify_deploy', 'yazar'],
    ];
    for (const [yetenek, calisan] of bek) {
      const s = await o.router.planla({ prompt: `${yetenek} işi`, yetenek });
      expect(s, yetenek).toMatchObject({ tur: 'gorev', kaynak: 'yetenek', routerCagrisi: 0, adimlar: [{ calisanId: calisan, yetenek }] });
    }
    expect(o.router.cagriSayisi).toBe(0);
  });

  it('D8 router.ts:178: ilk aday yetenek kapısından geçmezse sıradaki uygun çalışan seçilir', async () => {
    const reddedilen: string[] = [];
    const o = await ortam([], {
      onKosul: async (_id, p) => {
        if (p.calisanId === 'yazar') {
          reddedilen.push(p.calisanId);
          return { izin: false, durum: 'bilinmiyor', gerekce: 'kalkanlı profil genel yoklamayı kullanamaz', elleDevam: null };
        }
        return { izin: true, probeId: 'sahte-probe', durum: 'hazir', gerekce: 'x', elleDevam: null };
      },
    });
    // Kod rotası: claude → codex → agy; Claude adayı (yazar) kapıda reddedilir, Codex adayı seçilir.
    const s = await o.router.planla({ prompt: 'Kodu düzelt', yetenek: 'kod' });
    expect(reddedilen).toEqual(['yazar']);
    expect(s).toMatchObject({ tur: 'gorev', kaynak: 'yetenek', adimlar: [{ calisanId: 'gorselci' }] });
    // Tek aday kapıdan geçmezse kapının gerekçesiyle kullanıcıya açılır (görev yazılmaz).
    expect(await o.router.planla({ prompt: 'Figma ekranı', yetenek: 'figma_tasarim' }))
      .toMatchObject({ tur: 'kullanici', neden: 'yetenek_yok', hatalar: [expect.stringContaining('kalkanlı profil')] });
  });

  it('resimde agy yedeği GM rotasında yok: Codex hazır değilse kullanıcıya açılır', async () => {
    const o = await ortam([], { hazir: { resim_uret: ['agy'] } });
    expect(await o.router.planla({ prompt: 'logo', yetenek: 'resim_uret' })).toMatchObject({ tur: 'kullanici', neden: 'yetenek_yok' });
    expect(o.agy.tanimlar).toHaveLength(0);
  });

  it('eksik yetenekli plan reddedilir (Figma bağlı değil)', async () => {
    const figma = plan([{ birim: 'yazar', gorev: 'Figma ekranı', yetenek: 'figma_tasarim', profilId: 'claude' }]);
    const o = await ortam([figma, figma], { hazir: { dokuman: ['claude'] } });
    const s = await o.router.planla({ prompt: 'ekran tasarla' });
    expect(s).toMatchObject({ tur: 'kullanici', neden: 'gecersiz_plan', hatalar: ['Adım 1: yetenek bu profilde hazır değil ya da GM rotasında yok.'] });
  });

  it('TTS desteklenmiyor, kanıtsız video hazır değil: açık seçimde 0 token, planda reddedilir', async () => {
    const tts = plan([{ birim: 'yazar', gorev: 'Seslendir', yetenek: 'ses_tts', profilId: 'claude' }]);
    const o = await ortam([tts, tts]);
    expect(await o.router.planla({ prompt: 'x', yetenek: 'ses_tts' })).toMatchObject({ tur: 'desteklenmiyor', yetenek: 'ses_tts', routerCagrisi: 0 });
    // Video artık sabit "yok" değil; Flow/Veo kanıtı olmadan çalışıyor gibi görünmez ve görev açılmaz.
    expect(await o.router.planla({ prompt: 'x', yetenek: 'video' })).toMatchObject({ tur: 'kullanici', neden: 'yetenek_yok', routerCagrisi: 0 });
    expect(o.agy.tanimlar).toHaveLength(0);
    const s = await o.router.planla({ prompt: 'reklam sesi' });
    expect(s).toMatchObject({ tur: 'kullanici', hatalar: ['Adım 1: bu yetenekte doğrudan üretim yok (desteklenmiyor).'] });
    expect(gorevSayisi()).toBe(0);
  });

  it('limitte yedek otomatik çalışmaz: Codex limitliyken resim yine Codex kuyruğunda bekler', async () => {
    const o = await ortam([]);
    k!.servis.kota.limitIsaretle('codex-ana', Date.now() + 3_600_000);
    const s = await o.router.planla({ prompt: 'logo', yetenek: 'resim_uret' });
    expect(s).toMatchObject({ tur: 'gorev', adimlar: [{ calisanId: 'gorselci', saglayici: 'codex', durum: 'kuyrukta' }] });
    await new Promise((r) => setTimeout(r, 60));
    expect(o.codex.tanimlar).toHaveLength(0);
    expect(o.agy.tanimlar).toHaveLength(0);
  });

  it('gm.planOnayi: router planı onay bekler', async () => {
    const o = await ortam([GECERLI], { ek: { gm: { planOnayi: true } } });
    const s = await o.router.planla({ prompt: 'iş' });
    expect(s).toMatchObject({ tur: 'gorev', durum: 'plan_bekliyor' });
    if (s.tur !== 'gorev') throw new Error('görev bekleniyordu');
    expect(await o.router.onayla(s.gorevId, true)).toMatchObject({ durum: 'suruyor' });
  });

  it('planOnayiZorla: yapılandırma kapalıyken de plan onay bekler, Kime kısayolu atlanır', async () => {
    const o = await ortam([GECERLI]);
    const s = await o.router.planla({ prompt: 'iş', calisanId: 'yazar' }, { planOnayiZorla: true });
    expect(s).toMatchObject({ tur: 'gorev', kaynak: 'router', durum: 'plan_bekliyor' });
    expect(o.gmCagrilari()).toHaveLength(1);
    expect(o.claude.tanimlar.filter((t) => t.calisanId !== 'gm')).toHaveLength(0);
    expect(o.agy.tanimlar).toHaveLength(0);
  });
});

describe('araçsız Haiku profili (gerçek Claude adaptörü, sahte query)', () => {
  it('tools: [], maxTurns: 1, settingSources: [], model haiku; plan kabul edilir', async () => {
    const { query } = sahteQuery([
      { type: 'system', subtype: 'init', session_id: 'gm-oturum' },
      { type: 'result', subtype: 'success', is_error: false, result: GECERLI, total_cost_usd: 0.0004 },
    ]);
    const claude = new ClaudeAdaptor({ query });
    const agy = new SahteAdaptor('agy', tamam());
    const yazarClaude = new SahteAdaptor('claude', tamam());
    k = await kur(dizin, kayit(yazarClaude, agy), {
      yetenekOnKosulu: async () => ({ izin: true, probeId: 'sahte-probe', durum: 'hazir', gerekce: 'x', elleDevam: null }),
    }, await veri());
    const v = k.veri;
    const y = k.yazici;
    const { router } = routerKur({
      servis: k.servis, db: k.db, olayYaz: (e) => y.yaz(e), etkin: () => v, adaptorler: kayit(claude, agy),
      yetenekListe: async () => liste(TUM_HAZIR), calismaDizini: join(dizin, 'gm-bos'),
    });
    const s = await router.planla({ prompt: 'Rakip analizi' });
    expect(s).toMatchObject({ tur: 'gorev', routerCagrisi: 1 });
    expect(query).toHaveBeenCalledTimes(1);
    const sec = query.mock.calls[0]?.[0].options;
    expect(sec).toMatchObject({ tools: [], maxTurns: 1, settingSources: [], strictMcpConfig: true, persistSession: false, model: 'haiku' });
    expect(sec?.canUseTool).toBeUndefined();
  });
});

// Gerçek araçsız Haiku router çağrısı: yalnız OFIS_GERCEK_GM=1 ile (varsayılan koşuda atlanır).
describe.skipIf(process.env['OFIS_GERCEK_GM'] !== '1')('gerçek router (Claude haiku, araçsız)', () => {
  it('belirsiz işten doğrulanmış plan üretir (en çok bir düzeltmeyle)', { timeout: 120_000 }, async () => {
    const { tembelSdkQuery } = await import('../../src/baslat/adaptorler.js');
    const claude = new ClaudeAdaptor({ query: tembelSdkQuery() });
    const sahteClaude = new SahteAdaptor('claude', tamam());
    const agy = new SahteAdaptor('agy', tamam());
    k = await kur(dizin, kayit(sahteClaude, agy), {
      yetenekOnKosulu: async () => ({ izin: true, probeId: 'sahte-probe', durum: 'hazir', gerekce: 'x', elleDevam: null }),
    }, await veri({ gm: { planOnayi: true } }));
    const v = k.veri;
    const y = k.yazici;
    const { router } = routerKur({
      servis: k.servis, db: k.db, olayYaz: (e) => y.yaz(e), etkin: () => v, adaptorler: kayit(claude, agy),
      yetenekListe: async () => liste({ web_arama: ['agy'], dokuman: ['claude'] }), calismaDizini: join(dizin, 'gm-bos'),
    });
    const s = await router.planla({ prompt: 'Rakip kahve markalarını web’de araştır, sonra bulguları kısa bir rapor dokümanına dönüştür.' });
    console.log('[GERCEK_ROUTER]', JSON.stringify(s));
    expect(s).toMatchObject({ tur: 'gorev', kaynak: 'router', durum: 'plan_bekliyor' });
  });
});
