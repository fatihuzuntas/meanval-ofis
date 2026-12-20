// @vitest-environment jsdom
// D4/D5 renderer bulguları: kart geçersizleştirme, mod geçişi sızıntısı, gerçek host durumlarında kurtarma düğmeleri.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import { doluTaslak, durumYaniti, kayitYaniti, ofisIle, onizlemeYaniti, type SahteKopru } from './yardimci.js';
import { sahteKopru } from './isKabulKopru.js';

afterEach(cleanup);

const UUID = '123e4567-e89b-42d3-a456-426614174001';
const KAYDET = "Onayla ve CRM'e yaz";

function kopruKur(ek: Record<string, (p: unknown) => unknown> = {}): SahteKopru {
  return sahteKopru({
    'intake.baslat': () => durumYaniti('oturum-1', doluTaslak()),
    'intake.yanitla': () => durumYaniti('oturum-1', doluTaslak()),
    'intake.onizle': () => onizlemeYaniti(),
    'intake.onayHazirla': () => kayitYaniti(),
    ...ek,
  });
}

async function kartaGel(kopru: SahteKopru) {
  const r = ofisIle(createElement(IsKabul), { kopru });
  fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Gerçek Müşteri Telefonu 0555' } });
  fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
  await screen.findByRole('button', { name: 'Önizlemeyi yenile' });
  fireEvent.click(screen.getByRole('button', { name: 'Önizlemeyi yenile' }));
  await screen.findByText('Önizleme satırları');
  fireEvent.click(screen.getByRole('button', { name: 'Kayda hazırla' }));
  return r;
}

const modDegistir = async (kopru: SahteKopru, istemci: { cagir: (m: string, p: unknown, s: { safeParse: () => { success: true; data: number } }) => Promise<unknown> }) => {
  kopru.modRev = 1;
  await istemci.cagir('olmayan', {}, { safeParse: () => ({ success: true, data: 0 }) });
};

describe('seçim değişince kart (D4 IsKabul.tsx:248)', () => {
  it('yayın seçimi değişince eski onay kartı kalkar; yazma düğmesi yeni karta kadar yok', async () => {
    const kopru = kopruKur();
    await kartaGel(kopru);
    await screen.findByRole('button', { name: KAYDET });
    fireEvent.click(screen.getByLabelText(/Teklifi kamuya aç/));
    await waitFor(() => expect(screen.queryByRole('button', { name: KAYDET })).toBeNull());
    expect(screen.queryByText('Canlı CRM veritabanına yazılır')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Kayda hazırla' }));
    expect(await screen.findByRole('button', { name: KAYDET })).toBeTruthy();
    expect(kopru.cagrilar.filter((c) => c.method === 'intake.kaydet')).toHaveLength(0);
  });

  it('hazırlık sürerken seçim değişirse gelen kart eski seçime aittir ve atılır', async () => {
    let birak: (v: unknown) => void = () => undefined;
    const bekle = new Promise((coz) => { birak = coz; });
    const kopru = kopruKur({ 'intake.onayHazirla': () => bekle });
    await kartaGel(kopru);
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.onayHazirla')).toBe(true));
    fireEvent.click(screen.getByLabelText(/Teklifi kamuya aç/), {});
    birak(kayitYaniti());
    await waitFor(() => expect((screen.getByRole('button', { name: 'Kayda hazırla' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('button', { name: KAYDET })).toBeNull();
  });
});

describe('kayıt modu geçişi (D4 IsKabul.tsx:173)', () => {
  it('girdi ve açık kart hemen silinir; durum yanıtı gelmese de müşteri verisi DOM\'da kalmaz', async () => {
    const kopru = kopruKur({ 'intake.durum': () => new Promise(() => undefined) });
    const { istemci } = await kartaGel(kopru);
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: '0555 123 45 67' } });
    await screen.findByText('Canlı CRM veritabanına yazılır');
    await modDegistir(kopru, istemci);
    await waitFor(() => expect((screen.getByLabelText('Mesajınız') as HTMLTextAreaElement).value).toBe(''));
    expect(screen.queryByText('Canlı CRM veritabanına yazılır')).toBeNull();
    expect(screen.queryByRole('button', { name: KAYDET })).toBeNull();
    expect(document.body.textContent).not.toContain('0555');
  });

  it('mod geçişinden önce başlayan kaydet yanıtı eski kartı geri yüklemez', async () => {
    const kart = kayitYaniti();
    let birak: (v: unknown) => void = () => undefined;
    const bekle = new Promise((coz) => { birak = coz; });
    const kopru = kopruKur({
      'intake.onayHazirla': () => kart,
      'intake.kaydet': () => bekle,
      'intake.durum': () => kayitYaniti({ revizyon: 2, asama: 'kaydediliyor' }),
    });
    const { istemci } = await kartaGel(kopru);
    fireEvent.click(await screen.findByRole('button', { name: KAYDET }));
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.kaydet')).toBe(true));
    await modDegistir(kopru, istemci);
    birak({ ...kart, asama: 'kaydedildi', revizyon: 3 });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("CRM'e kaydedildi.")).toBeNull();
    // Süzülmüş durum host'tan yeniden alınmıştır (kaydet sürerken kart vardı).
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.durum')).toBe(true));
  });
});

describe('gerçek host durumlarında kurtarma düğmeleri (D4 KayitKarti.tsx:70)', () => {
  it('ikinci iş: host asama=hata + ikinciIs döner; iki karar düğmesi çizilir, hata kodu Türkçe', async () => {
    const hazir = kayitYaniti();
    const kopru = kopruKur({
      'intake.onayHazirla': () => hazir,
      'intake.kaydet': () => ({
        ...hazir, revizyon: 1, asama: 'hata', ikinciIs: ['append_proposal_payments', 'vazgec'],
        hata: { kod: 'second_job_decision_required', httpDurum: 409, mevcutProjeDetayId: UUID },
      }),
      'intake.ikinciIs': () => ({ ...hazir, asama: 'kaydedildi', revizyon: 2 }),
    });
    await kartaGel(kopru);
    fireEvent.click(await screen.findByRole('button', { name: KAYDET }));
    const grup = await screen.findByRole('group', { name: 'Aynı müşteride ikinci iş' });
    expect(screen.getByRole('alert').textContent).toContain('proje detayı zaten kayıtlı');
    expect(screen.queryByRole('button', { name: KAYDET })).toBeNull();
    fireEvent.click(within(grup).getByRole('button', { name: 'Yalnız teklif ve ödeme ekle' }));
    await screen.findByText("CRM'e kaydedildi.");
    expect(kopru.cagrilar.find((c) => c.method === 'intake.ikinciIs')?.params).toMatchObject({ karar: 'append_proposal_payments' });
  });

  it('belirsiz sonuç: taslak + tekrar + zaman aşımı; "Aynı kayıtla yeniden dene" aynı kimlik/hash ile gider', async () => {
    const hazir = kayitYaniti();
    let deneme = 0;
    const kopru = kopruKur({
      'intake.onayHazirla': () => hazir,
      'intake.kaydet': () => (++deneme === 1
        ? { ...hazir, asama: 'taslak', revizyon: 1, tekrar: true, hata: { kod: 'zaman_asimi' } }
        : { ...hazir, asama: 'kaydedildi', revizyon: 1, tekrar: false }),
    });
    await kartaGel(kopru);
    fireEvent.click(await screen.findByRole('button', { name: KAYDET }));
    const dene = await screen.findByRole('button', { name: 'Aynı kayıtla yeniden dene' });
    expect(screen.getByRole('alert').textContent).toContain('belirsiz');
    expect(screen.getByText('Sonuç belirsiz')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reddet' })).toBeNull();
    // Bekleyen makbuz varken seçim kilitli.
    expect(screen.getByRole('button', { name: 'Kayda hazırla' }).matches(':disabled')).toBe(true);
    fireEvent.click(dene);
    await screen.findByText("CRM'e kaydedildi.");
    const [ilk, ikinci] = kopru.cagrilar.filter((c) => c.method === 'intake.kaydet');
    expect(ikinci?.params).toEqual(ilk?.params);
  });

  it('CRM kaydı tamam, yerel kurulum hatası: "Kayıt başarısız" değil; kurulum uyarısı ve yeniden deneme', async () => {
    const kopru = kopruKur({
      'intake.kaydet': () => kayitYaniti({
        asama: 'kaydedildi', revizyon: 2, kurulum: 'proje_kurulumu_bekliyor', hata: { kod: 'proje_kurulumu_bekliyor' }, kart: undefined,
      }),
      'intake.kurulumDene': () => kayitYaniti({ asama: 'kaydedildi', revizyon: 3, kurulum: 'hazir', projeId: 'ornek-tekstil', kart: undefined }),
    });
    await kartaGel(kopru);
    fireEvent.click(await screen.findByRole('button', { name: KAYDET }));
    await screen.findByText("CRM'e kaydedildi.");
    expect(screen.queryByText('Kayıt başarısız')).toBeNull();
    expect(screen.getByText('CRM kaydı tamam')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Kurulumu yeniden dene' }));
    expect(await screen.findByText(/Proje hazır: ornek-tekstil/)).toBeTruthy();
  });
});

describe('yarım kalan kayıtlar', () => {
  it('bekleyen makbuzlu oturum listelenir; "Devam et" kartı host\'tan yükler', async () => {
    const kart = kayitYaniti({ asama: 'taslak', tekrar: true, hata: { kod: 'zaman_asimi' } });
    const kopru = kopruKur({
      'intake.durum': (p) => ((p as { bekleyen?: boolean }).bekleyen === true
        ? { oturumlar: [{ oturumId: 'oturum-1', tekrar: true, kurulum: 'yok' }] }
        : kart),
    });
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Devam et' }));
    expect(await screen.findByRole('button', { name: 'Aynı kayıtla yeniden dene' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Yarım kalan kayıtlar' })).toBeNull();
  });
});
