import { createHash } from 'node:crypto';
import forge from 'node-forge';
import { describe, expect, it } from 'vitest';
import { generarClaveAcceso, modulo11, validarClaveAcceso } from '../server/lib/sri/claveAcceso';
import { casilleros104, fechaVencimiento, periodosDeclaracion } from '../server/lib/sri/calendario';
import { calcularTotales, construirFacturaXml, xmlText } from '../server/lib/sri/factura';
import { firmarComprobante, readCertificateInfo } from '../server/lib/sri/firma';
import { detectarTipo, validarCedula, validarIdentificacion, validarRuc } from '../server/lib/sri/identificacion';
import { parseMensajes } from '../server/lib/sri/webservice';

describe('clave de acceso (módulo 11)', () => {
  it('coincide con ejemplos de la ficha técnica del SRI', () => {
    for (const clave of [
      '2110201101179214673900110020010000000011234567813',
      '0503201201176001321000110010030009900641234567814',
    ]) {
      expect(modulo11(clave.slice(0, 48))).toBe(Number(clave[48]));
      expect(validarClaveAcceso(clave)).toBe(true);
    }
  });

  it('genera claves de 49 dígitos con la estructura correcta', () => {
    const clave = generarClaveAcceso({
      fechaEmision: '2026-11-28',
      tipoComprobante: '01',
      ruc: '1713175071001',
      ambiente: '1',
      estab: '001',
      ptoEmi: '002',
      secuencial: 123,
      codigoNumerico: '12345678',
    });
    expect(clave).toHaveLength(49);
    expect(clave.slice(0, 8)).toBe('28112026');
    expect(clave.slice(8, 10)).toBe('01');
    expect(clave.slice(10, 23)).toBe('1713175071001');
    expect(clave[23]).toBe('1');
    expect(clave.slice(24, 30)).toBe('001002');
    expect(clave.slice(30, 39)).toBe('000000123');
    expect(validarClaveAcceso(clave)).toBe(true);
  });
});

describe('identificaciones', () => {
  it('valida cédulas', () => {
    expect(validarCedula('1710034065')).toBe(true);
    expect(validarCedula('1713175071')).toBe(true);
    expect(validarCedula('1713175072')).toBe(false);
    expect(validarCedula('9910034065')).toBe(false);
    expect(validarCedula('17100340')).toBe(false);
  });

  it('valida RUC de persona natural y sociedad', () => {
    expect(validarRuc('1713175071001')).toBe(true);
    expect(validarRuc('1713175072001')).toBe(false);
    expect(validarRuc('1790011674001')).toBe(true);
    expect(validarRuc('1713175071000')).toBe(false);
  });

  it('detecta el tipo y valida consumidor final', () => {
    expect(detectarTipo('9999999999999')).toBe('07');
    expect(detectarTipo('1713175071001')).toBe('04');
    expect(detectarTipo('1713175071')).toBe('05');
    expect(detectarTipo('AB123456')).toBe('06');
    expect(validarIdentificacion('07', '9999999999999')).toBeNull();
    expect(validarIdentificacion('05', '123')).not.toBeNull();
  });
});

describe('totales de la factura', () => {
  it('precio con IVA 15% incluido: separa base e impuesto', () => {
    const t = calcularTotales([{ codigo: 'S1', descripcion: 'Corte + Barba', cantidad: 1, precio: 18 }], 15, true);
    expect(t.subtotalIva).toBe(15.65);
    expect(t.iva).toBe(2.35);
    expect(t.total).toBe(18);
  });

  it('precio sin IVA: el impuesto se suma', () => {
    const t = calcularTotales([{ codigo: 'S1', descripcion: 'X', cantidad: 2, precio: 10 }], 15, false);
    expect(t.subtotalIva).toBe(20);
    expect(t.iva).toBe(3);
    expect(t.total).toBe(23);
  });

  it('tarifa 0%', () => {
    const t = calcularTotales([{ codigo: 'S1', descripcion: 'X', cantidad: 1, precio: 10 }], 0, true);
    expect(t).toMatchObject({ subtotalIva: 0, subtotal0: 10, iva: 0, total: 10 });
  });
});

// --- Firma XAdES-BES con un certificado de prueba generado aquí mismo ---
function crearP12(password: string) {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '0a1b2c';
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86400000);
  const attrs = [
    { shortName: 'CN', value: 'PRUEBA FIRMA' },
    { shortName: 'O', value: 'ReservasEC Tests' },
    { shortName: 'C', value: 'EC' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: '3des' });
  return forge.util.encode64(forge.asn1.toDer(p12Asn1).getBytes());
}

const XMLNS = 'xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:etsi="http://uri.etsi.org/01903/v1.3.2#"';

describe('firma XAdES-BES', () => {
  const password = 'clave-prueba';
  const p12 = crearP12(password);
  const totales = calcularTotales([{ codigo: 'S1', descripcion: 'Corte & Barba <premium>', cantidad: 1, precio: 18 }], 15, true);
  const xml = construirFacturaXml({
    emisor: {
      ruc: '1713175071001', razonSocial: 'BARBERÍA DEMO', nombreComercial: 'Barbería Demo', dirMatriz: 'Quito',
      estab: '001', ptoEmi: '001', ambiente: '1', obligadoContabilidad: false, regimen: 'rimpe_emprendedor',
    },
    comprador: { tipo: '07', identificacion: '9999999999999', razonSocial: 'CONSUMIDOR FINAL' },
    claveAcceso: generarClaveAcceso({
      fechaEmision: '2026-11-28', tipoComprobante: '01', ruc: '1713175071001', ambiente: '1',
      estab: '001', ptoEmi: '001', secuencial: 1, codigoNumerico: '00000001',
    }),
    secuencial: 1,
    fechaEmision: '2026-11-28',
    ivaRate: 15,
    totales,
    formaPago: '01',
    infoAdicional: { Email: 'cliente@correo.com' },
  });

  it('el XML de la factura tiene la estructura esperada y escapa caracteres', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><factura id="comprobante" version="1.1.0">')).toBe(true);
    expect(xml).toContain('<fechaEmision>28/11/2026</fechaEmision>');
    expect(xml).toContain('<codigoPorcentaje>4</codigoPorcentaje>');
    expect(xml).toContain('<importeTotal>18.00</importeTotal>');
    expect(xml).toContain('<contribuyenteRimpe>CONTRIBUYENTE RÉGIMEN RIMPE</contribuyenteRimpe>');
    expect(xml).toContain('Corte &amp; Barba &lt;premium&gt;');
    expect(xml).not.toMatch(/<\w+\/>/); // sin etiquetas autocerradas (forma canónica)
    expect(xmlText('a "b"')).toBe('a "b"'); // C14N no escapa comillas en texto
  });

  it('lee la información del certificado', () => {
    const info = readCertificateInfo(p12, password);
    expect(info.subject).toContain('CN=PRUEBA FIRMA');
    expect(info.serialNumber).toBe(String(0x0a1b2c));
    expect(() => readCertificateInfo(p12, 'incorrecta')).toThrow(/contraseña/);
  });

  it('firma: digest del comprobante y firma RSA verificables', () => {
    const signed = firmarComprobante(xml, p12, password);
    const comprobante = xml.replace(/^<\?xml[^>]*\?>/, '');

    // La firma queda dentro del elemento raíz, justo antes del cierre
    expect(signed.endsWith('</ds:Signature></factura>')).toBe(true);

    // 1) Digest del comprobante (transformación enveloped: el documento sin la firma)
    const digestComprobante = signed.match(/URI="#comprobante">[\s\S]*?<ds:DigestValue>([^<]+)<\/ds:DigestValue>/)![1];
    expect(digestComprobante).toBe(createHash('sha1').update(comprobante, 'utf8').digest('base64'));

    // 2) Digest de SignedProperties (con los namespaces heredados, como hace C14N)
    const signedProps = signed.match(/<etsi:SignedProperties[\s\S]*?<\/etsi:SignedProperties>/)![0];
    const digestProps = signed.match(/Type="http:\/\/uri.etsi.org\/01903#SignedProperties"[\s\S]*?<ds:DigestValue>([^<]+)</)![1];
    expect(digestProps).toBe(
      createHash('sha1').update(signedProps.replace('<etsi:SignedProperties', `<etsi:SignedProperties ${XMLNS}`), 'utf8').digest('base64'),
    );

    // 3) Firma RSA-SHA1 sobre SignedInfo canonicalizado
    const signedInfo = signed.match(/<ds:SignedInfo[\s\S]*?<\/ds:SignedInfo>/)![0];
    const signatureValue = signed.match(/<ds:SignatureValue[^>]*>([\s\S]*?)<\/ds:SignatureValue>/)![1].replace(/\s/g, '');
    const certB64 = signed.match(/<ds:X509Certificate>([\s\S]*?)<\/ds:X509Certificate>/)![1].replace(/\s/g, '');
    const cert = forge.pki.certificateFromAsn1(forge.asn1.fromDer(forge.util.decode64(certB64)));
    const md = forge.md.sha1.create();
    md.update(signedInfo.replace('<ds:SignedInfo', `<ds:SignedInfo ${XMLNS}`), 'utf8');
    const ok = (cert.publicKey as forge.pki.rsa.PublicKey).verify(md.digest().bytes(), forge.util.decode64(signatureValue));
    expect(ok).toBe(true);
  });

  it('rechaza contraseñas incorrectas', () => {
    expect(() => firmarComprobante(xml, p12, 'otra')).toThrow(/contraseña/);
  });
});

describe('respuestas del SRI', () => {
  it('extrae los mensajes de error de la recepción', () => {
    const resp =
      '<soap:Envelope><soap:Body><ns2:validarComprobanteResponse><RespuestaRecepcionComprobante><estado>DEVUELTA</estado>' +
      '<comprobantes><comprobante><claveAcceso>123</claveAcceso><mensajes>' +
      '<mensaje><identificador>35</identificador><mensaje>ARCHIVO NO CUMPLE ESTRUCTURA XML</mensaje><informacionAdicional>detalle</informacionAdicional><tipo>ERROR</tipo></mensaje>' +
      '<mensaje><identificador>43</identificador><mensaje>CLAVE ACCESO REGISTRADA</mensaje><tipo>ERROR</tipo></mensaje>' +
      '</mensajes></comprobante></comprobantes></RespuestaRecepcionComprobante></ns2:validarComprobanteResponse></soap:Body></soap:Envelope>';
    const msgs = parseMensajes(resp);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toMatchObject({ identificador: '35', mensaje: 'ARCHIVO NO CUMPLE ESTRUCTURA XML', informacionAdicional: 'detalle', tipo: 'ERROR' });
    expect(msgs[1].identificador).toBe('43');
  });
});

describe('calendario de declaraciones', () => {
  it('vence según el noveno dígito del RUC y se traslada si cae en fin de semana', () => {
    // RUC 1713175071001 → noveno dígito 7 → día 22
    expect(fechaVencimiento('1713175071001', 2026, 12)).toBe('2026-12-22'); // martes
    expect(fechaVencimiento('1713175081001', 2026, 11)).toBe('2026-11-24'); // dígito 8 → 24 (martes)
    expect(fechaVencimiento('1713175011001', 2026, 1)).toBe('2026-01-12'); // dígito 1 → 10 (sábado) → lunes 12
  });

  it('régimen general: periodos mensuales que vencen el mes siguiente', () => {
    const p = periodosDeclaracion('1713175071001', 'general', new Date(Date.UTC(2026, 10, 28)), 3);
    expect(p.map((x) => x.key)).toEqual(['2026-11', '2026-10', '2026-09']);
    expect(p[1]).toMatchObject({ from: '2026-10-01', to: '2026-10-31', dueDate: '2026-11-23' }); // 22 nov 2026 es domingo
  });

  it('RIMPE emprendedor: semestral; negocio popular: no declara IVA', () => {
    const p = periodosDeclaracion('1713175071001', 'rimpe_emprendedor', new Date(Date.UTC(2026, 10, 28)), 6);
    expect(p[0]).toMatchObject({ key: '2026-S2', from: '2026-07-01', to: '2026-12-31', dueDate: '2027-01-22' });
    expect(p[1]).toMatchObject({ key: '2026-S1', dueDate: '2026-07-22' });
    expect(periodosDeclaracion('1713175071001', 'rimpe_negocio_popular', new Date())).toEqual([]);
  });

  it('casilleros 104 de referencia', () => {
    const c = casilleros104({ subtotal_iva: 100, subtotal_0: 20, iva: 15 });
    expect(c.find((x) => x.casillero === '421')?.valor).toBe(15);
    expect(c.find((x) => x.casillero === '401')?.valor).toBe(100);
  });
});
