import { terminalSahneSunumu, type TerminalKancaOlayi } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { SahneModeli, terminalSahnesi, type TerminalIstasyonu } from '../src/index.js';

const TERMINAL = 'c4b72d6d-dbd7-4d5f-9ee7-a8b826d6bd0e';
const DIGER_TERMINAL = '4e40288c-fdc4-4ae6-9588-d06558a56969';
const OTURUM = '853f508e-2747-4853-bcb0-d697d91a535d';
const DIGER_OTURUM = 'e8cc6e10-13ca-48ff-aa5b-2808cd1ace09';
const sabitSaat = () => 100;

function kare(olay: TerminalKancaOlayi['olay'], ek: Partial<TerminalKancaOlayi> = {}) {
  return { termId: TERMINAL, hedefProjeId: 'ofis', olay: { olay, sessionId: OTURUM, ...ek }, saat: sabitSaat };
}

describe('terminal sahnesi', () => {
  it('oturumu proje masasına oturtur ve verilen saati kullanır', () => {
    const bos = new Map();
    const saat = vi.fn(sabitSaat);
    const ilk = terminalSahnesi(bos, { ...kare('SessionStart'), saat });
    expect(bos.size).toBe(0);
    expect(ilk.get(TERMINAL)).toMatchObject({
      karakterId: `terminal:${TERMINAL}`, ad: 'Sen + Claude', hedefProjeId: 'ofis', sessionId: OTURUM,
      gosterim: { durum: 'bosta', poz: 'oturur-nefes', konum: 'masa', balon: null }, istasyon: null, ts: 100,
    });
    const sonra = terminalSahnesi(ilk, { ...kare('UserPromptSubmit'), ts: 0, saat });
    expect(sonra.get(TERMINAL)).toMatchObject({ ts: 0, gosterim: { durum: 'dusunuyor', balon: null } });
    expect(saat).toHaveBeenCalledTimes(1);
  });

  it.each<[Partial<TerminalKancaOlayi>, TerminalIstasyonu, string]>([
    [{ kategori: 'dosya', hedef: 'src/x.ts', aracAdi: 'Read' }, 'masaEkrani', 'dosya okuyor: src/x.ts'],
    [{ kategori: 'dosya', hedef: 'src/x.ts', aracAdi: 'Edit' }, 'masaEkrani', 'dosya yazıyor: src/x.ts'],
    [{ kategori: 'arama', hedef: 'src' }, 'masaEkrani', 'kodda arıyor: src'],
    [{ kategori: 'kabuk', hedef: 'ls' }, 'sunucuDolabi', 'komut çalıştırıyor: ls'],
    [{ kategori: 'web', hedef: 'example.com' }, 'kutuphane', 'web: example.com'],
    [{ kategori: 'tarayici', hedef: 'Chrome' }, 'chromeKosesi', 'tarayıcı: Chrome'],
    [{ kategori: 'mcp', hedef: 'coolify' }, 'sunucuDolabi', "coolify'a bağlanıyor"],
    [{ kategori: 'mcp', hedef: 'coolify_ark' }, 'sunucuDolabi', "coolify_ark'a bağlanıyor"],
    [{ kategori: 'mcp', hedef: 'github' }, 'santral', "github'a bağlanıyor"],
    [{ kategori: 'plan' }, 'beyazTahta', 'plan'],
    [{ kategori: 'altAjan' }, 'masaEkrani', 'yardımcı'],
    [{ kategori: 'diger' }, 'masaEkrani', 'araç'],
  ])('%j etkinliğini %s istasyonuyla gösterir', (olay, istasyon, balon) => {
    const durum = terminalSahnesi(new Map(), kare('PreToolUse', olay));
    expect(durum.get(TERMINAL)).toMatchObject({ istasyon, gosterim: { konum: 'masa', balon } });
  });

  it('özel çerçevede hedefi araç adından türetmez', () => {
    const { termId, olay } = kare('PreToolUse', { kategori: 'mcp', hedef: 'coolify-ozel', aracAdi: 'mcp__coolify-ozel__listele' });
    const cerceve = terminalSahneSunumu({ tur: 'terminal.sahne', termId, olay }, 'ozel');
    const durum = terminalSahnesi(new Map(), { ...cerceve, hedefProjeId: 'kisisel', ts: 100 });
    expect(durum.get(TERMINAL)).toMatchObject({ hedefProjeId: 'kisisel', istasyon: 'santral', gosterim: { balon: 'MCP' } });
  });

  it('uzun ve satır sonu taşıyan hedefi tek satıra kısaltır', () => {
    const durum = terminalSahnesi(new Map(), kare('PreToolUse', { kategori: 'web', hedef: `örnek\n${'x'.repeat(80)}` }));
    expect(durum.get(TERMINAL)?.gosterim.balon).toBe(`web: örnek ${'x'.repeat(41)}…`);
    const emoji = terminalSahnesi(new Map(), kare('PreToolUse', { kategori: 'web', hedef: `${'a'.repeat(46)}😀😀😀` }));
    expect(emoji.get(TERMINAL)?.gosterim.balon).toBe(`web: ${'a'.repeat(46)}😀…`);
  });

  it('geç gelen PreToolUse beklemeyi bozmaz; Esc sonrası yeni istem beklemeyi temizler', () => {
    const bekleyen = terminalSahnesi(new Map(), kare('PermissionRequest', { kategori: 'kabuk' }));
    expect(terminalSahnesi(bekleyen, kare('PreToolUse', { kategori: 'dosya', hedef: 'a.ts' }))).toBe(bekleyen);
    // Ölçüldü: Esc'te PostToolUse gelmez; sonraki istem işareti indirir.
    const istem = terminalSahnesi(bekleyen, kare('UserPromptSubmit'));
    expect(istem.get(TERMINAL)?.gosterim).toMatchObject({ durum: 'dusunuyor', balon: null });
  });

  it('öncesiz temizleyici olay karakter yaratmaz, başka oturumun karesi yok sayılır', () => {
    const bos = new Map();
    for (const olay of ['PostToolUse', 'PostToolUseFailure', 'Stop', 'SessionEnd', 'Notification'] as const) {
      expect(terminalSahnesi(bos, kare(olay))).toBe(bos);
    }
    const ilk = terminalSahnesi(bos, kare('PermissionRequest'));
    for (const olay of ['PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd'] as const) {
      expect(terminalSahnesi(ilk, kare(olay, { sessionId: DIGER_OTURUM }))).toBe(ilk);
    }
    // /clear: yeni oturumun SessionStart'ı eskisinin yerini alır, geç kalan eski SessionEnd etkisizdir.
    const yeni = terminalSahnesi(ilk, kare('SessionStart', { sessionId: DIGER_OTURUM }));
    expect(yeni.get(TERMINAL)).toMatchObject({ sessionId: DIGER_OTURUM, gosterim: { durum: 'bosta' } });
    expect(terminalSahnesi(yeni, kare('SessionEnd'))).toBe(yeni);
  });

  it.each(['PostToolUse', 'PostToolUseFailure', 'Stop', 'SessionEnd'] as const)('%s izin beklemeyi temizler', (olay) => {
    const bekleyen = terminalSahnesi(new Map(), kare('PermissionRequest', { kategori: 'kabuk' }));
    expect(bekleyen.get(TERMINAL)).toMatchObject({
      istasyon: 'sunucuDolabi', gosterim: { durum: 'onay_bekliyor', poz: 'el-havada', balon: '! İzin bekliyor' },
    });
    expect(terminalSahnesi(bekleyen, kare('Notification'))).toBe(bekleyen);
    const temiz = terminalSahnesi(bekleyen, kare(olay));
    if (olay === 'SessionEnd') expect(temiz.has(TERMINAL)).toBe(false);
    else expect(temiz.get(TERMINAL)).toMatchObject({ istasyon: null, gosterim: { durum: 'bosta', balon: null } });
    expect(bekleyen.get(TERMINAL)?.gosterim.durum).toBe('onay_bekliyor');
  });

  it('yalnız eşleşen yardımcı ayrılır ve ana karakterin bekleyişi sürer', () => {
    const ilk = terminalSahnesi(new Map(), kare('PermissionRequest'));
    expect(terminalSahnesi(ilk, kare('SubagentStop', { ajanId: 'yardimci' }))).toBe(ilk);
    const basla = kare('SubagentStart', { ajanId: 'yardimci' });
    const yardimli = terminalSahnesi(ilk, basla);
    const karakter = yardimli.get(TERMINAL);
    expect(karakter?.altAjanlar.get('yardimci')).toMatchObject({
      karakterId: `terminal:${TERMINAL}:altAjan:yardimci`, ad: 'Yardımcı', gosterim: { konum: 'masa' },
    });
    expect(terminalSahnesi(yardimli, basla)).toBe(yardimli);
    for (const ek of [{}, { ajanId: 'yabanci' }, { ajanId: 'yardimci', sessionId: DIGER_OTURUM }]) {
      expect(terminalSahnesi(yardimli, kare('SubagentStop', ek))).toBe(yardimli);
    }
    const bitti = terminalSahnesi(yardimli, kare('SubagentStop', { ajanId: 'yardimci' }));
    expect(bitti.get(TERMINAL)?.altAjanlar.size).toBe(0);
    expect(bitti.get(TERMINAL)?.gosterim.durum).toBe('onay_bekliyor');
    expect(karakter?.altAjanlar.size).toBe(1);
  });

  it('iki projedeki oturum ve yardımcıları bağımsız tutar', () => {
    const ilk = terminalSahnesi(new Map(), kare('PermissionRequest'));
    const ikinci = (olay: TerminalKancaOlayi['olay']) => ({
      ...kare(olay, { sessionId: DIGER_OTURUM, ajanId: 'yardimci' }), termId: DIGER_TERMINAL, hedefProjeId: 'diger-proje',
    });
    const cift = terminalSahnesi(ilk, ikinci('SubagentStart'));
    const yardimli = terminalSahnesi(cift, kare('SubagentStart', { ajanId: 'yardimci' }));
    expect(yardimli.get(TERMINAL)?.altAjanlar.get('yardimci')?.karakterId).not.toBe(
      yardimli.get(DIGER_TERMINAL)?.altAjanlar.get('yardimci')?.karakterId,
    );
    const tek = terminalSahnesi(yardimli, kare('SessionEnd'));
    expect(tek.has(TERMINAL)).toBe(false);
    expect(tek.get(DIGER_TERMINAL)).toBe(cift.get(DIGER_TERMINAL));
    expect(tek.get(DIGER_TERMINAL)).toMatchObject({ hedefProjeId: 'diger-proje', gosterim: { durum: 'bosta' } });
  });

  it('Notification girdi beklemesini "!" ile gösterir, izin balonunu ezmez, yeni istem temizler', () => {
    const bosta = terminalSahnesi(new Map(), kare('SessionStart'));
    const bekliyor = terminalSahnesi(bosta, kare('Notification'));
    expect(bekliyor.get(TERMINAL)).toMatchObject({
      istasyon: null, gosterim: { durum: 'onay_bekliyor', poz: 'el-havada', balon: '! Seni bekliyor' },
    });
    const kabukta = terminalSahnesi(bosta, kare('PreToolUse', { kategori: 'kabuk', hedef: 'ls' }));
    expect(terminalSahnesi(kabukta, kare('Notification')).get(TERMINAL)?.istasyon).toBe('sunucuDolabi');
    expect(terminalSahnesi(bekliyor, kare('Notification', { sessionId: DIGER_OTURUM }))).toBe(bekliyor);
    const istem = terminalSahnesi(bekliyor, kare('UserPromptSubmit'));
    expect(istem.get(TERMINAL)?.gosterim).toMatchObject({ durum: 'dusunuyor', balon: null });
  });

  it('başlangıç karesinin varsayılan kimliği ilk farklı kancayla benimsenir, sonra kilitlenir', () => {
    const ilk = terminalSahnesi(new Map(), { ...kare('SessionStart'), baslangic: true });
    expect(ilk.get(TERMINAL)).toMatchObject({ sessionId: OTURUM, kimlikVarsayim: true });
    const izin = terminalSahnesi(ilk, kare('PermissionRequest', { sessionId: DIGER_OTURUM }));
    expect(izin.get(TERMINAL)).toMatchObject({
      sessionId: DIGER_OTURUM, kimlikVarsayim: false, gosterim: { balon: '! İzin bekliyor' },
    });
    // Benimsenen kimlikten sonra eski kimlikli geç kare atılır.
    expect(terminalSahnesi(izin, kare('Stop'))).toBe(izin);
    // Aynı kimlikli ilk kanca da varsayımı doğrular.
    const dogrulandi = terminalSahnesi(ilk, kare('UserPromptSubmit'));
    expect(dogrulandi.get(TERMINAL)?.kimlikVarsayim).toBe(false);
    expect(terminalSahnesi(dogrulandi, kare('Stop', { sessionId: DIGER_OTURUM }))).toBe(dogrulandi);
    // Varsayılan oturumun farklı kimlikli SessionEnd'i de oturumu kapatır.
    expect(terminalSahnesi(ilk, kare('SessionEnd', { sessionId: DIGER_OTURUM })).has(TERMINAL)).toBe(false);
  });

  it('gerçek oturumda farklı kimlikli olay hâlâ atılır; gerçek SessionStart varsayımı kaldırır', () => {
    const gercek = terminalSahnesi(new Map(), kare('SessionStart'));
    expect(gercek.get(TERMINAL)?.kimlikVarsayim).toBeUndefined();
    for (const olay of ['PermissionRequest', 'Notification', 'PreToolUse', 'SessionEnd'] as const) {
      expect(terminalSahnesi(gercek, kare(olay, { sessionId: DIGER_OTURUM }))).toBe(gercek);
    }
    const varsayim = terminalSahnesi(new Map(), { ...kare('SessionStart'), baslangic: true });
    const yeniden = terminalSahnesi(varsayim, kare('SessionStart', { sessionId: DIGER_OTURUM }));
    expect(yeniden.get(TERMINAL)?.kimlikVarsayim).toBeUndefined();
    expect(terminalSahnesi(yeniden, kare('PermissionRequest'))).toBe(yeniden);
    // Başlangıç işareti yalnız SessionStart'ta varsayım kurar.
    const ortadan = terminalSahnesi(new Map(), { ...kare('PreToolUse'), baslangic: true });
    expect(ortadan.get(TERMINAL)?.kimlikVarsayim).toBeUndefined();
  });

  it('terminal durumunu normal sahne akışından ayrı sunar ve kayıt kipinde temiz tutar', () => {
    const sec = { gmId: 'gm', calisanlar: [], projeler: [{ id: 'ofis', durum: 'aktif' as const }] };
    const model = new SahneModeli(sec);
    const terminal = model.terminalUygula(kare('PermissionRequest'), sabitSaat);
    expect(terminal.get(TERMINAL)?.ts).toBe(100);
    expect(model.terminal).toBe(terminal);
    expect(model.karakterIdleri()).toEqual(expect.arrayContaining(['gm', 'ofis']));
    expect(model.karakterIdleri()).not.toContain(`terminal:${TERMINAL}`);
    expect(model.baslangic('ofis').durum).toBe('bosta');
    model.uygula({ type: 'calistir.durum', ts: 0, projeId: 'ofis', durum: 'hazir', port: 4110 });
    expect(model.proje('ofis')?.uygulamaPort).toBe(4110);
    expect(model.terminal).toBe(terminal);
    const yenilenen = new SahneModeli({ ...sec, onceki: model });
    expect(yenilenen.terminal).toBe(terminal);
    yenilenen.terminalUygula(kare('SessionEnd'));
    expect(yenilenen.terminal.size).toBe(0);
    expect(model.terminal).toBe(terminal);
    const kayit = new SahneModeli({ ...sec, onceki: model, kayitModu: true });
    expect(kayit.terminalUygula(kare('PermissionRequest')).size).toBe(0);
  });
});
