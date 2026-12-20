// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { KotaCubugu } from '../../src/renderer/ortak/KotaCubugu.js';
import { CanliAkis } from '../../src/renderer/sekmeler/CanliAkis.js';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { KimNeYapabilir } from '../../src/renderer/sekmeler/KimNeYapabilir.js';
import { raporuAyir } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { ofisIle, olay, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const SA = 'a'.repeat(40);
function hucre(sg: string, ek: Record<string, unknown> = {}) {
  return { saglayici: sg, durum: 'hazir', kanit: 'denendi', tohumKanit: 'tahmin', gozlemZamani: 1_700_000_000_000, gerekce: 'Yoklandı.', ...ek };
}
function satir(id: string, ad: string, ek: Record<string, unknown> = {}) {
  return {
    id, ad, durum: 'hazir', hucreler: [hucre('codex')], rota: ['codex'], dogrudanUretimYok: false,
    gorevBaslatilabilir: true, gerekce: 'Hazır.', elleDevam: null, ...ek,
  };
}
const yetenekListesi = (satirlar: unknown[], mcp: unknown[] = []) => ({ satirlar, mcp, sonYoklama: 1_700_000_000_000 });

describe('Onay ve eylem kartları', () => {
  it('onay kartı tek tıkla izin/ret verir; metin düzenlenemez', async () => {
    const kopru = sahteKopru({ 'onay.coz': (p) => ({ onayId: (p as { onayId: string }).onayId, durum: 'izin' }) });
    const { olaylar } = ofisIle(createElement(CanliAkis), { kopru });
    act(() => olaylar.ekle(olay('onay.bekliyor', { runId: 'r1', gorevId: 'g1', onayId: 'o1', tur: 'deploy', ozet: 'coolify restart api', durum: 'bekliyor' })));
    const kart = await screen.findByRole('listitem', { name: 'Onay bekliyor' });
    expect(within(kart).getByText('coolify restart api')).toBeTruthy();
    expect(within(kart).queryAllByRole('textbox')).toHaveLength(0);
    fireEvent.click(within(kart).getByRole('button', { name: 'İzin ver' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'onay.coz', params: { onayId: 'o1', izin: true } }));
    // Çağrı kaydı yanıttan önce düşer; kart yanıta dek meşgul (düğmeler kapalı). Yükte kapalı düğmeye tık
    // yutuluyordu: önce kartın yeniden açılması beklenir.
    const reddet = within(kart).getByRole('button', { name: 'Reddet' }) as HTMLButtonElement;
    await waitFor(() => expect(reddet.disabled).toBe(false));
    fireEvent.click(reddet);
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'onay.coz', params: { onayId: 'o1', izin: false } }));
  });

  it('çözülen onay kartı kalkar; kayıt modunda içerik gizli ve izin kapalı', async () => {
    const kopru = sahteKopru();
    const { olaylar } = ofisIle(createElement(CanliAkis), { kopru, kayitModu: true });
    act(() => olaylar.ekle(olay('onay.bekliyor', { runId: 'r1', onayId: 'o2', tur: 'mesaj', ozet: 'ayse@ornek.com a gönder' })));
    const kart = await screen.findByRole('listitem', { name: 'Onay bekliyor' });
    expect(within(kart).queryByText(/ayse@ornek/)).toBeNull();
    expect((within(kart).getByRole('button', { name: 'İzin ver' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(kart).getByRole('button', { name: 'Reddet' }) as HTMLButtonElement).disabled).toBe(false);
    act(() => olaylar.ekle(olay('onay.cozuldu', { runId: 'r1', onayId: 'o2', durum: 'ret' })));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Onay bekliyor' })).toBeNull());
  });

  it('komut kartı komutu birebir gösterir, bileşikse uyarır, yalnız eylemId gönderir', async () => {
    const kopru = sahteKopru({ 'eylem.yurut': (p) => ({ eylemId: (p as { eylemId: string }).eylemId, durum: 'yurutuldu', cikti: 'ok\n' }) });
    const { olaylar } = ofisIle(createElement(CanliAkis), { kopru });
    const kart = { oneri: { tur: 'komut', neden: 'derle', komut: 'pnpm build && rm -rf dist' }, bilesik: true };
    act(() => olaylar.ekle(olay('eylem.onerildi', { runId: 'r1', gorevId: 'g1', eylemId: 'e1', tur: 'komut', durum: 'acik', kart })));
    const k = await screen.findByRole('listitem', { name: 'Komut önerisi' });
    expect(within(k).getByLabelText('Çalışacak komut').textContent).toBe('pnpm build && rm -rf dist');
    expect(within(k).getByRole('alert').textContent).toMatch(/Bileşik komut/);
    expect(within(k).queryAllByRole('textbox')).toHaveLength(0);
    fireEvent.click(within(k).getByRole('button', { name: 'Yürüt' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'eylem.yurut', params: { eylemId: 'e1' } }));
    expect(await within(k).findByText('Yürütüldü.')).toBeTruthy();
    // Olay kartı kapatsa da çıktı ekranda kalır.
    act(() => olaylar.ekle(olay('eylem.yurutuldu', { runId: 'r1', eylemId: 'e1', durum: 'yurutuldu' })));
    expect(await screen.findByText('ok', { selector: 'pre' })).toBeTruthy();
  });

  it('push ön kontrolü izin vermiyorsa Yürüt kapalı ve atıflı commit görünür', async () => {
    const kopru = sahteKopru();
    const { olaylar } = ofisIle(createElement(CanliAkis), { kopru });
    const kart = {
      oneri: { tur: 'git.push', neden: 'hazır', hedef: 'origin main' }, bilesik: false,
      push: {
        uzak: 'origin', dal: 'main', commitSayisi: 2, izin: false, nedenler: ['Atıflı commit var'], uyarilar: [],
        atifli: [{ sha: SA, bulgular: [{ kural: 'trailer-ai', satirNo: 3, eslesme: 'x' }] }],
      },
    };
    act(() => olaylar.ekle(olay('eylem.onerildi', { runId: 'r1', eylemId: 'e2', tur: 'git.push', durum: 'acik', kart })));
    const k = await screen.findByRole('listitem', { name: 'Git push önerisi' });
    expect((within(k).getByRole('button', { name: 'Yürüt' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(k).getByText(/AI atfı taşıyan commit/)).toBeTruthy();
  });
});

describe('Görevler ve diff', () => {
  const rapor = 'Bitti.\n```diff\n+<img src=x onerror=alert(1)>\n-eski\n@@ -1 +1 @@\n```\n**Onay bekleyenler** yok';

  it('adım çubuğu, rapor ve diff salt metin; Kaldığı yerden oturumlu kosu.devam, baştan çalıştırma ayrı eylem', async () => {
    const sonuc = () => ({ gorevId: 'g1', kosuId: 'r2', oncekiKosuId: 'r1', durum: 'kuyrukta' });
    const kopru = sahteKopru({ 'gorev.devamEt': sonuc, 'kosu.devam': sonuc });
    const { olaylar, container } = ofisIle(createElement(Gorevler), { kopru });
    act(() => {
      olaylar.ekle(olay('gorev.olustu', { gorevId: 'g1', calisanId: 'ofis-1', durum: 'planlaniyor' }));
      olaylar.ekle(olay('adim.kuyrukta', { gorevId: 'g1', adimId: 'a1', runId: 'r1', calisanId: 'ofis-1' }));
      olaylar.ekle(olay('adim.hata', { gorevId: 'g1', adimId: 'a1', runId: 'r1', calisanId: 'ofis-1', durum: 'hata' }));
      olaylar.ekle(olay('done', { runId: 'r1', rapor, provider: 'claude', accountId: 'h', seq: 1 }));
      olaylar.ekle(olay('gorev.hata', { gorevId: 'g1', runId: 'r1', calisanId: 'ofis-1', durum: 'hata' }));
    });
    expect(await screen.findByText('Hata', { selector: '.rozet.kirmizi' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Adımlar' })).toBeTruthy();
    const diff = screen.getByRole('region', { name: 'Değişiklikler' });
    expect(diff.querySelector('img')).toBeNull();
    expect(diff.textContent).toContain('+<img src=x onerror=alert(1)>');
    expect(container.querySelector('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Kaldığı yerden' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'kosu.devam', params: { kosuId: 'r1' } }));
    expect(kopru.cagrilar.some((c) => c.method === 'gorev.devamEt')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Adımı baştan çalıştır' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'gorev.devamEt', params: { gorevId: 'g1' } }));
  });

  it('bitmiş görevde yanıt kutusu gorev.yanitla çağırır; sürerken ve hiç başlamamışta kutu yok', async () => {
    const kopru = sahteKopru({ 'gorev.yanitla': () => ({ gorevId: 'g5', kosuId: 'r6', oncekiKosuId: 'r5', durum: 'kuyrukta' }) });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    act(() => {
      olaylar.ekle(olay('gorev.olustu', { gorevId: 'g5', calisanId: 'ofis-1', durum: 'planlaniyor' }));
      olaylar.ekle(olay('adim.kuyrukta', { gorevId: 'g5', adimId: 'a1', runId: 'r5', calisanId: 'ofis-1' }));
      olaylar.ekle(olay('adim.basladi', { gorevId: 'g5', adimId: 'a1', runId: 'r5', calisanId: 'ofis-1' }));
    });
    expect(screen.queryByLabelText(/Yanıt yaz/)).toBeNull();
    act(() => {
      olaylar.ekle(olay('done', { runId: 'r5', rapor: 'Hangi seçenek? 1 mi 2 mi?', provider: 'claude', accountId: 'h', seq: 1 }));
      olaylar.ekle(olay('gorev.bitti', { gorevId: 'g5', runId: 'r5', calisanId: 'ofis-1', durum: 'bitti' }));
    });
    const kutu = await screen.findByLabelText(/Yanıt yaz/);
    fireEvent.change(kutu, { target: { value: ' 1. seçenekle devam et ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gönder, devam etsin' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'gorev.yanitla', params: { gorevId: 'g5', mesaj: '1. seçenekle devam et' } }));
    await waitFor(() => expect((screen.getByLabelText(/Yanıt yaz/) as HTMLTextAreaElement).value).toBe(''));
  });

  it('seçenekli soru düğme olur; seçim (ve not) gorev.yanitla ile tek metin olarak gider', async () => {
    const kopru = sahteKopru({ 'gorev.yanitla': () => ({ gorevId: 'g6', kosuId: 'r7', oncekiKosuId: 'r6', durum: 'kuyrukta' }) });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    const soru = { sorular: [{ soru: 'Hangi yolla?', baslik: 'Yön', coklu: false, secenekler: [{ etiket: 'Mevcut projeye ekle', aciklama: 'Önerilen' }, { etiket: 'Ayrı uygulama' }] }] };
    act(() => {
      olaylar.ekle(olay('adim.kuyrukta', { gorevId: 'g6', adimId: 'a1', runId: 'r6', calisanId: 'ofis-1' }));
      olaylar.ekle(olay('adim.basladi', { gorevId: 'g6', adimId: 'a1', runId: 'r6', calisanId: 'ofis-1' }));
      olaylar.ekle(olay('done', { runId: 'r6', rapor: 'Seçim bekliyorum.', soru, provider: 'claude', accountId: 'h', seq: 1 }));
      olaylar.ekle(olay('gorev.bitti', { gorevId: 'g6', runId: 'r6', calisanId: 'ofis-1', durum: 'bitti' }));
    });
    const gonder = await screen.findByRole('button', { name: 'Seçimi gönder' }) as HTMLButtonElement;
    expect(gonder.disabled).toBe(true);
    const secenek = screen.getByRole('button', { name: /Mevcut projeye ekle/ });
    fireEvent.click(secenek);
    expect(secenek.getAttribute('aria-pressed')).toBe('true');
    fireEvent.change(screen.getByLabelText(/Not ya da başka/), { target: { value: 'migration için bana sor' } });
    fireEvent.click(gonder);
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({
      method: 'gorev.yanitla', params: { gorevId: 'g6', mesaj: 'Seçimim:\n- Yön: Mevcut projeye ekle\n\nNot: migration için bana sor' },
    }));
  });

  it('iki sorudan yalnız birinde seçim yapılsa da gönderilir; seçilmeyen "(seçilmedi)" olur', async () => {
    const kopru = sahteKopru({ 'gorev.yanitla': () => ({ gorevId: 'g8', kosuId: 'r9', oncekiKosuId: 'r8', durum: 'kuyrukta' }) });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    const soru = { sorular: [
      { soru: 'Renk?', baslik: 'Renk', coklu: false, secenekler: [{ etiket: 'Mavi' }, { etiket: 'Yeşil' }] },
      { soru: 'Boyut?', baslik: 'Boyut', coklu: true, secenekler: [{ etiket: 'Küçük' }, { etiket: 'Büyük' }] },
    ] };
    act(() => {
      olaylar.ekle(olay('adim.kuyrukta', { gorevId: 'g8', adimId: 'a1', runId: 'r8', calisanId: 'ofis-1' }));
      olaylar.ekle(olay('adim.basladi', { gorevId: 'g8', adimId: 'a1', runId: 'r8', calisanId: 'ofis-1' }));
      olaylar.ekle(olay('done', { runId: 'r8', rapor: 'Bekliyorum.', soru, provider: 'claude', accountId: 'h', seq: 1 }));
      olaylar.ekle(olay('gorev.bitti', { gorevId: 'g8', runId: 'r8', calisanId: 'ofis-1', durum: 'bitti' }));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Mavi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Seçimi gönder' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({
      method: 'gorev.yanitla', params: { gorevId: 'g8', mesaj: 'Seçimim:\n- Renk: Mavi\n- Boyut: (seçilmedi)' },
    }));
  });

  it('Terminalde devam et son koşuyu harici yapar; kayıt modunda rapor gizli', async () => {
    const kopru = sahteKopru({ 'kosu.hariciYap': () => ({ kosuId: 'r1', durum: 'external', komutDosyasi: '/x/resume.command' }) });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru, kayitModu: true });
    act(() => {
      olaylar.ekle(olay('gorev.hata', { gorevId: 'g9', runId: 'r1', calisanId: 'c', durum: 'hata' }));
      olaylar.ekle(olay('done', { runId: 'r1', rapor: 'GİZLİ MÜŞTERİ RAPORU' }));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Terminalde devam et' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'kosu.hariciYap', params: { kosuId: 'r1' } }));
    expect(screen.queryByText(/GİZLİ MÜŞTERİ/)).toBeNull();
    expect(screen.queryByText(/resume\.command/)).toBeNull();
  });

  it('hiç başlamadan iptal edilen görevde oturum düğmeleri yok, adımı baştan çalıştırma kalır (canlı tur gözlemi)', async () => {
    const kopru = sahteKopru({ 'gorev.devamEt': () => ({ gorevId: 'g2', kosuId: 'r3', oncekiKosuId: 'r2', durum: 'kuyrukta' }) });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    act(() => {
      olaylar.ekle(olay('gorev.olustu', { gorevId: 'g2', calisanId: 'ofis-1', durum: 'planlaniyor' }));
      olaylar.ekle(olay('adim.kuyrukta', { gorevId: 'g2', adimId: 'a1', runId: 'r2', calisanId: 'ofis-1' }));
      olaylar.ekle(olay('gorev.iptal', { gorevId: 'g2', runId: 'r2', calisanId: 'ofis-1', durum: 'iptal', neden: 'iptal' }));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Adımı baştan çalıştır' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'gorev.devamEt', params: { gorevId: 'g2' } }));
    expect(screen.queryByRole('button', { name: 'Kaldığı yerden' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Terminalde devam et' })).toBeNull();
  });

  it('raporuAyir çitli ve çıplak diff\'i ayırır', () => {
    expect(raporuAyir('a\n```diff\n+x\n```\nb').diff).toBe('+x');
    expect(raporuAyir('özet\ndiff --git a/f b/f\n+y').diff).toBe('diff --git a/f b/f\n+y');
    expect(raporuAyir('düz metin').diff).toBeNull();
  });
});

describe('ofisDur, kota ve Kime', () => {
  const hesap = (ek: Record<string, unknown> = {}) => ({
    hesapId: 'cl', saglayici: 'claude', saglik: 'hazir', haftalik: 0.92, limitBitis: null,
    gozlemTs: Date.now(), kaynak: 'kosu', ofisDurUstunde: true, tasarrufUstunde: true, not: null,
    pencereler: [
      { ad: 'five_hour', kullanim: 0.12, sifirlanma: null, durum: 'allowed' },
      { ad: 'seven_day', kullanim: 0.92, sifirlanma: null, durum: 'allowed_warning' },
    ], ...ek,
  });

  it('üst bar kota metni ve ofisDur uyarısı; eski gözlem etiketlenir', async () => {
    const kopru = sahteKopru({ 'hesap.yokla': () => ({ hesaplar: [hesap({ gozlemTs: Date.now() - 3 * 3_600_000 })] }) });
    ofisIle(createElement(KotaCubugu, { bagli: true }), { kopru });
    // Açılışta yoklama yok (sağlayıcı süreci başlatmaz); yalnız "Yokla" tıklaması hesap.yokla çağırır.
    expect(await screen.findByText('Kota bilinmiyor')).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.yokla')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Kotayı yokla' }));
    expect(await screen.findByText('7g %92 · 5s %12')).toBeTruthy();
    expect(screen.getByText('Eski veri')).toBeTruthy();
    expect(screen.getByText(/Ofis durdu/)).toBeTruthy();
  });

  it('gözlemsiz kota "bilinmiyor" der, yüzde uydurmaz', async () => {
    const kopru = sahteKopru({ 'hesap.yokla': () => ({ hesaplar: [hesap({ pencereler: [{ ad: 'seven_day', kullanim: null, sifirlanma: null, durum: null }], gozlemTs: null, ofisDurUstunde: false, tasarrufUstunde: false })] }) });
    ofisIle(createElement(KotaCubugu, { bagli: true }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Kotayı yokla' }));
    expect(await screen.findByText('7g bilinmiyor')).toBeTruthy();
    expect(screen.getByText('gözlem yok')).toBeTruthy();
  });

  it('ofisDur: "Yine de çalıştır" tıklaması yineDeCalistir ile yeniden gönderir', async () => {
    let cagri = 0;
    const kopru = sahteKopru({
      'yetenek.liste': () => yetenekListesi([satir('resim_uret', 'Resim üret')]),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'simdi.durum': () => ({ observedAt: 1, eventCursor: 1, employees: [], applications: [], sessions: [], deployments: [], quotas: [], bekleyenOnay: 0, kurumKullanimi: [] }),
      'gm.planla': (p) => {
        cagri += 1;
        if ((p as { yineDeCalistir?: boolean }).yineDeCalistir !== true) throw new SahteHata('ofis_dur', 'Claude haftalık kullanımı eşiğin üstünde');
        return { tur: 'gorev', gorevId: 'g1', kaynak: 'yetenek', durum: 'suruyor', ozet: null, adimlar: [], routerCagrisi: 0 };
      },
    });
    ofisIle(createElement(Composer, { istek: { yetenekId: 'resim_uret', n: 1 } }), { kopru });
    await screen.findByRole('option', { name: 'Resim üret' });
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'logo çiz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
    expect(await screen.findByRole('button', { name: 'Yine de çalıştır' })).toBeTruthy();
    expect(cagri).toBe(1);
    expect(kopru.cagrilar.at(-1)).toEqual({ method: 'gm.planla', params: { prompt: 'logo çiz', yetenek: 'resim_uret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Yine de çalıştır' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'gm.planla', params: { prompt: 'logo çiz', yetenek: 'resim_uret', yineDeCalistir: true } }));
    expect(await screen.findByText('Görev verildi.')).toBeTruthy();
  });

  it('doğrudan çalışan seçilince gorev.olustur; model geçersizse gönderilmez', async () => {
    const kopru = sahteKopru({
      'yetenek.liste': () => yetenekListesi([]),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'calisan.liste': () => ({
        calisanlar: [{ id: 'ofis-1', takmaAd: 'ofis-1', saglayici: 'claude', hesapId: 'cl-1', tur: 'rol' }],
        hesaplar: [{ id: 'cl-1', takmaAd: 'Claude Ana', saglayici: 'claude' }],
      }),
      'gorev.olustur': () => ({ gorevId: 'g2', kosuId: 'r2', durum: 'kuyrukta' }),
    });
    ofisIle(createElement(Composer, { istek: null }), { kopru });
    await screen.findByRole('option', { name: 'ofis-1' });
    fireEvent.change(screen.getByLabelText(/Kime/), { target: { value: 'calisan:ofis-1' } });
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'test yaz' } });
    fireEvent.change(screen.getByLabelText(/Model/), { target: { value: 'kötü model!' } });
    expect((screen.getByRole('button', { name: 'Görevi ver' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Model/), { target: { value: 'sonnet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'gorev.olustur', params: { calisanId: 'ofis-1', prompt: 'test yaz', model: 'sonnet' } }));
  });
});

describe('Kim ne yapabilir', () => {
  it('probe\'suz yetenek "hazır" gösterilmez, Görev ver kapalı kalır', async () => {
    const probesiz = satir('web_arama', 'Web arama', {
      hucreler: [hucre('agy', { kanit: null, gozlemZamani: null, tohumKanit: 'yardim_dokuman', gerekce: 'Matris iddiası.' })],
    });
    const kanitli = satir('resim_uret', 'Resim üret');
    const kopru = sahteKopru({ 'yetenek.liste': () => yetenekListesi([probesiz, kanitli]) });
    ofisIle(createElement(KimNeYapabilir, { aktif: true, onGorevVer: () => undefined }), { kopru });
    const web = (await screen.findByText('Web arama')).closest('tr') as HTMLElement;
    expect(within(web).queryByText('Çalışır')).toBeNull();
    expect(within(web).getAllByText('Test edilmedi').length).toBeGreaterThan(0);
    expect(within(web).getByText(/Matris iddiası: Yardım\/doküman \(kanıt değil\)/)).toBeTruthy();
    expect((within(web).getByRole('button', { name: 'Web arama için görev ver' }) as HTMLButtonElement).disabled).toBe(true);
    const resim = screen.getByText('Resim üret').closest('tr') as HTMLElement;
    expect(within(resim).getAllByText('Çalışır').length).toBeGreaterThan(0);
    expect((within(resim).getByRole('button', { name: 'Resim üret için görev ver' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('video doğrudan üretim yok der; Görev ver kimliği Kime\'ye iletir', async () => {
    const video = satir('video', 'Video', { durum: 'desteklenmiyor', dogrudanUretimYok: true, gorevBaslatilabilir: false, gerekce: 'Doğrudan üretim yok.', hucreler: [hucre('claude', { durum: 'desteklenmiyor', kanit: null, gozlemZamani: null })] });
    const secilen: string[] = [];
    const kopru = sahteKopru({ 'yetenek.liste': () => yetenekListesi([video, satir('kod', 'Kod')]) });
    ofisIle(createElement(KimNeYapabilir, { aktif: true, onGorevVer: (id) => secilen.push(id) }), { kopru });
    const v = (await screen.findByText('Video')).closest('tr') as HTMLElement;
    expect(within(v).getAllByText('Doğrudan üretim yok').length).toBeGreaterThan(0);
    const kod = screen.getByText('Kod').closest('tr') as HTMLElement;
    fireEvent.click(within(kod).getByRole('button', { name: 'Kod için görev ver' }));
    expect(secilen).toEqual(['kod']);
  });

  it('yokla sıfır token çağrısı yapar ve listeyi yeniler', async () => {
    const kopru = sahteKopru({
      'yetenek.liste': () => yetenekListesi([satir('kod', 'Kod')]),
      'yetenek.yokla': () => ({ yoklananSaglayicilar: ['claude'], probeSayisi: 1, degisen: 0, promptGonderilmedi: true, durumlar: {} }),
    });
    ofisIle(createElement(KimNeYapabilir, { aktif: true, onGorevVer: () => undefined }), { kopru });
    await screen.findByText('Kod');
    fireEvent.click(screen.getByRole('button', { name: /Yokla/ }));
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'yetenek.liste')).toHaveLength(2));
    expect(kopru.cagrilar.some((c) => c.method === 'yetenek.yokla')).toBe(true);
  });
});
