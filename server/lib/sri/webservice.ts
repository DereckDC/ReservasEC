/**
 * Servicios web SOAP del SRI (esquema offline): recepción y autorización de comprobantes.
 * Pruebas: celcer.sri.gob.ec · Producción: cel.sri.gob.ec
 */
const HOSTS = {
  '1': 'https://celcer.sri.gob.ec',
  '2': 'https://cel.sri.gob.ec',
} as const;

export interface SriMensaje {
  identificador?: string;
  mensaje?: string;
  informacionAdicional?: string;
  tipo?: string;
}

export interface RespuestaRecepcion {
  estado: 'RECIBIDA' | 'DEVUELTA' | string;
  mensajes: SriMensaje[];
}

export interface RespuestaAutorizacion {
  estado: 'AUTORIZADO' | 'NO AUTORIZADO' | 'EN PROCESO' | 'SIN RESPUESTA' | string;
  numeroAutorizacion?: string;
  fechaAutorizacion?: string;
  comprobante?: string;
  mensajes: SriMensaje[];
  xmlAutorizado?: string;
}

const decodeEntities = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function firstTag(xml: string, name: string): string | undefined {
  const match = xml.match(new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`));
  return match ? match[1].trim() : undefined;
}

/** Cada mensaje del SRI viene como <mensaje><identificador/><mensaje/><informacionAdicional/><tipo/></mensaje>. */
export function parseMensajes(xml: string): SriMensaje[] {
  return xml
    .split(/<mensaje>(?=\s*<identificador>)/)
    .slice(1)
    .map((part) => ({
      identificador: firstTag(part, 'identificador'),
      mensaje: part.match(/<\/identificador>\s*<mensaje>([\s\S]*?)<\/mensaje>/)?.[1]?.trim(),
      informacionAdicional: firstTag(part, 'informacionAdicional'),
      tipo: firstTag(part, 'tipo'),
    }));
}

async function soap(url: string, body: string, timeoutMs = 20000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8' },
      body,
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok && !text.includes('Envelope')) {
      throw new Error(`El SRI respondió ${response.status}`);
    }
    return text;
  } catch (err: any) {
    if (err?.name === 'AbortError') throw new Error('El SRI no respondió a tiempo. Intenta nuevamente en unos minutos.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function enviarRecepcion(xmlFirmado: string, ambiente: '1' | '2'): Promise<RespuestaRecepcion> {
  const url = `${HOSTS[ambiente]}/comprobantes-electronicos-ws/RecepcionComprobantesOffline`;
  const body =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.recepcion">' +
    '<soapenv:Header/><soapenv:Body><ec:validarComprobante>' +
    `<xml>${Buffer.from(xmlFirmado, 'utf8').toString('base64')}</xml>` +
    '</ec:validarComprobante></soapenv:Body></soapenv:Envelope>';
  const response = await soap(url, body);
  return {
    estado: firstTag(response, 'estado') || 'SIN RESPUESTA',
    mensajes: parseMensajes(response),
  };
}

export async function consultarAutorizacion(claveAcceso: string, ambiente: '1' | '2'): Promise<RespuestaAutorizacion> {
  const url = `${HOSTS[ambiente]}/comprobantes-electronicos-ws/AutorizacionComprobantesOffline`;
  const body =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.autorizacion">' +
    '<soapenv:Header/><soapenv:Body><ec:autorizacionComprobante>' +
    `<claveAccesoComprobante>${claveAcceso}</claveAccesoComprobante>` +
    '</ec:autorizacionComprobante></soapenv:Body></soapenv:Envelope>';
  const response = await soap(url, body);

  const autorizacion = firstTag(response, 'autorizacion');
  if (!autorizacion) {
    // Aún sin respuesta (el comprobante sigue en proceso)
    return { estado: 'EN PROCESO', mensajes: parseMensajes(response) };
  }
  const estado = firstTag(autorizacion, 'estado') || 'EN PROCESO';
  const numeroAutorizacion = firstTag(autorizacion, 'numeroAutorizacion');
  const fechaAutorizacion = firstTag(autorizacion, 'fechaAutorizacion');
  let comprobante = firstTag(autorizacion, 'comprobante');
  if (comprobante) {
    comprobante = comprobante.startsWith('<![CDATA[')
      ? comprobante.slice(9, -3)
      : decodeEntities(comprobante);
  }
  const xmlAutorizado =
    estado === 'AUTORIZADO' && comprobante
      ? '<?xml version="1.0" encoding="UTF-8"?><autorizacion>' +
        `<estado>${estado}</estado><numeroAutorizacion>${numeroAutorizacion ?? ''}</numeroAutorizacion>` +
        `<fechaAutorizacion>${fechaAutorizacion ?? ''}</fechaAutorizacion><ambiente>${ambiente === '2' ? 'PRODUCCIÓN' : 'PRUEBAS'}</ambiente>` +
        `<comprobante><![CDATA[${comprobante}]]></comprobante></autorizacion>`
      : undefined;
  return { estado, numeroAutorizacion, fechaAutorizacion, comprobante, mensajes: parseMensajes(autorizacion), xmlAutorizado };
}

/**
 * El error 43 ("CLAVE ACCESO REGISTRADA") indica que esta misma clave ya fue recibida: se continúa con la autorización.
 * Ojo: el 45 ("SECUENCIAL REGISTRADO") es otro caso —el número ya se usó con otra clave— y es un rechazo.
 */
export const esClaveYaRegistrada = (r: RespuestaRecepcion) =>
  r.mensajes.some((m) => m.identificador === '43' || (!m.identificador && /CLAVE.*REGISTRAD/i.test(m.mensaje || '')));

/** El error 45 indica que el secuencial ya fue usado para este RUC, establecimiento y punto de emisión. */
export const esSecuencialRegistrado = (r: { mensajes: SriMensaje[] }) => r.mensajes.some((m) => m.identificador === '45');
