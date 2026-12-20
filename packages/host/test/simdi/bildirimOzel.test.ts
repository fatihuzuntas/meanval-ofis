// W9a madde 7 (v4 §27.5): `ozel` görev bitince Telegram başlıksız "Kişisel görev bitti" gider (yük yalnız
// opak kimlik); `finans` görev hiç bildirilmez.
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { OutboxCalisani } from '../../src/outbox/calisan.js';
import { m5BildirimSablonu } from '../../src/outbox/m5Sablonlari.js';
import { telegramKanaliOlustur } from '../../src/outbox/telegram.js';
import { SimdiIsBildirimleri } from '../../src/simdi/bildirim.js';
import { expect, it, vi } from 'vitest';
import { AN, KONULAR, m5Ayar, m5Outbox } from './kurulum.js';

const OZEL = '11111111-1111-4111-8111-111111111111';
const FINANS = '22222222-2222-4222-8222-222222222222';

it('özel görev başlıksız gider; finans görevi hiç kuyruğa girmez', async () => {
  const b = m5Outbox();
  const gizli = 'KANARYA-OZEL-GOREV';
  const ayar = m5Ayar({ telegram: { etkin: true, sir: 'ofis.telegram.bot', sohbetSir: 'ofis.telegram.sohbet', olaylar: KONULAR } });
  const kayitModu = new KayitModu({ takmaAdlar: () => ({}) });
  const mesajlar: string[] = [];
  const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
    if (typeof init?.body === 'string') mesajlar.push(init.body);
    return Response.json({ ok: true, result: { message_id: mesajlar.length, chat: { id: 123456 } } });
  });
  const kanal = telegramKanaliOlustur({
    fetchSarmal: new FetchSarmal({ fetchFn }), etkin: () => ayar, saat: () => AN, kayitModu,
    ozet: () => [], sirOku: ad => ad === 'ofis.telegram.bot' ? '12345:TEST_BOT_ABC' : '123456',
  });
  const outbox = new OutboxCalisani({ depo: b.depo, politika: b.politika, yazici: b.yazici, kayitModu, saat: () => AN, kanallar: { telegram: kanal } });
  try {
    for (const [id, sinif] of [[OZEL, 'ozel'], [FINANS, 'finans']] as const) {
      b.db.run("INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES (?, ?, 'kullanici', ?, 'c', 'bitti', ?)", id, AN, gizli, sinif);
      b.db.run("INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status) VALUES (?, ?, 0, 'gizli-calisan', 'gizli-proje', ?, 'bitti')", `s-${sinif}`, id, gizli);
      b.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, org_id)
        VALUES (?, ?, 1, 'claude', 'h', '/sahte', 'x', 'bitti', 'kisisel')`, `r-${sinif}`, `s-${sinif}`);
      b.yazici.onayYaz({ type: 'gorev.bitti', ts: AN, gorevId: id });
    }
    new SimdiIsBildirimleri(b.db, b).tik(AN);
    const satirlar = b.db.all<{ ref_id: string; sensitivity: string; payload_json: string; org_id: string | null }>(
      'SELECT ref_id, sensitivity, payload_json, org_id FROM notification_outbox');
    expect(satirlar).toEqual([{ ref_id: OZEL, sensitivity: 'ozel', payload_json: JSON.stringify({ kimlik: OZEL }), org_id: null }]);
    for (let i = 0; i < 2; i++) await outbox.tik();
    expect(mesajlar).toHaveLength(1);
    expect(JSON.parse(mesajlar[0] ?? '{}')).toMatchObject({ text: 'Kişisel görev bitti' });
    expect(JSON.stringify(mesajlar)).not.toMatch(/KANARYA|gizli-calisan|gizli-proje/);
  } finally {
    b.kapat();
  }
});

it('şablon: özel görev sabit metin, finans ve diğer özel konular null', () => {
  expect(m5BildirimSablonu({ topic: 'task_done', sensitivity: 'ozel' }, { kimlik: OZEL })).toBe('Kişisel görev bitti');
  expect(m5BildirimSablonu({ topic: 'task_done', sensitivity: 'finans' }, { kimlik: FINANS })).toBeNull();
  expect(m5BildirimSablonu({ topic: 'approval_pending', sensitivity: 'ozel' }, { kimlik: OZEL })).toBeNull();
});
