# Katkı rehberi

Kurulum: `pnpm install` (ayrıntı için `README.md`).

## Kapılar

PR açmadan önce kökten, sırayla geçmeli:

```bash
pnpm typecheck
pnpm lint
pnpm test    # ağsız: sahte CLI ve sahte HTTP
pnpm build
```

Tek paket: `pnpm --filter @ofis/<paket> typecheck|test`. Kod kuralları ve dosya yerleri için `CLAUDE.md` ve `docs/harita/README.md`; dizin, RPC ya da ekran ekleyen değişiklik ilgili harita dosyasını da günceller.

## PR akışı

1. Depoyu çatallayın, `main`'den dal açın.
2. Küçük, tek konulu değişiklik yapın; davranış değişikliğine test ekleyin.
3. Kapıları çalıştırın, PR açıklamasına ne ve neden yazın.
4. Gözden geçirme sonrası PR birleştirilir.

## Lisans

Proje Apache-2.0 ile lisanslıdır (`LICENSE`). Apache-2.0 §5 gereği, projeye bilerek sunduğunuz her katkı, ek koşul olmadan aynı lisansla verilmiş sayılır. DCO imzası gerekmez.

## Gizlilik

Kişisel veri, gerçek müşteri adı ya da sır (token, anahtar, parola) eklemeyin; testlerde ve örneklerde sentetik değer kullanın.
