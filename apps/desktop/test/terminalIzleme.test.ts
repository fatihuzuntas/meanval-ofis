// Terminal izleme: sahne ve sahipsiz durum çerçeveleri abonelikten bağımsız yetkili pencereye gider,
// veri yalnız sahibe; bekleyen oturum içeriksiz bildirimi seyreltilir (bulgu masaustu-2, gecmis-sahne-1/5).
import { describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';
import type { BaglantiDurumu } from '../src/ortak/kopru.js';
import { KANALLAR } from '../src/ortak/kopru.js';
import { kopruCagrisiDogrula } from '../src/main/kopruDogrulama.js';
import { TerminalBekleyenBildirimi } from '../src/main/terminalBildirimi.js';
import { TerminalKanali, type TerminalVekiliYuzu } from '../src/main/terminalKanali.js';

const izinli = { tur: 'dosya', url: 'file:///App/dist/renderer/index.html' } as const;
const termId = '11111111-1111-4111-8111-111111111111';
const digerTermId = '33333333-3333-4333-8333-333333333333';
const sessionId = '22222222-2222-4222-8222-222222222222';
const BAGLI: BaglantiDurumu = { durum: 'bagli', hostVersion: '1', protocolVersion: 1 };
const KOPUK: BaglantiDurumu = { durum: 'kopuk', neden: 'yeniden_baglaniliyor', sonrakiDenemeMs: 0 };

function sahteWc(id: number, sec: { url?: string; olu?: boolean } = {}) {
  const send = vi.fn();
  const wc = {
    id, mainFrame: { url: sec.url ?? izinli.url }, isDestroyed: () => sec.olu === true, send, once: vi.fn(), on: vi.fn(),
  };
  return { wc: wc as unknown as WebContents, send };
}

function sahteVekil() {
  let cerceveCb: (c: Record<string, unknown>) => void = () => undefined;
  let durumCb: (d: BaglantiDurumu) => void = () => undefined;
  const vekil: TerminalVekiliYuzu = {
    durum: BAGLI,
    baslat: vi.fn(), kapat: vi.fn(), yenidenBaglan: vi.fn(),
    cagir: vi.fn(async (method: string) => ({
      result: method === 'terminal.abone' ? { ok: true, nesil: 1, eksikGecmis: false } : { ok: true }, modRev: 1,
    })),
    durumDinle: vi.fn((fn) => { durumCb = fn; return () => undefined; }),
    mainCercevesiDinle: vi.fn((fn) => { cerceveCb = fn; return () => undefined; }),
  };
  const izleSayisi = () => vi.mocked(vekil.cagir).mock.calls.filter(([m]) => m === 'terminal.izle').length;
  return { vekil, izleSayisi, it: (c: Record<string, unknown>) => cerceveCb(c), durum: (d: BaglantiDurumu) => durumCb(d) };
}

const sahneKaresi = (olay: 'PermissionRequest' | 'Notification' | 'PreToolUse', id = termId) => (
  { tur: 'terminal.sahne', termId: id, modRev: 1, olay: { olay, sessionId } }
);
const durumKaresi = (id = termId) => ({ tur: 'terminal.durum', termId: id, nesil: 1, durum: 'bitti', cikisKodu: 0, modRev: 1 });
const veriKaresi = (id = termId) => ({ tur: 'terminal.veri', termId: id, nesil: 1, seq: 1, veri: 'YWJj', modRev: 1 });

describe('TerminalKanali — terminal.izle', () => {
  it('her bağlanmada terminal.izle ister; kapalı kanal istemez', async () => {
    const ana = sahteWc(1);
    const v = sahteVekil();
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    expect(v.izleSayisi()).toBe(1);
    expect(v.vekil.cagir).toHaveBeenLastCalledWith('terminal.izle', {});
    v.durum(KOPUK);
    v.durum(BAGLI);
    expect(v.izleSayisi()).toBe(2);
    kanal.kapat();
    v.durum(BAGLI);
    expect(v.izleSayisi()).toBe(2);
  });

  it('izle hatası yutulur, kanal çalışmayı sürdürür', async () => {
    const ana = sahteWc(1);
    const v = sahteVekil();
    vi.mocked(v.vekil.cagir).mockRejectedValueOnce(new Error('koptu'));
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    await Promise.resolve();
    v.it(sahneKaresi('PreToolUse'));
    expect(ana.send).toHaveBeenCalledTimes(1);
    kanal.kapat();
  });

  it('sahibi olmayan terminalin sahne ve durum çerçevesi yetkili pencereye gider, veri gitmez', () => {
    const ana = sahteWc(1);
    const v = sahteVekil();
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    v.it(sahneKaresi('PermissionRequest'));
    v.it(durumKaresi());
    v.it(veriKaresi());
    expect(ana.send.mock.calls).toEqual([
      [KANALLAR.terminal, sahneKaresi('PermissionRequest')],
      [KANALLAR.terminal, durumKaresi()],
    ]);
    kanal.kapat();
  });

  it('sahipli terminalin sahne karesi de abonelikten bağımsız iletilir; eski nesilli durum atılır', async () => {
    const ana = sahteWc(1);
    const v = sahteVekil();
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    await kanal.cagir(ana.wc, 'terminal.abone', { termId });
    v.it({ ...durumKaresi(), nesil: 0 });
    v.it(sahneKaresi('PreToolUse'));
    v.it(sahneKaresi('PreToolUse', digerTermId));
    v.it(veriKaresi());
    v.it(veriKaresi(digerTermId));
    expect(ana.send.mock.calls.map(([, c]) => [(c as { tur: string }).tur, (c as { termId: string }).termId])).toEqual([
      ['terminal.sahne', termId], ['terminal.sahne', digerTermId], ['terminal.veri', termId],
    ]);
    kanal.kapat();
  });

  it.each<[string, () => WebContents | null]>([
    ['yetkisiz', () => null],
    ['yok edilmiş', () => sahteWc(1, { olu: true }).wc],
    ['izinsiz kaynaklı', () => sahteWc(1, { url: 'https://kotu.example/' }).wc],
  ])('%s pencereye sahne, durum ya da veri gitmez', (_ad, hedefKur) => {
    const hedef = hedefKur();
    const v = sahteVekil();
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => hedef, izinli });
    v.durum(BAGLI);
    v.it(sahneKaresi('PermissionRequest'));
    v.it(durumKaresi());
    v.it(veriKaresi());
    if (hedef !== null) expect(vi.mocked(hedef.send)).not.toHaveBeenCalled();
    kanal.kapat();
  });

  it('başka pencere yetkiliyken eski pencere sahne almaz', () => {
    const eski = sahteWc(1);
    const yeni = sahteWc(2);
    const v = sahteVekil();
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => yeni.wc, izinli });
    v.durum(BAGLI);
    v.it(sahneKaresi('PermissionRequest'));
    expect(eski.send).not.toHaveBeenCalled();
    expect(yeni.send).toHaveBeenCalledTimes(1);
    kanal.kapat();
  });

  it('geçerli her sahne karesini bekleme gözlemcisine verir; geçersiz ya da eski modRev karesini vermez', () => {
    const ana = sahteWc(1);
    const v = sahteVekil();
    const olay = vi.fn();
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => null, izinli, bekleyen: { olay } });
    kanal.modRevGoruldu(2);
    v.it(sahneKaresi('Notification'));
    v.it({ tur: 'terminal.sahne', termId: 'gecersiz', olay: { olay: 'Notification', sessionId } });
    v.it({ ...sahneKaresi('PermissionRequest'), modRev: 2 });
    v.it(durumKaresi());
    expect(olay.mock.calls).toEqual([[termId, 'PermissionRequest']]);
    expect(ana.send).not.toHaveBeenCalled();
    kanal.kapat();
  });

  it('renderer terminal.izle çağıramaz', () => {
    expect(kopruCagrisiDogrula('terminal.izle', {})).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
  });
});

describe('TerminalBekleyenBildirimi', () => {
  function kur(odak = false) {
    let simdi = 1_000;
    let odakta = odak;
    const goster = vi.fn();
    const b = new TerminalBekleyenBildirimi({ goster, odakta: () => odakta, saat: () => simdi });
    return { b, goster, ilerle: (ms: number) => { simdi += ms; }, odakla: (o: boolean) => { odakta = o; } };
  }

  it('odak dışında bir kez gösterir, 60 sn içinde tekrarlamaz, süre dolunca yeniden gösterir', () => {
    const { b, goster, ilerle } = kur();
    b.olay(termId, 'Notification');
    expect(goster).toHaveBeenCalledTimes(1);
    ilerle(59_999);
    b.olay(termId, 'Notification');
    b.olay(termId, 'PermissionRequest');
    expect(goster).toHaveBeenCalledTimes(1);
    ilerle(1);
    b.olay(termId, 'Notification');
    expect(goster).toHaveBeenCalledTimes(2);
  });

  it('PermissionRequest de tetikler; başka terminal ayrı sayılır; diğer olaylar tetiklemez', () => {
    const { b, goster } = kur();
    for (const olay of ['PreToolUse', 'Stop', 'SessionStart', 'UserPromptSubmit'] as const) b.olay(termId, olay);
    expect(goster).not.toHaveBeenCalled();
    b.olay(termId, 'PermissionRequest');
    b.olay(digerTermId, 'PermissionRequest');
    expect(goster).toHaveBeenCalledTimes(2);
  });

  it('pencere odaktayken göstermez ve aralığı tüketmez', () => {
    const { b, goster, odakla } = kur(true);
    b.olay(termId, 'Notification');
    expect(goster).not.toHaveBeenCalled();
    odakla(false);
    b.olay(termId, 'Notification');
    expect(goster).toHaveBeenCalledTimes(1);
  });

  it('oturum bitince aralık sıfırlanır; kayıt haritası 64 terminalle sınırlıdır', () => {
    const { b, goster } = kur();
    b.olay(termId, 'Notification');
    b.olay(termId, 'SessionEnd');
    b.olay(termId, 'Notification');
    expect(goster).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 64; i++) b.olay(`t-${i}`, 'Notification');
    // İlk terminal en eski kayıt olarak düştü; aralık dolmadan yeniden gösterilir.
    b.olay(termId, 'Notification');
    expect(goster).toHaveBeenCalledTimes(2 + 64 + 1);
  });
});
