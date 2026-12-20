import { describe, expect, it } from 'vitest';
import { KayitliOlaySemasi, kosuOlayTuruMu, KOSU_OLAY_TURLERI, OlayCercevesiSemasi, OlaySemasi } from '../src/olaylar.js';
import type { Olay } from '../src/olaylar.js';
import { KosuOlayiSemasi, type KosuOlayi } from '../src/kosu.js';

const kosu = { provider: 'demo', accountId: 'hesap', runId: 'kosu', seq: 0, ts: 120 } as const;
const kosuOlaylari: Olay[] = [
  { ...kosu, type: 'started', sessionId: 'oturum' },
  { ...kosu, type: 'text', text: 'Yanıt' },
  { ...kosu, type: 'reasoning', text: 'Düşünüyor' },
  { ...kosu, type: 'tool_use', phase: 'start', kind: 'read', ad: 'Oku', ozet: 'Dosya okunuyor' },
  { ...kosu, type: 'tool_use', phase: 'end', kind: 'command', ad: 'Komut', ozet: 'Bitti', ok: true },
  { ...kosu, type: 'waiting_permission', reqId: 'onay', tur: 'git.push', ozet: 'Onay bekliyor' },
  { ...kosu, type: 'permission_resolved', reqId: 'onay', izin: false },
  { ...kosu, type: 'usage', in: 20, out: 10, cache: 2, costUsd: 0.01 },
  { ...kosu, type: 'rate_limit', status: 'allowed', window: 'gun' },
  { ...kosu, type: 'rate_limit', status: 'allowed_warning', window: 'saat', utilization: 0.9 },
  { ...kosu, type: 'rate_limit', status: 'rejected', window: 'saat', resetsAt: 240 },
  { ...kosu, type: 'done', rapor: 'Tamamlandı', modRev: 4 },
  { ...kosu, type: 'error', mesaj: 'Deneme hatası', kurtarilabilir: true },
  { ...kosu, type: 'bilgi', tur: 'sikistirma', metin: 'Bağlam özetlendi', onceToken: 703, sonraToken: 764 },
];

describe('OlaySemasi', () => {
  it.each(kosuOlaylari)('normalize $type olayını doğrular', olay => {
    expect(OlaySemasi.parse(olay)).toEqual(olay);
  });

  const ofisOlaylari: Olay['type'][] = [
    'gorev.olustu', 'plan.hazir', 'adim.kuyrukta', 'adim.devir', 'onay.bekliyor',
    'eylem.yurutuldu', 'proje.durum', 'proje.ipucu', 'calistir.durum', 'hesap.durum', 'rutin.tetik',
    'intake.started', 'intake.updated', 'intake.preview', 'intake.saved', 'intake.error',
    'crm.saved', 'crm.error', 'finance.updated', 'inventory.sync', 'inventory.repo',
    'capability.changed', 'artifact.created', 'now.updated', 'notification.queued',
    'notification.sent', 'notification.failed', 'notification.policy_accepted',
    'kesif.guncellendi',
  ];

  it.each(ofisOlaylari)('%s ofis olayında modül yükünü korur', type => {
    const olay = { type, ts: 120, modRev: 2, payload: { id: 'opak' } };
    expect(OlaySemasi.parse(olay)).toEqual(olay);
  });

  it.each([
    { ...kosu, type: 'bilinmeyen' },
    { ...kosu, type: 'notification.bilinmeyen' },
    { ...kosu, type: 'started', provider: 'bilinmeyen' },
    { ...kosu, type: 'started', seq: -1 },
    { ...kosu, type: 'started', modRev: 1.5 },
    { ...kosu, type: 'text', text: 123 },
    { ...kosu, type: 'usage', in: -1, out: 0 },
    { ...kosu, type: 'rate_limit', status: 'waiting', window: 'saat' },
    { ...kosu, type: 'tool_use', phase: 'basladi', kind: 'read', ad: 'Oku', ozet: 'Okunuyor' },
    { ...kosu, type: 'waiting_permission', reqId: 'onay', tur: 'yerel', ozet: 'Onay' },
    { type: 'done', rapor: 'Tamamlandı' },
  ])('geçersiz olayı reddeder: $type', olay => {
    expect(OlaySemasi.safeParse(olay).success).toBe(false);
  });

  it('type alanıyla koşu yükünü daraltır', () => {
    const olay: Olay = OlaySemasi.parse({ ...kosu, type: 'text', text: 'Yanıt' });
    if (olay.type !== 'text') throw new Error('Metin olayı bekleniyor');
    expect(olay.text.toLowerCase()).toBe('yanıt');
  });
});

describe('OlayCercevesiSemasi', () => {
  const cerceve = {
    tur: 'olay', abonelikId: 'a1', modRev: 3,
    olay: { id: 7, ...kosu, type: 'text', text: 'Yanıt' },
  };

  it('kayıtlı olayı imleç kimliğiyle taşır', () => {
    expect(OlayCercevesiSemasi.parse(cerceve)).toEqual(cerceve);
    const ofis = { id: 8, type: 'proje.durum', ts: 1, kimlik: 'opak' };
    expect(KayitliOlaySemasi.parse(ofis)).toEqual(ofis);
  });

  it.each([
    { ...cerceve, tur: 'yanit' },
    { ...cerceve, modRev: undefined },
    { ...cerceve, abonelikId: '' },
    { ...cerceve, olay: { ...kosu, type: 'text', text: 'Yanıt' } },
    { ...cerceve, olay: { id: 0, ...kosu, type: 'text', text: 'Yanıt' } },
    { ...cerceve, fazla: true },
  ])('geçersiz çerçeveyi reddeder (%#)', c => {
    expect(OlayCercevesiSemasi.safeParse(c).success).toBe(false);
  });
});

describe('koşu olay türleri', () => {
  it('listedeki her tür sıkı koşu şemasıdır; ofis türleri listede değildir', () => {
    for (const o of kosuOlaylari) expect(kosuOlayTuruMu(o.type), o.type).toBe(true);
    expect(new Set(kosuOlaylari.map((o) => o.type))).toEqual(new Set(KOSU_OLAY_TURLERI));
    expect(kosuOlayTuruMu('now.updated')).toBe(false);
    expect(kosuOlayTuruMu(5)).toBe(false);
  });
});

describe('OlaySemasi ↔ KosuOlayiSemasi eşliği', () => {
  type Dal = { shape: Record<string, unknown> };
  const alanlar = (dallar: readonly Dal[]) =>
    new Map(dallar.map((d) => [String((d.shape['type'] as { value: unknown }).value), Object.keys(d.shape).sort()]));

  it('her koşu türünde iki şema aynı alanları taşır (S1-S3 alanları düşmez)', () => {
    const ofis = alanlar(OlaySemasi.options.filter((d) => kosuOlayTuruMu((d.shape.type as { value?: unknown }).value)) as Dal[]);
    const kosuDallari = alanlar(KosuOlayiSemasi.options as readonly Dal[]);
    expect(ofis).toEqual(kosuDallari);
  });

  it('tarayıcı onayı iki koşu şemasından da kayıpsız geçer', () => {
    const olay = { ...kosu, type: 'waiting_permission', reqId: 'onay', tur: 'tarayici', ozet: 'Tarayıcı onayı' };
    expect(KosuOlayiSemasi.parse(olay)).toEqual(olay);
    expect(OlaySemasi.parse(olay)).toEqual(olay);
  });

  it.each([KosuOlayiSemasi, OlaySemasi])('üst araç, iş akışı ve ilerleme kimliği 200 karakterle sınırlı', sema => {
    const arac = { ...kosu, type: 'tool_use', phase: 'start', kind: 'subagent', ad: 'a', ozet: 'o', ustAraId: 'u', akisAdi: 'spec' };
    expect(sema.parse(arac)).toEqual(arac);
    expect(sema.safeParse({ ...arac, ustAraId: 'u'.repeat(201) }).success).toBe(false);
    expect(sema.safeParse({ ...arac, akisAdi: 'a'.repeat(201) }).success).toBe(false);
    const ilerleme = { ...kosu, type: 'bilgi', tur: 'ilerleme', araId: 'g1', metin: 'm' };
    expect(sema.parse(ilerleme)).toEqual(ilerleme);
    expect(sema.safeParse({ ...ilerleme, araId: 'g'.repeat(201) }).success).toBe(false);
  });

  it.each([KosuOlayiSemasi, OlaySemasi])('uzak izin yanıtında bayrak yalnız true olabilir', sema => {
    const olay = { ...kosu, type: 'permission_resolved', reqId: 'onay', izin: false, uzak: true };
    expect(sema.parse(olay)).toEqual(olay);
    expect(sema.safeParse({ ...olay, uzak: false }).success).toBe(false);
  });

  it.each<KosuOlayi>([
    { ...kosu, type: 'started', pid: 42 },
    { ...kosu, type: 'tool_use', phase: 'end', kind: 'command', ad: 'Bash', ozet: 'x', araId: 't1', reddedildi: true },
    { ...kosu, type: 'tool_use', phase: 'start', kind: 'subagent', ad: 'spec', ozet: 'x', araId: 'g1', ustAraId: 'tu1', akisAdi: 'spec' },
    { ...kosu, type: 'bilgi', tur: 'ilerleme', araId: 'g1', metin: 'Tarama · son: Grep · 3 araç · 1200 token' },
    { ...kosu, type: 'done', rapor: 'r', reddedilenler: ['git push'] },
    { ...kosu, type: 'error', mesaj: 'm', kurtarilabilir: false, kod: 'model_not_found' },
  ])('adaptör olayı $type yazıcı şemasından kayıpsız geçer', (olay) => {
    expect(OlaySemasi.parse(olay)).toEqual(olay);
  });
});
