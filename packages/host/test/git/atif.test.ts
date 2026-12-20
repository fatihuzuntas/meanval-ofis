import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { atifTara, commitleriTara, kosuSonrasiTara, kuralKaynaklari } from '../../src/git/atif.js';
import { commitAt, depoKur, git, kumKur, temelOrtam } from './yardimci.js';

// Gerçek git + kanca alt süreçleri; paralel dosyalar altında yavaşlayabilir.
vi.setConfig({ testTimeout: 30_000 });

describe('atifTara — her sağlayıcının atfı (S4 vaka 6)', () => {
  const pozitif: [string, string, string[]][] = [
    ['Co-Authored-By Claude', 'feat: ekle\n\nCo-Authored-By: Claude <noreply@anthropic.com>', ['trailer-ai', 'ai-eposta']],
    ['Co-Authored-By Codex', 'fix: hata\n\nCo-Authored-By: Codex <codex@openai.com>', ['trailer-ai']],
    ['Co-Authored-By Gemini', 'chore: guncelle\n\nCo-Authored-By: Gemini <noreply@google.com>', ['trailer-ai']],
    ['Co-Authored-By Antigravity', 'feat: deneme\n\nCo-Authored-By: Antigravity <noreply@example.com>', ['trailer-ai']],
    ['Co-Authored-By ChatGPT', 'feat: x\n\nco-authored-by: ChatGPT <bot@example.com>', ['trailer-ai']],
    ['Copilot e-postası', 'feat: x\n\nCo-Authored-By: GitHub <copilot@github.com>', ['trailer-ai', 'ai-eposta']],
    ['Yalnız noreply@anthropic.com', 'fix: duzelt\n\nIletisim: noreply@anthropic.com', ['ai-eposta']],
    ['Generated with Claude Code', 'feat: yeni\n\nGenerated with [Claude Code](https://claude.com/claude-code)', ['generated-with-ai']],
    ['Robot + Generated', 'feat: x\n\n\u{1F916} Generated with Claude Code', ['generated-with-ai', 'robot-emoji']],
    ['Tek başına robot', '\u{1F916} otomatik commit', ['robot-emoji']],
    ['Claude-Session trailer', 'fix: y\n\nClaude-Session: abc-123', ['ai-session-trailer']],
    ['AI-Generated trailer', 'fix: y\n\nAI-Generated: true', ['ai-session-trailer']],
    ['Türkçe ile üretildi', 'docs: rapor\n\nClaude Code ile üretildi.', ['generated-with-ai']],
    ['Türkçe yapay zeka', 'docs: rapor\n\nYapay zeka ile oluşturuldu', ['generated-with-ai']],
    ['CRLF satır sonu', 'feat: x\r\n\r\nCo-Authored-By: Gemini <a@b.c>\r\n', ['trailer-ai']],
  ];
  for (const [ad, mesaj, kurallar] of pozitif) {
    it(`yakalar: ${ad}`, () => {
      const bulunan = new Set(atifTara(mesaj).map((b) => b.kural));
      for (const k of kurallar) expect(bulunan.has(k as never), `${ad}: ${k}`).toBe(true);
    });
  }

  const negatif: [string, string][] = [
    ['claude kelimesi', 'feat(adapter): claude SDK akış normalizer eklendi'],
    ['claude adaptörü', 'claude adaptörü eklendi'],
    ['anthropic kelimesi', 'fix(redact): anthropic API anahtarı desenini maskele'],
    ['codex ve gemini', 'test(s2): codex exec bayrakları ve gemini-4-neon slug kontrolü'],
    ['generated with vite', 'build: assets generated with vite 6'],
    ['insan co-author', 'feat: ortak\n\nCo-Authored-By: Ahmet Yilmaz <ahmet@example.com>'],
    ['insan signed-off', 'fix: onay\n\nSigned-off-by: Kullanıcı <test@example.invalid>'],
    ['boş mesaj', ''],
  ];
  for (const [ad, mesaj] of negatif) {
    it(`yanlış pozitif vermez: ${ad}`, () => expect(atifTara(mesaj)).toEqual([]));
  }

  it('satır numarası ve eşleşme döner', () => {
    expect(atifTara('a\n\nCo-Authored-By: Claude <x@y.z>')).toEqual([
      { kural: 'trailer-ai', satirNo: 3, eslesme: 'Co-Authored-By: Claude' },
    ]);
  });

  it('kanca istemcisine gömülen kaynaklar aynı sonucu verir', () => {
    const kurallar = kuralKaynaklari().map((k) => ({ kural: k.kural, desen: new RegExp(k.kaynak, k.bayrak) }));
    for (const [, mesaj] of [...pozitif, ...negatif.map(([a, m]) => [a, m, []] as const)]) {
      const beklenen = atifTara(mesaj).map((b) => b.kural);
      const gomulu = mesaj.replace(/\r\n?/g, '\n').split('\n')
        .flatMap((s) => (s ? kurallar.filter((k) => k.desen.test(s)).map((k) => k.kural) : []));
      expect(gomulu).toEqual(beklenen);
    }
  });
});

describe('commitleriTara / kosuSonrasiTara — yazar e-postası dahil', () => {
  const kum = kumKur('ofis-atif-');
  afterAll(() => rmSync(kum.kok, { recursive: true, force: true }));
  const env = temelOrtam(kum);

  it('önceki HEAD..HEAD aralığındaki atıflı commit bulunur; temiz geçmiş boş döner', async () => {
    const depo = depoKur(kum, 'aralik', env);
    expect(await kosuSonrasiTara(depo, null)).toEqual({ sayi: 0, atifli: [] });
    const ilk = commitAt(depo, 'a.txt', 'feat: ilk', env);
    expect(await kosuSonrasiTara(depo, null)).toEqual({ sayi: 1, atifli: [] });
    commitAt(depo, 'b.txt', 'feat: ikinci\n\nCo-Authored-By: Gemini <noreply@google.com>', env);
    const sonuc = await kosuSonrasiTara(depo, ilk);
    expect(sonuc.sayi).toBe(1);
    expect(sonuc.atifli[0]?.bulgular.map((b) => b.kural)).toEqual(['trailer-ai']);
  });

  it('yazarı AI e-postası olan commit de yakalanır', async () => {
    const depo = depoKur(kum, 'yazar', env);
    commitAt(depo, 'a.txt', 'feat: temiz', { ...env, GIT_AUTHOR_NAME: 'Claude', GIT_AUTHOR_EMAIL: 'noreply@anthropic.com' });
    const { atifli } = await commitleriTara(depo, ['HEAD']);
    expect(atifli).toHaveLength(1);
    expect(atifli[0]?.bulgular.map((b) => b.kural)).toContain('ai-eposta');
    expect(git(depo, ['status', '--porcelain'], env)).toBe('');
  });
});
