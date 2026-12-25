/**
 * Política de privacidad y términos de uso.
 * Se comparte entre el frontend (LegalPage) y el servidor (SEO).
 * Describe lo que la app hace hoy: si cambia el tratamiento de datos, actualiza este texto y la fecha.
 */
export interface LegalSection {
  title: string;
  paragraphs?: string[];
  items?: string[];
}

export interface LegalDocument {
  path: string;
  title: string;
  description: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
}

const UPDATED = '25 de diciembre de 2026';

export const PRIVACY: LegalDocument = {
  path: '/privacidad',
  title: 'Política de privacidad',
  description: 'Qué datos usa ReservasEC, para qué, con quién se comparten y cómo puedes pedir verlos, corregirlos o eliminarlos.',
  updated: UPDATED,
  intro: 'Aquí explicamos qué datos usa ReservasEC, para qué los usa y qué puedes pedir sobre ellos.',
  sections: [
    {
      title: 'Quién es responsable',
      paragraphs: [
        'ReservasEC (Maqyasoft) administra la plataforma y las cuentas de usuario.',
        'Cada negocio decide qué información pide a sus clientes y es responsable de los datos de sus citas, fichas y facturas. ReservasEC los guarda por encargo de ese negocio.',
      ],
    },
    {
      title: 'Qué datos guardamos',
      items: [
        'Cuenta: nombre, correo, teléfono si lo agregas y tu contraseña, cifrada.',
        'Citas: negocio, servicio, profesional, fecha, hora, notas y estado.',
        'Facturación, solo si la completas: tipo y número de identificación, nombre y dirección.',
        'Pagos: monto, fecha, número de autorización, marca y últimos cuatro dígitos de la tarjeta. No recibimos ni guardamos el número completo.',
        'Fichas de atención: algunos negocios registran motivo de consulta, diagnóstico o tratamiento. Pueden incluir datos de salud.',
        'Ubicación: solo si la permites, para mostrarte la sucursal más cercana. No la guardamos.',
      ],
    },
    {
      title: 'Para qué los usamos',
      items: [
        'Crear y administrar tus citas.',
        'Enviarte confirmaciones, cambios y recordatorios por correo.',
        'Procesar pagos y emitir facturas electrónicas.',
        'Proteger las cuentas y resolver problemas.',
      ],
      paragraphs: ['No vendemos tus datos ni los usamos para publicidad de otras empresas.'],
    },
    {
      title: 'Quién puede verlos',
      items: [
        'El negocio donde reservas ve tus datos de contacto y tus citas en ese negocio.',
        'Las fichas de atención las ven los administradores del negocio y el personal que gestiona tus citas. Puedes pedirle una copia al negocio.',
        'Los demás negocios no ven tus citas ni tus fichas.',
      ],
    },
    {
      title: 'Servicios que intervienen',
      items: [
        'Supabase: base de datos, cuentas y archivos.',
        'Vercel: alojamiento de la página.',
        'PayPhone: cobros en línea, si el negocio los usa.',
        'SRI: facturas electrónicas, si el negocio las emite.',
        'Proveedor de correo: envío de avisos.',
        'OpenStreetMap y Google Fonts: mapas y tipografías.',
      ],
      paragraphs: ['Algunos de estos servicios pueden procesar datos fuera de Ecuador.'],
    },
    {
      title: 'Cuánto tiempo los conservamos',
      paragraphs: [
        'Mientras tengas tu cuenta o el negocio necesite el registro de tus citas. Las facturas y los comprobantes de pago se conservan el tiempo que exige la normativa tributaria.',
      ],
    },
    {
      title: 'Qué puedes pedir',
      paragraphs: [
        'Puedes pedir una copia de tus datos, corregirlos, eliminarlos u oponerte a algún uso. Escríbenos por WhatsApp desde esta página. Si el dato pertenece a tu ficha o a una factura, también puedes pedirlo directamente al negocio.',
      ],
    },
    {
      title: 'Almacenamiento en tu navegador',
      paragraphs: ['Usamos el almacenamiento del navegador para mantener tu sesión abierta. No usamos cookies de publicidad.'],
    },
    {
      title: 'Cambios',
      paragraphs: ['Si cambiamos esta política, publicaremos aquí la nueva versión con su fecha.'],
    },
  ],
};

export const TERMS: LegalDocument = {
  path: '/terminos',
  title: 'Términos de uso',
  description: 'Condiciones para usar ReservasEC como cliente o como negocio: reservas, pagos, cancelaciones, planes y responsabilidades.',
  updated: UPDATED,
  intro: 'Estas son las condiciones para usar ReservasEC, tanto si reservas una cita como si tienes un negocio.',
  sections: [
    {
      title: 'Qué hace ReservasEC',
      paragraphs: [
        'ReservasEC permite reservar citas en línea y ayuda a los negocios a administrar su agenda, cobros y facturas. El servicio que reservas lo presta el negocio, no ReservasEC.',
      ],
    },
    {
      title: 'Tu cuenta',
      items: [
        'Usa datos verdaderos y un correo al que tengas acceso.',
        'Cuida tu contraseña. Avísanos si crees que alguien más entró a tu cuenta.',
        'Podemos suspender cuentas que hagan reservas falsas o intenten dañar el servicio.',
      ],
    },
    {
      title: 'Reservas y cancelaciones',
      items: [
        'Cada negocio define sus horarios, precios y el plazo para cancelar.',
        'Si una cita requiere pago y no lo completas a tiempo, el horario se libera.',
        'Después del plazo de cancelación debes contactar al negocio.',
      ],
    },
    {
      title: 'Pagos y reembolsos',
      items: [
        'Los pagos en línea se hacen con PayPhone y llegan a la cuenta del negocio.',
        'Hay reembolso si cancelas dentro de las 24 horas siguientes a tu pago. Después de ese plazo, el pago o abono no se devuelve.',
        'El negocio realiza el reembolso. El tiempo en que lo ves depende de PayPhone y de tu banco.',
      ],
    },
    {
      title: 'Si tienes un negocio',
      items: [
        'Eres responsable de tus servicios, precios, horarios y de la información que publicas.',
        'Eres responsable de los datos de tus clientes, incluidas las fichas de atención, y de contar con su autorización cuando corresponda.',
        'Eres responsable de tus facturas y declaraciones ante el SRI. Los valores que calcula ReservasEC son una referencia: verifícalos con tu contador.',
        'La prueba gratuita dura 15 días. Al terminar, tu página deja de recibir reservas hasta que elijas un plan.',
        'Los planes se pagan por adelantado, mensual o anualmente, más IVA. Si cambias de plan, el nuevo empieza ese día y los días restantes del anterior no se acreditan.',
      ],
    },
    {
      title: 'Disponibilidad',
      paragraphs: [
        'Trabajamos para que el servicio esté siempre disponible, pero puede haber interrupciones por mantenimiento o por fallas de terceros como PayPhone, el SRI o el proveedor de internet.',
      ],
    },
    {
      title: 'Ley aplicable',
      paragraphs: ['Estos términos se rigen por las leyes de la República del Ecuador.'],
    },
    {
      title: 'Cambios',
      paragraphs: ['Si cambiamos estos términos, publicaremos aquí la nueva versión con su fecha.'],
    },
  ],
};

export const LEGAL_DOCUMENTS: Record<string, LegalDocument> = { privacidad: PRIVACY, terminos: TERMS };
