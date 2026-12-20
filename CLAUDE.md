# Meanval Ofis

3B izometrik ajan ofisi içeren masaüstü uygulaması. Claude, Codex ve agy "çalışan" olarak projeleri, MCP'leri, Coolify'ı, hesapları ve iş kabulünü yönetir.

- Katkı kuralları: `CONTRIBUTING.md`. Kurulum: `docs/kurulum.md`.
- Bu dosya global talimatları ezer; çakışmada bu dosya kazanır.

## Sert kısıtlar (pazarlıksız)

- `--dangerously-skip-permissions`, `bypassPermissions`, `--dangerously-bypass-approvals-and-sandbox` SDK, rutin, Codex ve agy hattında kullanılmaz. Tek istisna gömülü Claude terminalidir (elle verilen iş); orada kalkan yalnız kesin retleri (ofis veri dizini, kasa, AI atfı, kayıt modu) ve ilan kipinin kurallarını uygular.
- Uygulama sağlayıcı OAuth token'ını okumaz, saklamaz. Uygulama sırları Keychain'de.
- Oturumlar hep kullanıcının normal aboneliğinde açılır; uygulama hesap ya da kota geçişi yapmaz. Yalnız yerel, telemetri yok.
- Başka projelerin kodu lisansı izin vermedikçe kopyalanmaz; yalnız fikir düzeyinde referans.
- Hiçbir commit, PR veya tag Claude/Anthropic/AI atfı taşımaz. `--no-verify` yok.
- Kayıt modu (ekran kaydı gizliliği) açıkken gövde boşaltılır, adlar takma ada çevrilir; okunamazsa AÇIK başlar. Testler ağsızdır (sahte CLI, sahte HTTP).
- TypeScript strict, test, küçük modül. Boş ofis sıfır token harcar.

## Stack

pnpm 12 workspace · TypeScript 6.0.x strict (ESM, NodeNext, göreli importlar `.js`) · zod 4 · vitest 5 · Electron 45 +
React + R3F renderer (sandbox, contextIsolation, CSP) · ince main · detached sistem Node 24 host (0600 Unix soketi,
`node:sqlite`, tek yazar) · YAML niyet (`ofis.yaml`, `surum: 4`) + SQLite çalışma anı + şifreli kişisel kasa.

Yapı: `apps/desktop` (main, preload, renderer, sahne) · `packages/contracts` (şema, IPC, redaksiyon) ·
`packages/host` · `packages/sahne-model` · `packages/yerlesim` · `tools/sahte-cli` (sahte sağlayıcılar) ·
`tools/ofis-mac` (Swift EventKit yardımcısı; `swift build` bozuk, paketleme `swiftc` yedeğiyle derler). Kurulum ve yapılandırma: `docs/kurulum.md`.

Kurallar: dosya ≤ 400 satır, `any` yok, `executeJavaScript` yok, kimlikler ASCII Türkçe, yorumlar kısa Türkçe.

## Kod haritası (token tasarrufu)

- Bir şey aramadan önce `docs/harita/README.md` (soru → dosya tablosu). Tablo, RPC, ekran, modül yeri oradan
  bulunur; repo taraması yalnız harita cevap vermezse.
- Dizin, tablo, RPC, ekran ekleyen ya da taşıyan iş ilgili harita dosyasını aynı değişiklikte günceller;
  `packages/host/test/harita/tazelik.test.ts` eksik/yanlış yolda kırmızı olur.
- `docs/YAPAY-ZEKA-REHBERI.md` kavramlar, akışlar ve güvenlik modeli için; yol ve şema için harita esastır.

## Kapılar

Sıra: `typecheck → lint → test → build` (kökten):

```bash
pnpm typecheck    # tsc -p tsconfig.json && pnpm -r run typecheck
pnpm lint         # eslint .
pnpm test         # vitest run (ağsız, sahte CLI ve sahte HTTP)
pnpm build        # pnpm -r run build
```

Tek paket: `pnpm --filter @ofis/host typecheck|test` (paketler: `@ofis/contracts`, `@ofis/host`, `@ofis/desktop`,
`@ofis/sahne-model`, `@ofis/yerlesim`, `@ofis/sahte-cli`). Dar lint: `pnpm exec eslint <yol>`.
Çalıştırma: `pnpm --filter @ofis/desktop dev`; paket: `pnpm paket` (ad-hoc imzalı `.app`).
