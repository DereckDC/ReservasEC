/**
 * Cliente de PayPhone (Ecuador) — flujo "Botón de Pago por redirección".
 * Docs: https://docs.payphone.app/boton-de-pago-por-redireccion
 *
 * 1. Prepare  → devuelve payWithCard / payWithPayPhone (válidos 10 min, abrir en pestaña completa).
 * 2. PayPhone redirige a responseUrl?id=<transactionId>&clientTransactionId=<nuestro id>
 * 3. Confirm  → DEBE llamarse en menos de 5 minutos o PayPhone reversa automáticamente.
 * Montos SIEMPRE en centavos enteros: amount = amountWithoutTax + amountWithTax + tax + service + tip
 */
import { randomBytes } from 'node:crypto';

export interface PayphoneAmounts {
  amount: number;
  amountWithoutTax: number;
  amountWithTax: number;
  tax: number;
}

/**
 * Desglosa un total en centavos según la tarifa de IVA del negocio.
 * - pricesIncludeTax = true: el total ya incluye IVA → se separa base imponible e impuesto.
 * - pricesIncludeTax = false: el IVA se suma al total.
 */
export function computePayphoneAmounts(totalCents: number, taxRatePercent: number, pricesIncludeTax: boolean): PayphoneAmounts {
  if (!Number.isInteger(totalCents) || totalCents <= 0) {
    throw new Error('El monto a cobrar debe ser un entero positivo en centavos');
  }
  const rate = Number(taxRatePercent) || 0;
  if (rate <= 0) {
    return { amount: totalCents, amountWithoutTax: totalCents, amountWithTax: 0, tax: 0 };
  }
  if (pricesIncludeTax) {
    const base = Math.round(totalCents / (1 + rate / 100));
    const tax = totalCents - base;
    return { amount: totalCents, amountWithoutTax: 0, amountWithTax: base, tax };
  }
  const tax = Math.round((totalCents * rate) / 100);
  return { amount: totalCents + tax, amountWithoutTax: 0, amountWithTax: totalCents, tax };
}

/** Identificador único de transacción (máx. 50 caracteres según PayPhone). */
export function generateClientTransactionId(): string {
  return `RE${Date.now().toString(36)}${randomBytes(4).toString('hex')}`.toUpperCase();
}

export interface PayphonePrepareInput extends PayphoneAmounts {
  clientTransactionId: string;
  responseUrl: string;
  cancellationUrl: string;
  storeId?: string | null;
  reference?: string;
  email?: string | null;
  currency?: string;
}

export interface PayphonePrepareResponse {
  paymentId: string;
  payWithPayPhone: string;
  payWithCard: string;
}

export interface PayphoneConfirmResponse {
  statusCode: number; // 3 = Aprobada, 2 = Cancelada
  transactionStatus: string; // "Approved" | "Canceled"
  transactionId: number;
  clientTransactionId: string;
  amount: number;
  authorizationCode?: string;
  cardBrand?: string;
  lastDigits?: string;
  message?: string;
  [key: string]: unknown;
}

export class PayphoneError extends Error {
  status: number;
  details: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function call<T>(baseUrl: string, token: string, path: string, body: unknown): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) {
    const message = (data && typeof data === 'object' && data.message) || `PayPhone respondió ${response.status}`;
    throw new PayphoneError(message, response.status, data);
  }
  return data as T;
}

export function createPayphoneClient(baseUrl: string, token: string) {
  return {
    prepare(input: PayphonePrepareInput) {
      return call<PayphonePrepareResponse>(baseUrl, token, '/api/button/Prepare', {
        amount: input.amount,
        amountWithoutTax: input.amountWithoutTax,
        amountWithTax: input.amountWithTax,
        tax: input.tax,
        service: 0,
        tip: 0,
        currency: input.currency || 'USD',
        clientTransactionId: input.clientTransactionId,
        storeId: input.storeId || undefined,
        reference: input.reference?.slice(0, 100),
        responseUrl: input.responseUrl,
        cancellationUrl: input.cancellationUrl,
        email: input.email || undefined,
        timeZone: -5,
        lang: 'es',
      });
    },
    confirm(id: number, clientTxId: string) {
      return call<PayphoneConfirmResponse>(baseUrl, token, '/api/button/V2/Confirm', { id, clientTxId });
    },
    /** Reverso total. PayPhone solo lo permite el mismo día de la transacción (hasta 23:59 EC). */
    reverseByClientTransactionId(clientTransactionId: string) {
      return call<boolean>(baseUrl, token, '/api/Reverse/Client', { clientId: clientTransactionId });
    },
  };
}

export function isApproved(result: Pick<PayphoneConfirmResponse, 'statusCode' | 'transactionStatus'>): boolean {
  return result.statusCode === 3 && String(result.transactionStatus).toLowerCase() === 'approved';
}

/** PayPhone a veces repite la marca ("PayPhone PayPhone") y en pruebas usa cardType "Test". */
export function normalizeCardBrand(brand?: string | null, cardType?: string | null): string | null {
  const words = String(brand || '').trim().split(/\s+/).filter(Boolean);
  const unique = words.filter((w, i) => i === 0 || w.toLowerCase() !== words[i - 1].toLowerCase()).join(' ');
  const label = unique || null;
  if (String(cardType || '').toLowerCase() === 'test') return label ? `${label} (prueba)` : 'Tarjeta de prueba';
  return label;
}
