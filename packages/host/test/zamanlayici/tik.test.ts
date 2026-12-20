import { expect, it, vi } from 'vitest';
import { TIK_MS, zamanlayiciBaslat } from '../../src/zamanlayici/tik.js';

it('açılışta ve 60 saniyede tik verir, 120 saniyeyi aşınca uykudan dönüş bildirir', async () => {
  vi.useFakeTimers();
  let simdi = 0;
  const tik = vi.fn();
  const hata = vi.fn();
  const durdur = zamanlayiciBaslat({ saat: () => simdi, tik, hata });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(tik).toHaveBeenLastCalledWith({ simdi: 0, acilis: true, uykudanDondu: false });
    simdi = 120_000;
    await vi.advanceTimersByTimeAsync(TIK_MS);
    expect(tik).toHaveBeenLastCalledWith({ simdi, acilis: false, uykudanDondu: false });
    simdi += 120_001;
    await vi.advanceTimersByTimeAsync(TIK_MS);
    expect(tik).toHaveBeenLastCalledWith({ simdi, acilis: false, uykudanDondu: true });
    expect(hata).not.toHaveBeenCalled();
  } finally {
    await durdur();
    vi.useRealTimers();
  }
});
