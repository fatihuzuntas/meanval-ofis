import { describe, expect, it } from 'vitest';
import type { SurecSonucu } from '../../../src/adapters/ortak/surecGrubu.js';
import { codexSatiriAyristir, hataSinifla } from '../../../src/adapters/codex/ayristir.js';
import { akistanGecir, fixtureSatirlari } from './yardimci.js';

const bitis = (ek: Partial<SurecSonucu> = {}): SurecSonucu => ({ neden: 'cikti', kod: 0, sinyal: null, stderrSon: '', ...ek });

describe('codex JSONL → KosuOlayi (fixture)', () => {
  it('01 kısa yanıt: started(session) → text → usage → done(rapor)', async () => {
    const { olaylar, akis } = akistanGecir(await fixtureSatirlari('01-kisa-yanit.jsonl'));
    expect(olaylar.map(o => o.type)).toEqual(['started', 'text', 'usage', 'done']);
    expect(olaylar.every(o => o.sessionId === '84350747-3b5a-4a94-8f75-80fed258aae6')).toBe(true);
    expect(olaylar.map(o => o.seq)).toEqual([0, 1, 2, 3]);
    expect(olaylar[2]).toMatchObject({ type: 'usage', in: 21896 - 12288, out: 6, cache: 12288 });
    expect(olaylar[3]).toMatchObject({ type: 'done', rapor: 'tamam' });
    const s = akis.sonuc(bitis());
    expect(s).toMatchObject({ durum: 'tamam', rapor: 'tamam', cikisKodu: 0, sessionId: '84350747-3b5a-4a94-8f75-80fed258aae6' });
    expect(s.kullanim).toEqual({ in: 9608, out: 6, cache: 12288 });
  });

  it('02 kabuk: command start/end eşlenir (araId), zsh sarmalı açılır, rapor son mesaj', async () => {
    const { olaylar, akis } = akistanGecir(await fixtureSatirlari('02-dosya-duzenleme-kabuk.jsonl'));
    const araclar = olaylar.filter(o => o.type === 'tool_use');
    expect(araclar).toHaveLength(2);
    expect(araclar[0]).toMatchObject({ phase: 'start', kind: 'command', ad: 'exec_command', araId: 'item_1' });
    expect(araclar[0]).not.toHaveProperty('ok');
    expect(araclar[1]).toMatchObject({ phase: 'end', kind: 'command', ok: true, araId: 'item_1' });
    expect(araclar[0]?.type === 'tool_use' && araclar[0].ozet).toMatch(/^printf/);
    expect(akis.rapor).toBe('Bitti.');
  });

  it('03 apply_patch + reasoning: file_change yalnız yol ve tür taşır', async () => {
    const { olaylar } = akistanGecir(await fixtureSatirlari('03-apply-patch-reasoning.jsonl'));
    expect(olaylar.filter(o => o.type === 'reasoning')).toHaveLength(2);
    const degisiklik = olaylar.find(o => o.type === 'tool_use' && o.kind === 'file_change' && o.phase === 'end');
    expect(degisiklik).toMatchObject({ ad: 'apply_patch', ok: true, ozet: 'update <DENEME>/kukla/not.txt, add <DENEME>/kukla/uc.txt' });
  });

  it('05 web_search: başlangıçta boş sorgu, bitişte URL', async () => {
    const { olaylar } = akistanGecir(await fixtureSatirlari('05-web-search-ogesi.jsonl'));
    const web = olaylar.filter(o => o.type === 'tool_use');
    expect(web.map(o => o.type === 'tool_use' && [o.kind, o.phase, o.ozet])).toEqual([
      ['web_search', 'start', 'web araması'], ['web_search', 'end', 'https://example.com'],
    ]);
  });

  it('06/07 araçsız: "Code Mode is unavailable" öğe hatası yok sayılır; collab → subagent', async () => {
    const alt = akistanGecir(await fixtureSatirlari('06-collab-alt-ajan-hata-ogesi.jsonl'));
    expect(alt.olaylar.some(o => o.type === 'error')).toBe(false);
    expect(alt.olaylar.filter(o => o.type === 'tool_use').map(o => o.type === 'tool_use' && o.kind)).toEqual(['subagent', 'subagent']);
    const sema = akistanGecir(await fixtureSatirlari('07-output-schema-aracsiz.jsonl'));
    expect(sema.olaylar.some(o => o.type === 'error')).toBe(false);
    expect(JSON.parse(sema.akis.rapor)).toMatchObject({ karar: 'red', eksikler: ['Ekran görüntüsü'] });
    expect(sema.akis.sonuc(bitis()).durum).toBe('tamam');
  });

  it('11 geçersiz model: öğe uyarısı kurtarılabilir, ölümcül hata tek kez, sonuç hata', async () => {
    const { olaylar, akis } = akistanGecir(await fixtureSatirlari('11-hata-gecersiz-model.jsonl'));
    const hatalar = olaylar.filter(o => o.type === 'error');
    expect(hatalar.map(o => o.type === 'error' && [o.kod, o.kurtarilabilir])).toEqual([
      ['oge_hatasi', true], ['model_not_found', false],
    ]);
    expect(olaylar.some(o => o.type === 'done')).toBe(false);
    const s = akis.sonuc(bitis({ kod: 1 }));
    expect(s.durum).toBe('hata');
    expect(s.hata).toContain('not supported');
  });

  it('12 yarım akış: iptalde durum iptal; çıkış 0 ama tur tamamlanmadıysa hata', async () => {
    const satirlar = await fixtureSatirlari('12-sigterm-yarim-kalan-akis.jsonl');
    expect(akistanGecir(satirlar).akis.sonuc(bitis({ neden: 'iptal', kod: null, sinyal: 'SIGTERM' })).durum).toBe('iptal');
    const { olaylar, akis } = akistanGecir(satirlar);
    const s = akis.sonuc(bitis());
    expect(s.durum).toBe('hata');
    expect(s.hata).toMatch(/tur tamamlanmadan/);
    expect(olaylar.at(-1)).toMatchObject({ type: 'error', kod: 'surec', kurtarilabilir: false });
  });

  it('kayıtlı tüm jsonl fixture’ları şemaya uygun olay üretir (geçersiz olay yok)', async () => {
    for (const ad of ['01-kisa-yanit', '02-dosya-duzenleme-kabuk', '03-apply-patch-reasoning', '04-resume-bagli-oturum',
      '05-web-search-ogesi', '06-collab-alt-ajan-hata-ogesi', '07-output-schema-aracsiz', '08-resume-sandbox-bayragi',
      '11-hata-gecersiz-model', '12-sigterm-yarim-kalan-akis', '13-resume-son-profil-sandbox']) {
      const { olaylar, akis } = akistanGecir(await fixtureSatirlari(`${ad}.jsonl`));
      expect(akis.gecersiz, ad).toBe(0);
      expect(olaylar[0]?.type, ad).toBe('started');
    }
  });
});

describe('codex satır ayrıştırıcı kenar durumları', () => {
  it('JSON olmayan, nesne olmayan ve bilinmeyen satırlar boş döner', () => {
    for (const s of ['', 'düz metin', '[]', '42', '{}', '{"type":"turn.started"}', '{"type":"item.completed","item":{"type":"todo_list"}}']) {
      expect(codexSatiriAyristir(s)).toEqual([]);
    }
  });

  it('mcp_tool_call ve reddedilen komut eşlenir', () => {
    expect(codexSatiriAyristir('{"type":"item.completed","item":{"id":"i9","type":"mcp_tool_call","server":"coolify","tool":"deploy","status":"failed","error":{"message":"x"}}}'))
      .toEqual([{ govde: { type: 'tool_use', phase: 'end', kind: 'mcp', ad: 'mcp__coolify__deploy', ozet: 'mcp__coolify__deploy', ok: false, araId: 'i9' } }]);
    const [red] = codexSatiriAyristir('{"type":"item.completed","item":{"id":"i2","type":"command_execution","command":"git push","exit_code":null,"status":"declined"}}');
    expect(red?.govde).toMatchObject({ ok: false, reddedildi: true, ozet: 'git push' });
    const { akis } = akistanGecir(['{"type":"item.completed","item":{"id":"i2","type":"command_execution","command":"git push","status":"declined"}}']);
    expect(akis.reddedilenler).toEqual(['git push']);
  });

  it('başarısız komut ok:false; uzun özet 200 karakterde kesilir', () => {
    const [olay] = codexSatiriAyristir(JSON.stringify({ type: 'item.completed', item: { id: 'i', type: 'command_execution', command: 'x'.repeat(500), exit_code: 2, status: 'failed' } }));
    expect(olay?.govde).toMatchObject({ ok: false });
    expect(olay?.govde.type === 'tool_use' && olay.govde.ozet.length).toBe(200);
  });

  it('limit hatası: önce rate_limit rejected, sonra error(kod limit) tek kez; sonuç limitli (canlı tur bulgu 5)', () => {
    const mesaj = "You've hit your usage limit. Try again later.";
    const { olaylar, akis } = akistanGecir([
      '{"type":"thread.started","thread_id":"t1"}',
      JSON.stringify({ type: 'error', message: mesaj }),
      JSON.stringify({ type: 'turn.failed', error: { message: mesaj } }),
    ]);
    // Sahne koşuyu error'da kapatır: limit ondan önce gelmeli (agy ile aynı sıra).
    expect(olaylar.map(o => o.type)).toEqual(['started', 'rate_limit', 'error']);
    expect(olaylar[1]).toMatchObject({ status: 'rejected', window: 'codex' });
    expect(olaylar[2]).toMatchObject({ kod: 'limit', kurtarilabilir: true });
    expect(akis.sonuc(bitis({ kod: 1 })).durum).toBe('limitli');
  });

  it('hata sınıflama', () => {
    expect(hataSinifla('Reconnecting... 2/5')).toEqual({ kod: 'yeniden_baglaniyor', kurtarilabilir: true });
    expect(hataSinifla('stream disconnected before completion')).toEqual({ kod: 'ag', kurtarilabilir: true });
    expect(hataSinifla('Not logged in. Run codex login')).toMatchObject({ kod: 'oturum_yok' });
    expect(hataSinifla('context window exceeded')).toMatchObject({ kod: 'baglam_asimi' });
    expect(hataSinifla('beklenmedik')).toEqual({ kod: 'saglayici_hatasi', kurtarilabilir: false });
  });

  it('yeniden bağlanma uyarısı koşuyu bitirmez', () => {
    const { akis } = akistanGecir([
      '{"type":"error","message":"Reconnecting... 1/5"}',
      '{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"ok"}}',
      '{"type":"turn.completed","usage":{"input_tokens":5,"cached_input_tokens":9,"output_tokens":1}}',
    ]);
    const s = akis.sonuc(bitis());
    expect(s.durum).toBe('tamam');
    // Önbellek girdi sayısını aşamaz.
    expect(s.kullanim).toEqual({ in: 0, out: 1, cache: 5 });
  });
});
