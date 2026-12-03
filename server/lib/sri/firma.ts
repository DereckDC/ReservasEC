/**
 * Firma XAdES-BES (enveloped) de comprobantes electrónicos con el certificado .p12 del contribuyente,
 * según la ficha técnica del SRI: RSA-SHA1, digest SHA1, canonicalización C14N.
 *
 * Los digests se calculan sobre la forma canónica de cada nodo: el comprobante se genera ya
 * canonicalizado (ver factura.ts) y a los nodos internos de la firma se les agregan los namespaces
 * heredados (ds, etsi), tal como lo hace C14N inclusivo.
 */
import { createHash, randomInt } from 'node:crypto';
import forge from 'node-forge';

const NS_DS = 'http://www.w3.org/2000/09/xmldsig#';
const NS_ETSI = 'http://uri.etsi.org/01903/v1.3.2#';
const XMLNS = `xmlns:ds="${NS_DS}" xmlns:etsi="${NS_ETSI}"`;

export interface CertificateInfo {
  subject: string;
  issuer: string;
  serialNumber: string;
  validFrom: Date;
  validTo: Date;
}

interface LoadedCertificate {
  cert: forge.pki.Certificate;
  key: forge.pki.rsa.PrivateKey;
}

const sha1Base64 = (text: string) => createHash('sha1').update(text, 'utf8').digest('base64');

/** Base64 en líneas de 76 caracteres (formato habitual en XMLDSig). */
const wrap76 = (b64: string) => b64.match(/.{1,76}/g)?.join('\n') ?? b64;

function bigIntegerToBase64(value: forge.jsbn.BigInteger): string {
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  return forge.util.encode64(forge.util.hexToBytes(hex));
}

function distinguishedName(attributes: forge.pki.CertificateField[]): string {
  return [...attributes]
    .reverse()
    .map((a) => `${a.shortName || a.name || a.type}=${a.value}`)
    .join(',');
}

/** Abre el .p12 y elige el certificado cuya clave pública corresponde a la clave privada. */
function loadP12(p12Base64: string, password: string): LoadedCertificate {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const der = forge.util.decode64(p12Base64);
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, password);
  } catch {
    throw new Error('No se pudo abrir la firma electrónica: archivo .p12 inválido o contraseña incorrecta');
  }

  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ];
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];

  for (const keyBag of keyBags) {
    const key = keyBag.key as forge.pki.rsa.PrivateKey | undefined;
    if (!key) continue;
    const match = certBags.find((bag) => {
      const pub = bag.cert?.publicKey as forge.pki.rsa.PublicKey | undefined;
      return pub && pub.n && pub.n.equals(key.n);
    });
    if (match?.cert) return { cert: match.cert, key };
  }
  throw new Error('La firma electrónica no contiene un certificado con su clave privada');
}

export function readCertificateInfo(p12Base64: string, password: string): CertificateInfo {
  const { cert } = loadP12(p12Base64, password);
  return {
    subject: distinguishedName(cert.subject.attributes),
    issuer: distinguishedName(cert.issuer.attributes),
    serialNumber: BigInt(`0x${cert.serialNumber}`).toString(10),
    validFrom: cert.validity.notBefore,
    validTo: cert.validity.notAfter,
  };
}

/** Hora de firma en formato ISO con zona horaria de Ecuador (-05:00). */
function signingTime(date = new Date()): string {
  const ec = new Date(date.getTime() - 5 * 3600_000);
  return `${ec.toISOString().slice(0, 19)}-05:00`;
}

/**
 * Firma el XML del comprobante e inserta <ds:Signature> antes del cierre del elemento raíz.
 * @param xml XML completo (con declaración) generado por construirFacturaXml
 */
export function firmarComprobante(xml: string, p12Base64: string, password: string, now = new Date()): string {
  const { cert, key } = loadP12(p12Base64, password);
  const now0 = new Date();
  if (cert.validity.notAfter < now0) throw new Error('La firma electrónica está caducada');

  const comprobante = xml.replace(/^<\?xml[^>]*\?>\s*/, '');
  const certDer = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const certB64 = forge.util.encode64(certDer);
  const certDigest = createHash('sha1').update(Buffer.from(certDer, 'binary')).digest('base64');
  const issuerName = distinguishedName(cert.issuer.attributes);
  const serial = BigInt(`0x${cert.serialNumber}`).toString(10);
  const publicKey = cert.publicKey as forge.pki.rsa.PublicKey;

  const n = () => randomInt(100000, 999999);
  const signatureNumber = n();
  const certificateNumber = n();
  const signedPropertiesNumber = n();
  const signedInfoNumber = n();
  const signedPropertiesIdNumber = n();
  const referenceIdNumber = n();
  const signatureValueNumber = n();
  const objectNumber = n();

  const sha1Comprobante = sha1Base64(comprobante);

  const signedProperties =
    `<etsi:SignedProperties Id="Signature${signatureNumber}-SignedProperties${signedPropertiesNumber}">` +
    '<etsi:SignedSignatureProperties>' +
    `<etsi:SigningTime>${signingTime(now)}</etsi:SigningTime>` +
    '<etsi:SigningCertificate><etsi:Cert><etsi:CertDigest>' +
    `<ds:DigestMethod Algorithm="${NS_DS}sha1"></ds:DigestMethod>` +
    `<ds:DigestValue>${certDigest}</ds:DigestValue>` +
    '</etsi:CertDigest><etsi:IssuerSerial>' +
    `<ds:X509IssuerName>${issuerName}</ds:X509IssuerName>` +
    `<ds:X509SerialNumber>${serial}</ds:X509SerialNumber>` +
    '</etsi:IssuerSerial></etsi:Cert></etsi:SigningCertificate>' +
    '</etsi:SignedSignatureProperties>' +
    '<etsi:SignedDataObjectProperties>' +
    `<etsi:DataObjectFormat ObjectReference="#Reference-ID-${referenceIdNumber}">` +
    '<etsi:Description>contenido comprobante</etsi:Description>' +
    '<etsi:MimeType>text/xml</etsi:MimeType>' +
    '</etsi:DataObjectFormat>' +
    '</etsi:SignedDataObjectProperties>' +
    '</etsi:SignedProperties>';
  const sha1SignedProperties = sha1Base64(signedProperties.replace('<etsi:SignedProperties', `<etsi:SignedProperties ${XMLNS}`));

  const keyInfo =
    `<ds:KeyInfo Id="Certificate${certificateNumber}">\n` +
    `<ds:X509Data>\n<ds:X509Certificate>\n${wrap76(certB64)}\n</ds:X509Certificate>\n</ds:X509Data>\n` +
    '<ds:KeyValue>\n<ds:RSAKeyValue>\n' +
    `<ds:Modulus>\n${wrap76(bigIntegerToBase64(publicKey.n))}\n</ds:Modulus>\n` +
    `<ds:Exponent>${bigIntegerToBase64(publicKey.e)}</ds:Exponent>\n` +
    '</ds:RSAKeyValue>\n</ds:KeyValue>\n</ds:KeyInfo>';
  const sha1KeyInfo = sha1Base64(keyInfo.replace('<ds:KeyInfo', `<ds:KeyInfo ${XMLNS}`));

  const signedInfo =
    `<ds:SignedInfo Id="Signature-SignedInfo${signedInfoNumber}">\n` +
    '<ds:CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></ds:CanonicalizationMethod>\n' +
    `<ds:SignatureMethod Algorithm="${NS_DS}rsa-sha1"></ds:SignatureMethod>\n` +
    `<ds:Reference Id="SignedPropertiesID${signedPropertiesIdNumber}" Type="http://uri.etsi.org/01903#SignedProperties" URI="#Signature${signatureNumber}-SignedProperties${signedPropertiesNumber}">\n` +
    `<ds:DigestMethod Algorithm="${NS_DS}sha1"></ds:DigestMethod>\n` +
    `<ds:DigestValue>${sha1SignedProperties}</ds:DigestValue>\n` +
    '</ds:Reference>\n' +
    `<ds:Reference URI="#Certificate${certificateNumber}">\n` +
    `<ds:DigestMethod Algorithm="${NS_DS}sha1"></ds:DigestMethod>\n` +
    `<ds:DigestValue>${sha1KeyInfo}</ds:DigestValue>\n` +
    '</ds:Reference>\n' +
    `<ds:Reference Id="Reference-ID-${referenceIdNumber}" URI="#comprobante">\n` +
    '<ds:Transforms>\n' +
    `<ds:Transform Algorithm="${NS_DS}enveloped-signature"></ds:Transform>\n` +
    '</ds:Transforms>\n' +
    `<ds:DigestMethod Algorithm="${NS_DS}sha1"></ds:DigestMethod>\n` +
    `<ds:DigestValue>${sha1Comprobante}</ds:DigestValue>\n` +
    '</ds:Reference>\n' +
    '</ds:SignedInfo>';

  const md = forge.md.sha1.create();
  md.update(signedInfo.replace('<ds:SignedInfo', `<ds:SignedInfo ${XMLNS}`), 'utf8');
  const signatureValue = forge.util.encode64(key.sign(md));

  const signature =
    `<ds:Signature ${XMLNS} Id="Signature${signatureNumber}">\n` +
    `${signedInfo}\n` +
    `<ds:SignatureValue Id="SignatureValue${signatureValueNumber}">\n${wrap76(signatureValue)}\n</ds:SignatureValue>\n` +
    `${keyInfo}\n` +
    `<ds:Object Id="Signature${signatureNumber}-Object${objectNumber}">` +
    `<etsi:QualifyingProperties Target="#Signature${signatureNumber}">${signedProperties}</etsi:QualifyingProperties>` +
    '</ds:Object>' +
    '</ds:Signature>';

  const closing = comprobante.lastIndexOf('</');
  return '<?xml version="1.0" encoding="UTF-8"?>' + comprobante.slice(0, closing) + signature + comprobante.slice(closing);
}
