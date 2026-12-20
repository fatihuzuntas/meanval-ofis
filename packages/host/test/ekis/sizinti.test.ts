import { afterEach, expect, it, vi } from 'vitest';
import { EK_IS_KALEMLERI } from '../../src/ekis/servis.js';
import { KapsamCikarimi } from '../../src/kapsam/cikarim.js';
import { BagDepo } from '../../src/musteri/bagDepo.js';
import { cevap, sahteClaude } from '../intake/yardimci.js';
import { AN, kur, MUSTERI, rpcKur, type EkIsKurulumu } from './ortak.js';

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; });

it('ekIs.kapsam: müşteri adı, slug, FQDN, e-posta, telefon ve tutar adaptöre gitmez; sonuç yerelde açılır', async () => {
  const fqdn = 'panel.ornekmusteri.test';
  const gizli = ['Ornek Musteri', 'ornek-musteri', fqdn, 'iletisim@ornekmusteri.test', '+90 532 123 45 67', '12.500 TL', '12.500'];
  const kanit = 'iletişim sayfası eklensin';
  const { adaptor, query } = sahteClaude(cevap({
    kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta', kanit, saat: 6, fiyat: 900_000 }],
    sorular: ['[MUSTERI_A] için form da gerekir mi?'], efor: 'iki gün',
  }));
  const baslat = vi.spyOn(adaptor, 'baslat');
  k = kur({ cikarim: { cikar: (g) => new KapsamCikarimi({
    adaptor, hesapId: 'is-kabul-hesabi', calisanId: 'is-kabul', cwd: '/tmp', kalemler: EK_IS_KALEMLERI }).cikar(g) } });
  new BagDepo(k.db).ekle({ musteriId: MUSTERI, tur: 'fqdn', deger: fqdn, durum: 'onayli', kaynak: 'test' }, AN);
  const { cagir } = rpcKur(k.servis);
  const metin = `Ornek Musteri (ornek-musteri) ${fqdn} için ${kanit}. Bütçe 12.500 TL. İletişim: iletisim@ornekmusteri.test, +90 532 123 45 67`;
  const r = await cagir('ekIs.kapsam', { musteriId: MUSTERI, metin });
  expect(r).toEqual({
    tur: 'kapsam', atilanAdet: 3, sorular: ['Ornek Musteri için form da gerekir mi?'],
    kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta', kanit, belirsizlik: null, bakimKapsaminda: false }],
  });
  expect(baslat).toHaveBeenCalledTimes(1);
  for (const [{ prompt, ekTalimat }] of baslat.mock.calls) {
    const istek = `${prompt}\n${ekTalimat ?? ''}`;
    for (const d of gizli) expect(istek).not.toContain(d);
    expect(istek).not.toMatch(/\p{N}/u);
  }
  for (const [{ prompt, options }] of query.mock.calls) {
    const dis = JSON.stringify({ prompt, talimat: options.systemPrompt });
    for (const d of gizli) expect(dis).not.toContain(d);
  }
});
