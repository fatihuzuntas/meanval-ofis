export function nesne(deger: unknown): Record<string, unknown> | undefined {
  if (deger === null || typeof deger !== 'object' || Array.isArray(deger)) return undefined;
  return deger as Record<string, unknown>;
}

export function metin(deger: unknown): string | undefined {
  return typeof deger === 'string' && deger.length > 0 ? deger : undefined;
}

export function dizi(deger: unknown): readonly unknown[] {
  return Array.isArray(deger) ? deger : [];
}

export function sayi(deger: unknown): number | undefined {
  return typeof deger === 'number' && Number.isFinite(deger) && deger >= 0 ? deger : undefined;
}
