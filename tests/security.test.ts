import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '../server/lib/crypto';
import { escapeHtml } from '../server/lib/email';
import { HttpError, requireEmail, requireUuid } from '../server/lib/http';

const KEY = 'k'.repeat(40);

describe('cifrado de tokens de PayPhone', () => {
  it('cifra y descifra (ida y vuelta)', () => {
    const token = 'token-secreto-de-payphone-123';
    const encrypted = encryptSecret(token, KEY);
    expect(encrypted).not.toContain(token);
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(decryptSecret(encrypted, KEY)).toBe(token);
  });

  it('cada cifrado usa un IV distinto', () => {
    expect(encryptSecret('abc', KEY)).not.toBe(encryptSecret('abc', KEY));
  });

  it('falla con otra clave o datos alterados', () => {
    const encrypted = encryptSecret('abc', KEY);
    expect(() => decryptSecret(encrypted, 'x'.repeat(40))).toThrow();
    const parts = encrypted.split(':');
    parts[3] = Buffer.from('manipulado').toString('base64');
    expect(() => decryptSecret(parts.join(':'), KEY)).toThrow();
  });

  it('exige una clave de al menos 32 caracteres', () => {
    expect(() => encryptSecret('abc', 'corta')).toThrow();
  });
});

describe('escapeHtml (correos)', () => {
  it('neutraliza HTML inyectado', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
    expect(escapeHtml(null)).toBe('');
  });
});

describe('validaciones de la API', () => {
  it('requireUuid acepta UUID y rechaza otros valores', () => {
    expect(requireUuid('70d18328-25b7-4575-8bf8-76cc402c6312', 'id')).toBeTruthy();
    expect(() => requireUuid('biz-1', 'id')).toThrow(HttpError);
    expect(() => requireUuid(undefined, 'id')).toThrow(HttpError);
  });

  it('requireEmail normaliza y valida', () => {
    expect(requireEmail('  Dueno@Local.EC ')).toBe('dueno@local.ec');
    expect(() => requireEmail('no-es-correo')).toThrow(HttpError);
  });
});
