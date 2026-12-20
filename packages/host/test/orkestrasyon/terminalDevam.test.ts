// kosu.hariciYap → gömülü terminal kaynağı: yalnız proje kökünde koşmuş, iş hassasiyetli, oturumu diskte Claude koşusu.
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { profilOku, type SabitProfil } from '../../src/orkestrasyon/profil.js';
import { terminalDevamKaynagi } from '../../src/orkestrasyon/terminalDevam.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum } from './yardimci.js';

const OTURUM = '0b5c2f9e-1d3a-4c8b-9e7f-2a6d4b8c1e30';
let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k?.db.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

/** `yazar` kukla projesine izinli; koşu asılı kalır, servis durunca `interrupted` olur. */
async function kesikKosu(oturumId: string, projeli: boolean, sensitivity?: 'ozel'): Promise<string> {
  const v = await ofisYaml(dizin);
  const yazar = v.calisanlar?.find((c) => c.id === 'yazar');
  if (yazar === undefined) throw new Error('yazar yok');
  if (projeli) yazar.projeler = ['kukla'];
  const claude = new SahteAdaptor('claude', () => ({ oturumId, olaylar: [{ type: 'started' }], asili: true }));
  k = await kur(dizin, kayit(claude), {}, v);
  await k.servis.baslat();
  const s = await k.servis.olustur({
    calisanId: 'yazar', prompt: 'iş', ...(projeli ? { projeId: 'kukla' } : {}), ...(sensitivity === undefined ? {} : { sensitivity }),
  });
  await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
  await k.servis.durdur();
  return s.kosuId;
}

describe('terminal kaynağı (kosu.hariciYap)', () => {
  it('projeli Claude koşusu: sessionId, proje hedefi ve hesap döner; koşu yine external', async () => {
    const id = await kesikKosu(OTURUM, true);
    const r = await k!.servis.hariciYap({ kosuId: id });
    expect(r.terminal).toEqual({ sessionId: OTURUM, hedef: { tur: 'proje', projeId: 'kukla', ad: 'kukla' }, hesapId: 'claude-ana' });
    expect(durum(k!.db, id)).toBe('external');
  });

  it('projesiz koşu (çalışan klasörü) terminal kaynağı vermez', async () => {
    const id = await kesikKosu(OTURUM, false);
    expect((await k!.servis.hariciYap({ kosuId: id })).terminal).toBeUndefined();
  });

  it('UUID olmayan oturum kimliği ve özel görev terminale taşınmaz', async () => {
    const id = await kesikKosu('oturum-h', true);
    expect((await k!.servis.hariciYap({ kosuId: id })).terminal).toBeUndefined();
    await k!.servis.durdur();
    k!.yazici.kapat();
    k!.db.kapat();
    k = undefined;
    await rm(dizin, { recursive: true, force: true });
    dizin = await geciciDizin();
    const ozel = await kesikKosu(OTURUM, true, 'ozel');
    expect((await k!.servis.hariciYap({ kosuId: ozel })).terminal).toBeUndefined();
  });

  describe('koşullar', () => {
    let id: string;
    let profil: SabitProfil;
    const ayar = () => ({ etkin: () => k!.veri, ofisYamlYolu: join(dizin, 'yaml', 'ofis.yaml'), veriDizini: join(dizin, 'veri'), db: k!.db });
    const kaynak = (p: SabitProfil | null, kayitModu = false) =>
      terminalDevamKaynagi(k!.servis.depo.kosu(id)!, p, k!.servis.depo, ayar(), kayitModu);

    beforeEach(async () => {
      id = await kesikKosu(OTURUM, true);
      const p = await profilOku(join(dizin, 'veri', 'kosular'), id);
      if (p === null) throw new Error('profil yok');
      profil = p;
    });

    it('uygun koşuda kaynak var; kayıt modunda ya da profilsiz yok', () => {
      expect(kaynak(profil).terminal?.sessionId).toBe(OTURUM);
      expect(kaynak(profil, true)).toEqual({});
      expect(kaynak(null)).toEqual({});
    });

    it('araçsız ve finans profili, değişmiş hesap dizini terminale taşınmaz', () => {
      expect(kaynak({ ...profil, erisim: 'aracsiz' })).toEqual({});
      expect(kaynak({ ...profil, claude: { mcpProfili: 'finans' } })).toEqual({});
      expect(kaynak({ ...profil, hesapDizini: join(dizin, 'baska-hesap') })).toEqual({});
    });

    it('worktree koşusu (oturum worktree klasöründe) terminale taşınmaz', async () => {
      await mkdir(join(dizin, 'veri', 'worktree', id), { recursive: true });
      expect(kaynak(profil)).toEqual({});
    });
  });
});
