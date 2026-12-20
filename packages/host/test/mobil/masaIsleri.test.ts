// Masaüstü görevleri telefonda (Faz 5): bayrak kapalıyken hiçbir yeni zarf yok; açıkken `is.liste` (hassas ve kayıt
// modunda içeriksiz satır, değişmeyen liste yeniden gitmez), canlı `is.olay`, PIN'li yanıt ve nötr bitiş/limit push'u.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kimlikUret, type IsListeYuku, type MacYuk } from '@ofis/mobil-protokol';
import type { GorevYanitlaParams, OfisYaml } from '@ofis/contracts';
import { OLAY_OBEK_MS } from '../../src/mobil/isler.js';
import { KOTA_GONDER } from '../../src/mobil/kotaOzeti.js';
import { MASA_ISLERI_GONDER } from '../../src/mobil/masaIsleri.js';
import { akit, kopruTestKur, pushAboneligiYaz, pushCoz, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
afterEach(() => { t?.kopru.baglanti.kapat(); t?.db.kapat(); t = null; MASA_ISLERI_GONDER.acik = true; KOTA_GONDER.acik = true; });

function gorev(k: TestKurulumu, id: string, o: { source?: string; status?: string; sensitivity?: string; prompt?: string; created?: number } = {}): void {
  k.db.run(`INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES (?, ?, ?, ?, 'gm', ?, ?)`,
    id, o.created ?? k.zaman.simdi, o.source ?? 'kullanici', o.prompt ?? `${id} işi`, o.status ?? 'suruyor', o.sensitivity ?? 'is');
}

function kosu(k: TestKurulumu, gorevId: string, runId: string, durum = 'calisiyor'): void {
  k.db.run(`INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status) VALUES (?, ?, 0, 'gelistirici', 'kanarya', '', 'calisiyor')
    ON CONFLICT(id) DO NOTHING`, `s-${gorevId}`, gorevId);
  k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at)
    VALUES (?, ?, 1, 'claude', 'h', '/yok', 'x', ?, ?)`, runId, `s-${gorevId}`, durum, k.zaman.simdi);
}

async function kur(sec: { bayrak: boolean; push?: boolean; yanitla?: (p: GorevYanitlaParams) => Promise<unknown> }) {
  MASA_ISLERI_GONDER.acik = sec.bayrak;
  KOTA_GONDER.acik = sec.bayrak;
  const k = kopruTestKur(sec.yanitla === undefined ? {} : { ek: { orkestra: { yanitla: sec.yanitla as never } } });
  t = k;
  const { macEd, macX, tel } = await k.hazirla();
  const abonelik = sec.push === true ? await pushAboneligiYaz(k.db, tel.id) : null;
  const yukler = (): Promise<MacYuk[]> => k.yukler(tel, macEd);
  const listeler = async (): Promise<IsListeYuku[]> => (await yukler()).filter((y): y is IsListeYuku => y.tur === 'is.liste');
  const bekle = async (ms = 0): Promise<void> => { if (ms > 0) await k.zaman.ilerle(ms); await k.kopru.bekle(); await akit(5); };
  const tik = async (): Promise<void> => { await k.kopru.tik({ simdi: k.zaman.simdi, acilis: false, uykudanDondu: false }); await bekle(); };
  const pushlar = async (): Promise<Record<string, unknown>[]> => {
    const ogeler = k.role.cerceveler.flatMap((c) => (c.t === 'push.simdi' ? [c.oge] : []));
    return abonelik === null ? [] : Promise.all(ogeler.map((o) => pushCoz(abonelik, o.govde)));
  };
  return { k, tel, macX, macEd, yukler, listeler, bekle, tik, pushlar };
}

describe('masaüstü görevleri: bayrak kapalı', () => {
  it("is.liste, kota.ozet ve masaüstü is.olay zarfı çıkmaz; bitiş push'u gitmez", async () => {
    const { k, tel, macX, macEd, yukler, bekle, tik, pushlar } = await kur({ bayrak: false, push: true });
    gorev(k, 'masa-1');
    kosu(k, 'masa-1', 'r1');
    await k.baglan();
    k.yayinci.yay({ type: 'tool_use', ts: k.zaman.simdi, runId: 'r1', ad: 'Bash' });
    k.yayinci.yay({ type: 'gorev.bitti', ts: k.zaman.simdi, gorevId: 'masa-1' });
    k.yayinci.yay({ type: 'adim.hata', ts: k.zaman.simdi, gorevId: 'masa-1', runId: 'r1', durum: 'limit_bekliyor' });
    await bekle(1000);
    await tik();
    await k.isle(tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['gorev'] });
    const turler = (await yukler()).map((y) => y.tur);
    expect(turler).not.toContain('is.liste');
    expect(turler).not.toContain('kota.ozet');
    expect(turler).not.toContain('is.olay');
    expect(await pushlar()).toEqual([]);
  });
});

describe('masaüstü görevleri: bayrak açık', () => {
  it('liste görünür kümeyi taşır; hassas ve kayıt modunda satır içeriksiz; değişmeyen liste yeniden gitmez', async () => {
    const { k, listeler, bekle, tik } = await kur({ bayrak: true });
    gorev(k, 'masa-1', { prompt: '\nRaporu hazırla\nayrıntı' });
    kosu(k, 'masa-1', 'r1');
    gorev(k, 'gizli-1', { sensitivity: 'ozel', prompt: 'Banka dökümü' });
    gorev(k, 'rutin-1', { source: 'rutin', status: 'bitti' });
    gorev(k, 'eski', { status: 'bitti', created: k.zaman.simdi - 100 * 3_600_000 });
    gorev(k, 'demo', { source: 'demo' });
    gorev(k, 'tel-1');
    k.db.run("INSERT INTO mobil_is(gorev_id, islem_id, son_asama) VALUES ('tel-1', ?, 'calisiyor')", kimlikUret());
    await k.baglan();
    const ilk = (await listeler()).at(-1);
    expect(ilk?.isler.map((i) => i.gorevId).sort()).toEqual(['gizli-1', 'masa-1', 'rutin-1']);
    expect(ilk?.isler.find((i) => i.gorevId === 'masa-1')).toMatchObject({
      asama: 'calisiyor', gizli: false, baslik: 'Raporu hazırla', projeId: 'kanarya', adimlar: [{ calisanId: 'gelistirici', durum: 'calisiyor' }],
    });
    expect(ilk?.isler.find((i) => i.gorevId === 'gizli-1')).toEqual(expect.objectContaining({ gizli: true }));
    expect(JSON.stringify(ilk)).not.toContain('Banka');

    const sayi = (await listeler()).length;
    await tik();
    expect(await listeler()).toHaveLength(sayi);

    // Bitiş: olay 500 ms sonra listeyi yeniler, özet rapordan gelir.
    k.db.run("UPDATE task SET status = 'bitti' WHERE id = 'masa-1'");
    k.db.run("UPDATE run SET status = 'bitti', ended_at = ? WHERE id = 'r1'", k.zaman.simdi);
    k.db.run("INSERT INTO event(run_id, seq, ts, type, payload) VALUES ('r1', 1, 1, 'done', ?)", JSON.stringify({ rapor: 'Rapor hazır.' }));
    k.yayinci.yay({ type: 'gorev.bitti', ts: k.zaman.simdi, gorevId: 'masa-1' });
    await bekle(500);
    expect((await listeler()).at(-1)?.isler.find((i) => i.gorevId === 'masa-1')).toMatchObject({ asama: 'bitti', ozet: 'Rapor hazır.' });

    // Kayıt modu: her satır içeriksiz.
    k.mod.ayarla(true);
    await bekle();
    await tik();
    const kayitli = (await listeler()).at(-1);
    expect(kayitli?.isler.every((i) => i.gizli && i.baslik === undefined && i.adimlar === undefined && i.ozet === undefined)).toBe(true);
    expect(JSON.stringify(kayitli)).not.toContain('Rapor');
  });

  it('görünür ve gizli olmayan görevin olayları is.olay olarak öbeklenir', async () => {
    const { k, yukler, bekle } = await kur({ bayrak: true });
    gorev(k, 'masa-1');
    kosu(k, 'masa-1', 'r1');
    gorev(k, 'gizli-1', { sensitivity: 'finans' });
    kosu(k, 'gizli-1', 'r2');
    await k.baglan();
    k.yayinci.yay({ type: 'tool_use', ts: k.zaman.simdi, runId: 'r1', ad: 'Bash' });
    k.yayinci.yay({ type: 'text', ts: k.zaman.simdi, runId: 'r1', metin: 'gizli düşünce' });
    k.yayinci.yay({ type: 'tool_use', ts: k.zaman.simdi, runId: 'r2', ad: 'Read' });
    await bekle(OLAY_OBEK_MS);
    const olaylar = (await yukler()).filter((y) => y.tur === 'is.olay');
    expect(olaylar).toEqual([expect.objectContaining({ gorevId: 'masa-1', olaylar: [expect.objectContaining({ tur: 'tool_use', ozet: 'Bash' })] })]);
  });

  it('masaüstü görevine yanıt: PIN oturumu istemeden orkestra.yanitla; gizli görev gorev_yok', async () => {
    const yanitla = vi.fn(async (p: GorevYanitlaParams) => ({ gorevId: p.gorevId, kosuId: 'r2', oncekiKosuId: 'r1', durum: 'kuyrukta' as const }));
    const { k, tel, macX, macEd } = await kur({ bayrak: true, yanitla });
    gorev(k, 'masa-1', { status: 'bitti' });
    gorev(k, 'gizli-1', { status: 'bitti', sensitivity: 'ozel' });
    await k.baglan();
    const yanit = () => ({ tur: 'is.yanitla' as const, islemId: kimlikUret(), gorevId: 'masa-1', metin: 'Devam et' });
    expect(await k.isle(tel, macX, macEd, yanit())).toMatchObject({ durum: 'tamam', gorevId: 'masa-1' });
    expect(yanitla).toHaveBeenCalledWith({ gorevId: 'masa-1', mesaj: 'Devam et' });
    expect(await k.isle(tel, macX, macEd, { ...yanit(), gorevId: 'gizli-1' })).toMatchObject({ durum: 'ret', kod: 'gorev_yok' });
    expect(await k.isle(tel, macX, macEd, { ...yanit(), gorevId: 'yok' })).toMatchObject({ durum: 'ret', kod: 'gorev_yok' });
    expect(yanitla).toHaveBeenCalledTimes(1);
  });

  it('masa yanıtı: gördüğünden sonra koşu bitmiş ya da başlamışsa bayat; fotoğraflı yanıt reddedilir', async () => {
    const yanitla = vi.fn(async (p: GorevYanitlaParams) => ({ gorevId: p.gorevId, kosuId: 'r3', oncekiKosuId: 'r2', durum: 'kuyrukta' as const }));
    const { k, tel, macX, macEd } = await kur({ bayrak: true, yanitla });
    gorev(k, 'masa-1', { status: 'bitti' });
    kosu(k, 'masa-1', 'r1', 'bitti');
    k.db.run('UPDATE run SET ended_at = ? WHERE id = ?', k.zaman.simdi - 50_000, 'r1');
    await k.baglan();
    await k.oturumAc(tel, macX);
    const gordu = k.zaman.simdi - 50_000;
    // Telefon R1'i gördü; masaüstünden yanıtla R2 koştu ve bitti (zarf zamanından önce).
    k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at, ended_at)
      VALUES ('r2', 's-masa-1', 2, 'claude', 'h', '/yok', 'x', 'bitti', ?, ?)`, k.zaman.simdi - 40_000, k.zaman.simdi - 30_000);
    const yanit = { tur: 'is.yanitla' as const, islemId: kimlikUret(), gorevId: 'masa-1', metin: 'R1 sorusuna cevap' };
    expect(await k.isle(tel, macX, macEd, { ...yanit, gordu })).toMatchObject({ durum: 'ret', kod: 'surdurulemez' });
    expect(await k.isle(tel, macX, macEd, { ...yanit, islemId: kimlikUret(), ekler: [kimlikUret()] }))
      .toMatchObject({ durum: 'ret', kod: 'desteklenmiyor' });
    expect(yanitla).not.toHaveBeenCalled();
    expect(await k.isle(tel, macX, macEd, { ...yanit, islemId: kimlikUret(), gordu: k.zaman.simdi - 30_000 }))
      .toMatchObject({ durum: 'tamam', gorevId: 'masa-1' });
    expect(yanitla).toHaveBeenCalledTimes(1);
  });

  it('bitiş ve limit push metni nötr; mobil.push.is false iken gitmez', async () => {
    const { k, bekle, pushlar } = await kur({ bayrak: true, push: true });
    gorev(k, 'masa-1', { prompt: 'Gizli müşteri adı' });
    kosu(k, 'masa-1', 'r1');
    gorev(k, 'rutin-1', { source: 'rutin' });
    await k.baglan();
    const once = (await pushlar()).length;
    k.yayinci.yay({ type: 'adim.hata', ts: k.zaman.simdi, gorevId: 'masa-1', runId: 'r1', durum: 'limit_bekliyor' });
    k.db.run("UPDATE task SET status = 'bitti' WHERE id = 'masa-1'");
    k.yayinci.yay({ type: 'gorev.bitti', ts: k.zaman.simdi, gorevId: 'masa-1' });
    // Rutin görev listede görünür ama bitiş ve limit push'u almaz.
    k.yayinci.yay({ type: 'gorev.bitti', ts: k.zaman.simdi, gorevId: 'rutin-1' });
    k.yayinci.yay({ type: 'adim.hata', ts: k.zaman.simdi, gorevId: 'rutin-1', runId: 'r-rutin', durum: 'limit_bekliyor' });
    for (let i = 0; i < 200 && (await pushlar()).length < once + 2; i++) await akit(2);
    await bekle();
    const yeni = (await pushlar()).slice(once);
    expect(yeni).toHaveLength(2);
    expect(yeni).toEqual(expect.arrayContaining([
      expect.objectContaining({ tur: 'is', govde: 'Bir görev limitte bekliyor', etiket: 'is-masa-1' }),
      expect.objectContaining({ tur: 'is', baslik: 'Görev bitti', govde: 'Bir görev bitti', etiket: 'is-masa-1' }),
    ]));
    expect(JSON.stringify(yeni)).not.toContain('müşteri');

    const yaml = k.yaml;
    k.yamlYaz({ ...yaml, mobil: { ...yaml.mobil, push: { is: false } } } as OfisYaml);
    const sonra = (await pushlar()).length;
    k.yayinci.yay({ type: 'gorev.hata', ts: k.zaman.simdi, gorevId: 'masa-1' });
    k.yayinci.yay({ type: 'adim.hata', ts: k.zaman.simdi, gorevId: 'masa-1', runId: 'r1', durum: 'limit_bekliyor' });
    await bekle(OLAY_OBEK_MS);
    expect(await pushlar()).toHaveLength(sonra);
  });
});
