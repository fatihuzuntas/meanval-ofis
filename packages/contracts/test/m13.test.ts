// M13 sözleşme eki: gelen komut profili, worktree/Blender bayrakları, compose eşleme, Coolify yazma kartı.
import { describe, expect, it } from 'vitest';
import { CalistirComposePortlariSonucuSemasi } from '../src/calistir.js';
import { OfisYamlSemasi } from '../src/ofisYaml.js';
import { CoolifyYazmaHazirlaParamsSemasi, CoolifyYazmaKartiSemasi } from '../src/ortamlar.js';
import { MetodSemasi, SONUC_SOZLESMELERI } from '../src/rpc.js';

const TABAN = { surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } } };

describe('M13 sözleşmeleri', () => {
  it('ofis.yaml: uzaktanCalistir yalnız kimlik eşlemesi; worktree ve mcpProfili isteğe bağlı', () => {
    const v = OfisYamlSemasi.parse({
      ...TABAN, telegram: { gelenKomutlar: true, uzaktanCalistir: { web: 'dev' } },
      odalar: [{ id: 'o', ad: 'O' }], hesaplar: [{ id: 'h', saglayici: 'codex', home: 'varsayilan' }],
      calisanlar: [{ id: 'u', oda: 'o', rol: '3B', saglayici: 'codex', hesap: 'h', mcpProfili: 'blender', worktree: true }],
      codex: { blenderMcp: { komut: '/opt/homebrew/bin/uvx', argumanlar: ['blender-mcp'] } },
    });
    expect(v.telegram?.uzaktanCalistir).toEqual({ web: 'dev' });
    expect(OfisYamlSemasi.safeParse({ ...TABAN, telegram: { uzaktanCalistir: { web: 'dev; rm -rf' } } }).success).toBe(false);
    expect(OfisYamlSemasi.safeParse({ ...TABAN, telegram: { uzaktanCalistir: { '../x': 'dev' } } }).success).toBe(false);
  });

  it('yeni metotlar sonuç sözleşmesine bağlı ve ad taşıyabilir sayılır', () => {
    for (const m of ['calistir.composePortlari', 'coolify.yazmaHazirla', 'coolify.yazmaKarar'] as const) {
      expect(MetodSemasi.parse(m)).toBe(m);
      expect(SONUC_SOZLESMELERI[m]?.adIcermez).toBe(false);
    }
  });

  it('Coolify yazma yalnız deploy/restart; compose sonucu sınırlı alan', () => {
    expect(CoolifyYazmaHazirlaParamsSemasi.safeParse({ panelId: 'main', uuid: 'app1', fiil: 'deploy' }).success).toBe(true);
    expect(CoolifyYazmaHazirlaParamsSemasi.safeParse({ panelId: 'main', uuid: 'app1', fiil: 'stop' }).success).toBe(false);
    expect(CoolifyYazmaHazirlaParamsSemasi.safeParse({ panelId: 'main', uuid: 'a/b', fiil: 'deploy' }).success).toBe(false);
    expect(CoolifyYazmaKartiSemasi.safeParse({
      kartId: '11111111-1111-4111-8111-111111111111', panelId: 'main', kurumId: 'meanval', uuid: 'app1', uygulamaAd: null,
      fiil: 'restart', durum: 'acik', olusturma: 1, karar: null, deploymentUuid: null, mesaj: null,
    }).success).toBe(true);
    expect(CalistirComposePortlariSonucuSemasi.safeParse({
      procId: '11111111-1111-4111-8111-111111111111', durum: 'okundu', observedAt: 1,
      eslemeler: [{ servis: 'web', hedefPort: 80, yayinPort: 8081, protokol: 'tcp', dosyaylaAyni: true, komut: 'x' }],
    }).success).toBe(false);
  });
});
