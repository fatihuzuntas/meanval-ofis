// Senaryo testleri (docs/senaryolar.md): SIR-17 limit sonrası otomatik devam, SIR-18 görev yaşam döngüsü,
// PLT-04 başarısız yoklama, KIS-03 kişisel `ozel` görev. Gerçek DB, gerçek OlayYazici ve orkestra servisi,
// sahte taşıyıcı (SahteAdaptor) ve enjekte saat; ağ ve gerçek sağlayıcı yok.
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KosuOlayiGovdesi, KosuTanimi, RouterPlani } from '@ofis/contracts';
import { gorevListesi, onayListesi } from '../../src/orkestrasyon/uzlastirma.js';
import { Zincir } from '../../src/orkestrasyon/zincir.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum, type SahteSenaryo } from '../orkestrasyon/yardimci.js';

const DK = 60_000;
let dizin: string;
let k: Kurulum | undefined;
let saat: number;
beforeEach(async () => {
  dizin = await geciciDizin();
  // Gün sınırına uzak sabit an: günlük tavan aynı güne düşer.
  saat = new Date(2026, 10, 23, 10, 0, 0).getTime();
});
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

const sn = (ms: number) => Math.floor(ms / 1000);
const gorevDurumu = (gorevId: string) => k!.db.get<{ status: string }>('SELECT status FROM task WHERE id = ?', gorevId)?.status;
const kosular = (gorevId: string) => k!.db.all<{ id: string; status: string; attempt: number; account_id: string }>(
  'SELECT r.id, r.status, r.attempt, r.account_id FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ? ORDER BY r.attempt', gorevId);

/** Beş saatlik pencere reddi (+10 dk) ve haftalık uyarı (`haftalik` doluluk). */
function limitSenaryosu(oturumId: string, haftalik = 0.5, maliyet?: number): SahteSenaryo {
  const olaylar: KosuOlayiGovdesi[] = [
    { type: 'started' },
    { type: 'rate_limit', status: 'rejected', window: 'five_hour', resetsAt: sn(saat + 10 * DK) },
    { type: 'rate_limit', status: 'allowed_warning', window: 'seven_day', utilization: haftalik, resetsAt: sn(saat + 3 * 24 * 60 * DK) },
  ];
  return {
    oturumId, olaylar,
    sonuc: { durum: 'limitli', ...(maliyet === undefined ? {} : { kullanim: { in: 10, out: 10, costUsd: maliyet } }) },
  };
}
const bitti = (oturumId: string, rapor = 'Tamam.'): SahteSenaryo => ({ oturumId, olaylar: [{ type: 'started' }, { type: 'done', rapor }] });
const hata = (oturumId: string): SahteSenaryo => ({ oturumId, olaylar: [{ type: 'started' }], sonuc: { durum: 'hata', hata: 'derleme kırıldı' } });

/** n. koşuya göre senaryo; yeni oturum her taze koşuda farklıdır, devam koşusu aynı oturumu sürdürür. */
function sirali(...adimlar: Array<(oturum: string) => SahteSenaryo>): (t: KosuTanimi) => SahteSenaryo {
  let n = 0;
  return (t) => {
    const f = adimlar[Math.min(n, adimlar.length - 1)]!;
    n += 1;
    return f(t.resumeSessionId ?? `oturum-${n}`);
  };
}

describe('SIR-17 limit sonrası otomatik devam', () => {
  it('kusur 5: limit kalktığında haftalık kullanım ofisDur üstündeyse otomatik devam koşusu açılmaz', async () => {
    const claude = new SahteAdaptor('claude', sirali((o) => limitSenaryosu(o, 0.93), bitti));
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'ARK haftalık rapor' });
    await bekle(() => durum(k!.db, g.kosuId) === 'limit_bekliyor');
    saat += 11 * DK;
    k.servis.limitDenetle();
    await new Promise((r) => setTimeout(r, 150));
    expect(claude.tanimlar).toHaveLength(1);
    expect(durum(k.db, g.kosuId)).toBe('limit_bekliyor');
    expect(gorevDurumu(g.gorevId)).toBe('suruyor');
    // Elle "yine de çalıştır" aynı oturumla sürdürür.
    const d = await k.servis.kosuDevam({ kosuId: g.kosuId, yineDeCalistir: true });
    await bekle(() => durum(k!.db, d.kosuId) === 'bitti');
    expect(claude.tanimlar[1]).toMatchObject({ hesapId: 'claude-ana', resumeSessionId: 'oturum-1' });
  });

  it('kusur 5: günlük Claude tavanı aşıldıysa otomatik devam koşusu açılmaz', async () => {
    const claude = new SahteAdaptor('claude', sirali((o) => limitSenaryosu(o, 0.5, 25), bitti));
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => durum(k!.db, g.kosuId) === 'limit_bekliyor');
    saat += 11 * DK;
    k.servis.limitDenetle();
    await new Promise((r) => setTimeout(r, 150));
    expect(claude.tanimlar).toHaveLength(1);
    expect(durum(k.db, g.kosuId)).toBe('limit_bekliyor');
  });

  it('kusur 27: iki elle "kaldığı yerden" denemesi limit sonrası otomatik devam hakkını tüketmez', async () => {
    const claude = new SahteAdaptor('claude', sirali(hata, hata, (o) => limitSenaryosu(o), bitti));
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => gorevDurumu(g.gorevId) === 'hata');
    for (let i = 0; i < 2; i += 1) {
      const d = await k.servis.devamEt({ gorevId: g.gorevId });
      await bekle(() => !['kuyrukta', 'basliyor', 'calisiyor'].includes(durum(k!.db, d.kosuId) ?? ''));
    }
    expect(kosular(g.gorevId).map((r) => r.status)).toEqual(['hata', 'hata', 'limit_bekliyor']);
    saat += 6 * DK + 5 * DK;
    k.servis.limitDenetle();
    await bekle(() => gorevDurumu(g.gorevId) !== 'suruyor');
    expect(gorevDurumu(g.gorevId)).toBe('bitti');
    expect(claude.tanimlar).toHaveLength(4);
    expect(claude.tanimlar[3]).toMatchObject({ resumeSessionId: 'oturum-3', hesapId: 'claude-ana' });
    expect(k.olaylar().some((o) => o.payload.includes('denemeBitti'))).toBe(false);
  });
});

describe('PLT-04 limitteki hesapta başarısız yoklama', () => {
  it('kusur 6: fırlatan ya da oturumYok dönen yoklama limiti silmez; kuyruk limitli hesaba boşalmaz', async () => {
    const claude = new SahteAdaptor('claude', sirali((o) => limitSenaryosu(o), bitti));
    let yoklamaNo = 0;
    claude.yokla = (hesapId) => {
      yoklamaNo += 1;
      return yoklamaNo === 1 ? Promise.reject(new Error('ağ yok')) : Promise.resolve({ hesapId, durum: 'oturumYok' as const });
    };
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => durum(k!.db, g.kosuId) === 'limit_bekliyor');
    k.servis.kota.limitIsaretle('claude-ana', saat + 3 * 60 * DK);
    const limitBitis = k.servis.kota.limitBitisi('claude-ana');
    for (let i = 0; i < 2; i += 1) {
      const y = await k.servis.hesapYokla({ hesapId: 'claude-ana' });
      expect(y.hesaplar[0]).toMatchObject({ saglik: 'limitli', limitBitis });
      saat += DK;
      k.servis.limitDenetle();
    }
    const ikinci = await k.servis.olustur({ calisanId: 'arastirmaci', prompt: 'y' });
    await new Promise((r) => setTimeout(r, 150));
    expect(claude.tanimlar).toHaveLength(1);
    expect(durum(k.db, g.kosuId)).toBe('limit_bekliyor');
    expect(durum(k.db, ikinci.kosuId)).toBe('kuyrukta');
    expect(k.servis.kota.limitBitisi('claude-ana')).toBe(limitBitis);
  });
});

describe('SIR-18 görev yaşam döngüsü kenarları', () => {
  const ikiAdim: RouterPlani = {
    ozet: 'Önce kod, sonra metin',
    adimlar: [
      { birim: 'kukla', gorev: 'Uzun derleme', yetenek: 'kod_yaz', profilId: 'codex' },
      { birim: 'yazar', gorev: 'Raporu yaz', yetenek: 'dokuman', profilId: 'claude' },
    ],
  };

  it('kusur 25: koşan ilk adım iptal edilince tam bir gorev.iptal olayı yazılır, 2. adım başlamaz', async () => {
    const codex = new SahteAdaptor('codex', () => ({ oturumId: 'c1', olaylar: [{ type: 'started' }], asili: true }));
    const claude = new SahteAdaptor('claude', () => bitti('o'));
    const yetenekOnKosulu = async () => ({ izin: true, probeId: 'sahte-probe', durum: 'hazir' as const, gerekce: 'hazır', elleDevam: null });
    k = await kur(dizin, kayit(codex, claude), { yetenekOnKosulu });
    await k.servis.baslat();
    const y = k.yazici;
    const zincir = new Zincir({ servis: k.servis, db: k.db, olayYaz: (o) => y.yaz(o) });
    const g = await zincir.olustur({ prompt: 'iki adım', plan: ikiAdim, kaynak: 'router', onayBekle: false, routerCagrisi: 1 });
    const ilk = () => kosular(g.gorevId)[0];
    await bekle(() => ilk()?.status === 'calisiyor');
    expect(k.servis.iptal({ gorevId: g.gorevId })).toEqual({ iptal: true, durum: 'iptal' });
    await bekle(() => ilk()?.status === 'iptal');
    await new Promise((r) => setTimeout(r, 100));
    const iptaller = k.olaylar().filter((o) => o.type === 'gorev.iptal');
    expect(iptaller).toHaveLength(1);
    expect(JSON.parse(iptaller[0]!.payload)).toMatchObject({ gorevId: g.gorevId, durum: 'iptal' });
    expect(kosular(g.gorevId)).toHaveLength(1);
    expect(claude.tanimlar).toHaveLength(0);
    expect(gorevDurumu(g.gorevId)).toBe('iptal');
  });

  it('kusur 26: limitteki görev harici yapılınca görev son duruma geçer ve gorev.* olayı yazılır', async () => {
    const codex = new SahteAdaptor('codex', () => ({
      oturumId: 'codex-oturum',
      olaylar: [{ type: 'started' }, { type: 'rate_limit', status: 'rejected', window: 'five_hour', resetsAt: sn(saat + 60 * DK) }],
      sonuc: { durum: 'limitli' },
    }));
    k = await kur(dizin, kayit(codex), { saat: () => saat });
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'kukla', prompt: 'x' });
    await bekle(() => durum(k!.db, g.kosuId) === 'limit_bekliyor');
    const once = k.olaylar().length;
    const r = await k.servis.hariciYap({ kosuId: g.kosuId });
    expect(r.durum).toBe('external');
    const liste = gorevListesi(k.db, false).gorevler.find((x) => x.gorevId === g.gorevId);
    expect(liste?.durum).not.toBe('suruyor');
    expect(gorevDurumu(g.gorevId)).not.toBe('suruyor');
    expect(k.olaylar().slice(once).some((o) => o.type.startsWith('gorev.'))).toBe(true);
  });

  it('limitte: atamaya dek yeni hesaba koşu gitmez; kosu.devam sabit profilde kalır', async () => {
    const claude = new SahteAdaptor('claude', sirali((o) => limitSenaryosu(o), bitti));
    const veri = await ofisYaml(dizin);
    k = await kur(dizin, kayit(claude), { saat: () => saat }, veri);
    await k.servis.baslat();
    const a = await k.servis.olustur({ calisanId: 'yazar', prompt: 'a' });
    await bekle(() => durum(k!.db, a.kosuId) === 'limit_bekliyor');
    const b = await k.servis.olustur({ calisanId: 'arastirmaci', prompt: 'b' });
    await new Promise((r) => setTimeout(r, 100));
    expect(durum(k.db, b.kosuId)).toBe('kuyrukta');
    // calisan.hesapAta eşdeğeri: yazar → claude-yedek. kosu.devam yine claude-ana'da bekler.
    veri.calisanlar!.find((c) => c.id === 'yazar')!.hesap = 'claude-yedek';
    const sabit = await k.servis.kosuDevam({ kosuId: a.kosuId, yineDeCalistir: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(kosular(a.gorevId).at(-1)).toMatchObject({ id: sabit.kosuId, account_id: 'claude-ana', status: 'kuyrukta' });
    expect(claude.tanimlar).toHaveLength(1);
  });

  it('limitte: gorev.devamEt güncel hesapla açılır ve eski koşu interrupted olur', async () => {
    const claude = new SahteAdaptor('claude', sirali((o) => limitSenaryosu(o), bitti));
    const veri = await ofisYaml(dizin);
    k = await kur(dizin, kayit(claude), { saat: () => saat }, veri);
    await k.servis.baslat();
    const a = await k.servis.olustur({ calisanId: 'yazar', prompt: 'a' });
    await bekle(() => durum(k!.db, a.kosuId) === 'limit_bekliyor');
    veri.calisanlar!.find((c) => c.id === 'yazar')!.hesap = 'claude-yedek';
    const yeni = await k.servis.devamEt({ gorevId: a.gorevId });
    expect(durum(k.db, a.kosuId)).toBe('interrupted');
    await bekle(() => durum(k!.db, yeni.kosuId) === 'bitti');
    expect(kosular(a.gorevId).at(-1)).toMatchObject({ id: yeni.kosuId, account_id: 'claude-yedek' });
    expect(claude.tanimlar[1]).toMatchObject({ hesapId: 'claude-yedek' });
    expect(claude.tanimlar[1]?.resumeSessionId).toBeUndefined();
  });
});

describe('KIS-03 kişisel ozel görev limitte bekleyip sürünce de içerik sızmaz', () => {
  const KANARYA = 'Özel KANARYA ilaç notu';

  it('devam koşusunda da olay gövdeleri boş; kayıt modunda görev listede yok; finans reddedilir', async () => {
    const claude = new SahteAdaptor('claude', sirali((o) => limitSenaryosu(o), (o) => ({
      oturumId: o,
      olaylar: [{ type: 'started' }, { type: 'text', text: KANARYA }, { type: 'done', rapor: KANARYA }],
    })));
    const taban = await ofisYaml(dizin);
    const veri = await ofisYaml(dizin, {
      odalar: [...taban.odalar ?? [], { id: 'asistan-odasi', ad: 'Asistan', kurum: 'kisisel' }],
      calisanlar: [...taban.calisanlar ?? [], {
        id: 'asistan', oda: 'asistan-odasi', rol: 'Asistan', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali',
      }],
    });
    k = await kur(dizin, kayit(claude), { saat: () => saat }, veri);
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'asistan', prompt: KANARYA, sensitivity: 'ozel' });
    await bekle(() => durum(k!.db, g.kosuId) === 'limit_bekliyor');
    saat += 11 * DK;
    k.servis.limitDenetle();
    await bekle(() => gorevDurumu(g.gorevId) === 'bitti');
    const runlar = kosular(g.gorevId);
    expect(runlar).toHaveLength(2);
    const olaylar = k.olaylar();
    expect(olaylar.filter((o) => o.run_id === runlar[1]!.id).map((o) => o.type)).toEqual(expect.arrayContaining(['text', 'done']));
    expect(JSON.stringify(olaylar)).not.toContain('KANARYA');
    for (const r of runlar) {
      const ham = await readFile(join(dizin, 'veri', 'kosular', r.id, 'raw.jsonl'), 'utf8').catch(() => '');
      expect(ham).not.toContain('KANARYA');
    }
    expect(gorevListesi(k.db, true).gorevler.some((x) => x.gorevId === g.gorevId)).toBe(false);
    expect(gorevListesi(k.db, false).gorevler.some((x) => x.gorevId === g.gorevId)).toBe(true);
    expect(onayListesi(k.db, true).onaylar).toEqual([]);
    await expect(k.servis.olustur({ calisanId: 'asistan', prompt: 'p', sensitivity: 'finans' }))
      .rejects.toMatchObject({ kod: 'gecersiz_istek' });
  });
});
