// Datos del titular para las páginas legales. Se leen de variables de entorno
// para no dejar datos personales en el código: LEGAL_NAME, LEGAL_TAX_ID,
// LEGAL_ADDRESS, LEGAL_EMAIL. Lo que falte simplemente no se muestra.
export function legalOwner() {
  return {
    name: process.env.LEGAL_NAME || 'Marginbite',
    taxId: process.env.LEGAL_TAX_ID || '',
    address: process.env.LEGAL_ADDRESS || '',
    email: process.env.LEGAL_EMAIL || '',
  }
}

export type LegalDoc = { title: string; updated: string; sections: { h: string; p: string[] }[] }

export function legalDoc(slug: string): LegalDoc | null {
  const o = legalOwner()
  const who = [o.name, o.taxId && `NIF ${o.taxId}`, o.address].filter(Boolean).join(', ')
  const contact = o.email ? `escribiendo a ${o.email}` : 'desde la propia aplicación (Perfil)'
  const updated = '14 de diciembre de 2026'

  if (slug === 'privacidad') return {
    title: 'Política de privacidad', updated, sections: [
      { h: 'Quién trata los datos', p: [`El responsable del servicio Marginbite es ${who}. Puedes contactar ${contact}.`] },
      { h: 'Qué datos tratamos', p: [
        'Datos de cuenta: nombre, correo, contraseña cifrada y rol en la organización.',
        'Datos que sube cada cocina: proveedores, albaranes y facturas, recetas, inventario, ventas, mermas y, si se usa el módulo de personal, nombres y horarios del equipo.',
        'Datos técnicos: registros de acceso y de errores necesarios para la seguridad del servicio.',
      ] },
      { h: 'Para qué', p: ['Prestar el servicio contratado: calcular costes y márgenes, generar pedidos e informes, enviar avisos y mantener la seguridad de la cuenta. No vendemos datos ni los usamos para publicidad.'] },
      { h: 'Base legal', p: ['La ejecución del contrato con el cliente. Para los datos del equipo de la cocina, Marginbite actúa como encargado del tratamiento por cuenta del restaurante, que es el responsable.'] },
      { h: 'Con quién se comparten', p: [
        'Solo con los proveedores técnicos necesarios: alojamiento del servidor, envío de correo (Resend), lectura de documentos con IA (OpenAI) y, si el cliente los conecta, su propia cuenta de Gmail y de WhatsApp.',
        'Algunos de estos proveedores están fuera del Espacio Económico Europeo y se acogen a las cláusulas contractuales tipo de la Comisión Europea.',
      ] },
      { h: 'Cuánto tiempo', p: ['Mientras la cuenta esté activa. Si el dueño da de baja la cuenta, los datos se borran del todo a los 7 días. Las copias de seguridad se renuevan en un máximo de 8 semanas.'] },
      { h: 'Tus derechos', p: [
        `Puedes acceder, rectificar, borrar, limitar, oponerte y llevarte tus datos ${contact}. Desde Perfil el dueño puede descargar todos los datos de su cuenta y darla de baja.`,
        'Si no estás conforme, puedes reclamar ante la Agencia Española de Protección de Datos (aepd.es).',
      ] },
    ],
  }

  if (slug === 'terminos') return {
    title: 'Términos de uso', updated, sections: [
      { h: 'El servicio', p: [`Marginbite es una aplicación web de gestión de cocina ofrecida por ${who}. Ayuda a controlar compras, escandallos, inventario, mermas y márgenes.`] },
      { h: 'La cuenta', p: ['El dueño de la cuenta es responsable de quién entra en ella y con qué rol. Las contraseñas son personales. Si sospechas un acceso indebido, cambia la contraseña y cierra las sesiones desde Perfil.'] },
      { h: 'Tus datos son tuyos', p: ['Todo lo que subes sigue siendo tuyo. Puedes exportarlo cuando quieras y llevártelo al darte de baja.'] },
      { h: 'Precio y pago', p: ['Las condiciones económicas son las acordadas en el presupuesto o factura de cada cliente. Si un pago queda pendiente, la cuenta puede pasar a solo lectura hasta regularizarlo, sin perder datos.'] },
      { h: 'Uso correcto', p: ['No se permite usar el servicio para fines ilegales, intentar acceder a cuentas ajenas ni sobrecargarlo de forma deliberada.'] },
      { h: 'Disponibilidad y responsabilidad', p: [
        'Hacemos copias de seguridad diarias y trabajamos para que el servicio esté siempre disponible, pero puede haber paradas por mantenimiento o causas ajenas.',
        'Los cálculos de costes y las lecturas automáticas de documentos son una ayuda: revisa los datos importantes antes de tomar decisiones o enviar pedidos.',
      ] },
      { h: 'Cambios y baja', p: ['Avisaremos de los cambios relevantes en estos términos. Puedes darte de baja en cualquier momento desde Perfil.'] },
      { h: 'Ley aplicable', p: ['Se rige por la ley española.'] },
    ],
  }

  if (slug === 'cookies') return {
    title: 'Política de cookies', updated, sections: [
      { h: 'Qué cookies usamos', p: [
        'Solo una cookie técnica, mb_session, que mantiene tu sesión abierta de forma segura. Sin ella no se puede entrar en la aplicación.',
        'Si activas los avisos, el navegador guarda además una suscripción a notificaciones, que puedes retirar en cualquier momento.',
      ] },
      { h: 'Qué no usamos', p: ['No usamos cookies de análisis, de publicidad ni de terceros. Por eso no te pedimos consentimiento: las cookies técnicas imprescindibles están exentas.'] },
      { h: 'Cómo borrarlas', p: ['Puedes borrarlas desde la configuración de tu navegador. Si lo haces, tendrás que volver a entrar.'] },
    ],
  }
  return null
}
