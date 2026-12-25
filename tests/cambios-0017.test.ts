import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../server/lib/csp';
import { appointmentReminderEmail, passwordRecoveryEmail, trialEndingEmail } from '../server/lib/email';
import { netBalance } from '../server/lib/money';
import { computePayphoneAmounts } from '../server/lib/payphone';
import { tomorrowEcuador } from '../server/lib/reminders';
import { ecuadorDaysUntil } from '../server/routes/subscriptions';
import { resolvePageSeo } from '../server/seo';
import { parseWalkIn } from '../src/lib/db';
import { answerConfirm, askConfirm, getDialogState } from '../src/lib/dialogs';
import { balanceDue, withTax } from '../src/lib/format';

describe('saldo cuando los precios no incluyen IVA', () => {
  const apt = { payment_status: 'deposit_paid' as const, price_at_booking: 100, amount_due: 50, tax_rate_added: 15 };

  it('$100 con abono del 50 % se cobra completo: 57.50 + 57.50 = 115', () => {
    const deposit = computePayphoneAmounts(5000, 15, false).amount;
    const balance = computePayphoneAmounts(Math.round(netBalance(apt) * 100), 15, false).amount;
    expect([deposit, balance]).toEqual([5750, 5750]);
    expect(balanceDue(apt)).toBe(57.5);
    expect(withTax(100, apt)).toBe(115);
  });

  it('lo que se muestra coincide con lo que cobra PayPhone, centavo a centavo', () => {
    for (let cents = 1; cents <= 20000; cents += 7) {
      const charged = computePayphoneAmounts(cents, 15, false).amount;
      expect(Math.round(withTax(cents / 100, { tax_rate_added: 15 }) * 100)).toBe(charged);
    }
  });

  it('si el precio ya incluye IVA no se suma nada', () => {
    expect(balanceDue({ ...apt, tax_rate_added: 0 })).toBe(50);
    expect(withTax(18, {})).toBe(18);
  });
});

describe('tareas diarias', () => {
  it('mañana se calcula con la hora de Ecuador', () => {
    expect(tomorrowEcuador(Date.parse('2026-12-26T03:00:00Z'))).toBe('2026-12-26'); // 25 dic, 22:00 en Quito
    expect(tomorrowEcuador(Date.parse('2026-12-31T13:00:00Z'))).toBe('2027-01-01');
  });

  it('cuenta los días que faltan para el fin de la prueba', () => {
    const end = '2026-12-28T20:14:00Z';
    expect(ecuadorDaysUntil(end, Date.parse('2026-12-25T13:00:00Z'))).toBe(3);
    expect(ecuadorDaysUntil(end, Date.parse('2026-12-27T13:00:00Z'))).toBe(1);
    expect(ecuadorDaysUntil(end, Date.parse('2026-12-28T13:00:00Z'))).toBe(0);
    expect(trialEndingEmail({ businessName: 'X', trialEnd: end, daysLeft: 1, url: 'u' }).subject).toContain('termina mañana');
  });

  it('los correos escapan los datos del negocio y del cliente', () => {
    const mail = appointmentReminderEmail({
      clientName: '<b>Ana</b>', businessName: 'Spa <script>', serviceName: 'Masaje', professionalName: 'Luz', date: '2026-12-26',
      startTime: '09:30:00', address: '', phone: '', pending: false, cancellationHours: 2, url: 'https://x.ec',
    });
    expect(mail.subject).toContain('09:30');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).not.toContain('<b>Ana');
    expect(mail.html).toContain('26 de diciembre');
    expect(passwordRecoveryEmail('https://x.ec/restablecer#token=abc').html).toContain('restablecer#token=abc');
  });
});

describe('reservas manuales de personas sin cuenta', () => {
  it('toma los datos reales de la nota', () => {
    expect(parseWalkIn('Cliente Manual: Juan Pérez (0991, Sin email).\nNotas: Ninguna')).toEqual({ name: 'Juan Pérez', phone: '0991', email: undefined });
    expect(parseWalkIn('Primera vez')).toBeNull();
    expect(parseWalkIn(null)).toBeNull();
  });
});

describe('páginas legales y privadas', () => {
  it('privacidad y términos son públicas; restablecer no se indexa', async () => {
    const privacy = await resolvePageSeo('/privacidad');
    expect([privacy.status, privacy.robots]).toEqual([200, 'index,follow']);
    expect((await resolvePageSeo('/terminos')).title).toContain('Términos de uso');
    const reset = await resolvePageSeo('/restablecer');
    expect([reset.status, reset.robots]).toEqual([200, 'noindex,nofollow']);
  });
});

describe('seguridad', () => {
  it('la política de contenido no permite scripts en línea', () => {
    const script = contentSecurityPolicy().split('; ').find((d) => d.startsWith('script-src'));
    expect(script).toBe("script-src 'self'");
  });
});

describe('avisos propios', () => {
  it('askConfirm espera la respuesta', async () => {
    const answer = askConfirm({ title: '¿Seguro?' });
    expect(getDialogState().confirm?.title).toBe('¿Seguro?');
    answerConfirm(true);
    expect(await answer).toBe(true);
    expect(getDialogState().confirm).toBeNull();
  });

  it('las contraseñas tienen botón para mostrarlas', () => {
    for (const file of readdirSync('src/components').filter((f) => f.endsWith('.tsx'))) {
      expect(readFileSync(`src/components/${file}`, 'utf8'), `${file}: usa <PasswordInput>`).not.toMatch(/type="password"/);
    }
  });

  it('nadie usa alert(), confirm() del navegador ni letra menor a 11px', () => {
    for (const file of readdirSync('src/components').filter((f) => f.endsWith('.tsx'))) {
      const source = readFileSync(`src/components/${file}`, 'utf8');
      expect(source, file).not.toMatch(/\balert\(/);
      expect(source, file).not.toMatch(/(?:!|if \()confirm\(/);
      expect(source, file).not.toMatch(/text-\[(?:\d|10)(?:\.\d+)?px\]/);
    }
  });
});
