import { KayitModu } from '../../src/cikis/kayitModu.js';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { OutboxCalisani } from '../../src/outbox/calisan.js';
import { telegramKanaliOlustur } from '../../src/outbox/telegram.js';
import { SimdiIsBildirimleri } from '../../src/simdi/bildirim.js';
import { expect, it, vi } from 'vitest';
import { AN, KONULAR, m5Ayar, m5Outbox } from './kurulum.js';

it('biten işi ve bekleyen onayı sabit Telegram şablonuyla gönderir, kapanan onayı iptal eder', async () => {
  let simdi = AN;
  const b = m5Outbox();
  const gizli = 'KANARYA-TAM-GOREV-METNI';
  const ayar = m5Ayar({
    telegram: { etkin: true, sir: 'ofis.telegram.bot', sohbetSir: 'ofis.telegram.sohbet', olaylar: KONULAR },
  });
  const kayitModu = new KayitModu({ takmaAdlar: () => ({}) });
  const mesajlar: string[] = [];
  const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
    if (typeof init?.body === 'string') mesajlar.push(init.body);
    return Response.json({ ok: true, result: { message_id: mesajlar.length, chat: { id: 123456 } } });
  });
  const kanal = telegramKanaliOlustur({
    fetchSarmal: new FetchSarmal({ fetchFn }), etkin: () => ayar, saat: () => simdi, kayitModu,
    ozet: () => [], sirOku: ad => ad === 'ofis.telegram.bot' ? '12345:TEST_BOT_ABC' : '123456',
  });
  const outbox = new OutboxCalisani({
    depo: b.depo, politika: b.politika, yazici: b.yazici, kayitModu, saat: () => simdi, kanallar: { telegram: kanal },
  });
  const bildirim = new SimdiIsBildirimleri(b.db, b);
  try {
    b.db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('t', ?, 'kullanici', ?, 'p', 'bitti')", AN, gizli);
    b.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s', 't', 0, 'c', ?, 'bitti')", gizli);
    b.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, org_id)
      VALUES ('r', 's', 1, 'demo', 'demo', '/sahte', 'hash', 'bitti', 'meanval')`);
    b.yazici.onayYaz({ type: 'gorev.bitti', ts: simdi, gorevId: 't', ozet: gizli });
    for (const id of ['a1', 'a2', 'a3']) {
      b.yazici.onayYaz({ type: 'onay.bekliyor', ts: simdi, gorevId: 't', onayId: id, ozet: gizli }, db => {
        db.run(`INSERT INTO approval(id, run_id, task_id, kind, action_type, summary, input_json, status, requested_at)
          VALUES (?, 'r', 't', 'dis_eylem', 'git.push', ?, '{}', 'bekliyor', ?)`, id, gizli, simdi);
      });
    }

    bildirim.tik(simdi);
    bildirim.tik(simdi);
    b.db.run("UPDATE approval SET status = 'ret' WHERE id = 'a2'");
    bildirim.tik(simdi);
    for (let i = 0; i < 4; i++) await outbox.tik();
    expect(mesajlar).toHaveLength(3);
    expect(mesajlar[0]).toContain('İş tamamlandı');
    expect(mesajlar[1]).toContain('Onay bekliyor');
    expect(JSON.stringify(mesajlar)).not.toContain(gizli);
    expect(b.db.get("SELECT status FROM notification_outbox WHERE ref_id = 'a2'")).toEqual({ status: 'iptal' });

    b.db.run("UPDATE approval SET status = 'izin' WHERE id = 'a3'");
    simdi += 59 * 60_000;
    bildirim.tik(simdi);
    await outbox.tik();
    expect(mesajlar).toHaveLength(3);
    simdi += 60_000;
    bildirim.tik(simdi);
    await outbox.tik();
    expect(mesajlar).toHaveLength(4);
    expect(mesajlar[3]).toContain('Onay hâlâ bekliyor');
    expect(JSON.stringify(b.db.all('SELECT * FROM notification_outbox'))).not.toContain(gizli);
  } finally {
    b.kapat();
  }
});
