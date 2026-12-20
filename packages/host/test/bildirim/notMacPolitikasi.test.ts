// P2-4: not hatırlatmaları ilaç modülü kapalıyken de Mac bildirim politikası kurabilir.
// İlaç açıkken özet değişmez (eski kabul geçerli kalır).
import type { OfisYaml } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { uretimPolitikaKaynagi } from '../../src/baslat/bildirim.js';
import { MAC_VADE_KONULARI } from '../../src/vade/macHedefi.js';

const kaynak = (kisisel: Record<string, unknown>) =>
  uretimPolitikaKaynagi(() => ({ kisisel } as unknown as OfisYaml), () => true)('mac');

describe('Mac bildirim politikası kaynağı', () => {
  it('yalnız notlar etkinken de politika vardır', () => {
    expect(kaynak({ notlar: { etkin: true } })).toMatchObject({ olaylar: [...MAC_VADE_KONULARI, 'kisisel_hatirlatma'] });
  });

  it('notlar ve ilaç kapalıyken yalnız vade politikası var', () => {
    expect(kaynak({ notlar: { etkin: false }, ilac: { etkin: false } })).toMatchObject({ olaylar: MAC_VADE_KONULARI });
    expect(kaynak({})).toMatchObject({ olaylar: MAC_VADE_KONULARI });
  });

  it('ilaç açıkken özet notların eklenmesinden etkilenmez', () => {
    const ilac = { etkin: true, telegram: 'kapali' };
    expect(kaynak({ ilac, notlar: { etkin: true } })?.configHash).toBe(kaynak({ ilac })?.configHash);
  });

  it('notların Telegram ayarı Mac özetini değiştirmez', () => {
    expect(kaynak({ notlar: { etkin: true, telegram: 'baslik' } })?.configHash)
      .toBe(kaynak({ notlar: { etkin: true } })?.configHash);
  });
});
