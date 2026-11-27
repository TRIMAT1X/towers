/* =====================================================================
   TOWERS · SERVIDOR (Firebase Cloud Functions)
   1) Cuando el staff manda un AVISO: notificación al celu (aunque la app esté
      cerrada), mail y WhatsApp a cada destinatario.
   2) RECORDATORIOS de clase: a las 8:00 del día de la clase y 1 h 30 antes.
   Canales:
   - Notificación del celu: Firebase Cloud Messaging (gratis).
   - Mail: Brevo. Se activa con BREVO_API_KEY y MAIL_REMITENTE.
   - WhatsApp: API de WhatsApp Business (Meta). ESQUELETO: se activa solo cuando
     estén WA_TOKEN y WA_PHONE_ID (y las plantillas aprobadas por Meta).
   Las claves se cargan como "secrets" del repo de GitHub; el deploy las pasa acá.
   ===================================================================== */
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { setGlobalOptions } = require('firebase-functions/v2');
const admin = require('firebase-admin');
admin.initializeApp();
const db = admin.firestore();
const ZONA = 'America/Argentina/Buenos_Aires';
setGlobalOptions({ region: process.env.DB_REGION || 'us-central1', maxInstances: 3 });
const URL_APP = 'https://trimat1x.github.io/towers/app.html';
const NOMBRE = 'Towers';

/* ---------- Utilidades ---------- */
/** Fecha y hora de Argentina (el servidor corre en UTC). */
function ahoraAR() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}
const aMin = hhmm => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
const diaSemana = iso => { const [a, m, d] = iso.split('-').map(Number); return (new Date(Date.UTC(a, m - 1, d)).getUTCDay() + 6) % 7; }; // 0 = lunes
/** Celular en formato internacional para WhatsApp (549 + área + número), o null. Igual que en la app. */
function normalizarTel(t) {
  let n = String(t || '').replace(/\D/g, '');
  if (n.startsWith('00')) n = n.slice(2);
  if (n.startsWith('54') && n.length >= 12) { n = n.slice(2); if (n.startsWith('9')) n = n.slice(1); }
  if (n.startsWith('0')) n = n.slice(1);
  if (n.length === 12) for (const L of (n.startsWith('11') ? [2] : [3, 4, 2])) if (n.substr(L, 2) === '15') { n = n.slice(0, L) + n.slice(L + 2); break; }
  if (n.length === 10 && n.startsWith('15')) n = '11' + n.slice(2);
  if (n.length === 8) n = '11' + n;
  return n.length === 10 && /^[1-3]/.test(n) ? '549' + n : null;
}
/** Usuarios (perfiles de la app) por DNI, con sus tokens de notificación. */
async function usuariosPorDni(dnis) {
  const out = [], lista = [...new Set(dnis.filter(Boolean))];
  for (let i = 0; i < lista.length; i += 30) {
    const snap = await db.collection('usuarios').where('dni', 'in', lista.slice(i, i + 30)).get();
    snap.forEach(d => out.push({ id: d.id, ...d.data() }));
  }
  return out;
}

/* ---------- Canales ---------- */
async function mandarPush(usuarios, { titulo, texto, tag }) {
  const tokens = usuarios.flatMap(u => (u.tokens || []).map(t => ({ t, uid: u.id })));
  if (!tokens.length) return 0;
  let ok = 0;
  for (let i = 0; i < tokens.length; i += 500) {
    const parte = tokens.slice(i, i + 500);
    const r = await admin.messaging().sendEachForMulticast({
      tokens: parte.map(x => x.t),
      data: { title: titulo, body: texto, tag: tag || '', url: URL_APP },
      webpush: { headers: { Urgency: 'high', TTL: '86400' } }
    });
    ok += r.successCount;
    // los celus que ya no existen se borran
    const malos = r.responses.map((x, k) => !x.success && /registration-token-not-registered|invalid-argument/.test(x.error?.code || '') ? parte[k] : null).filter(Boolean);
    for (const m of malos) await db.doc(`usuarios/${m.uid}`).update({ tokens: admin.firestore.FieldValue.arrayRemove(m.t) }).catch(() => {});
  }
  return ok;
}
async function mandarMail(destinos, { asunto, texto }) {
  const key = process.env.BREVO_API_KEY, de = process.env.MAIL_REMITENTE;
  const mails = [...new Set(destinos.filter(Boolean))];
  if (!key || !de || !mails.length) return 0;
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5"><h2 style="margin:0 0 8px">${esc(asunto)}</h2><p>${esc(texto).replace(/\n/g, '<br>')}</p><p style="color:#888;font-size:12px">${NOMBRE} · <a href="${URL_APP}">Abrir la app</a></p></div>`;
  let ok = 0;
  for (let i = 0; i < mails.length; i += 90) { // en copia oculta, de a tandas
    const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: NOMBRE, email: de }, to: [{ email: de }], bcc: mails.slice(i, i + 90).map(email => ({ email })), subject: `${NOMBRE}: ${asunto}`, htmlContent: html }) });
    if (r.ok) ok += mails.slice(i, i + 90).length; else console.error('Brevo', r.status, await r.text());
  }
  return ok;
}
/** WhatsApp (ESQUELETO). Meta solo deja mandar mensajes iniciados por el negocio con PLANTILLAS aprobadas.
 *  Plantillas a crear en WhatsApp Manager (idioma Español - es_AR o es):
 *   - aviso_box:          "*{{1}}*\n{{2}}"                                              (categoría: Utilidad)
 *   - recordatorio_clase: "Hola {{1}}, hoy a las {{2}} tenés {{3}} con {{4}}. ¡Te esperamos!" (categoría: Utilidad)
 *  Costo: Meta cobra por mensaje (aprox. US$ 0,03 los de utilidad en Argentina). */
async function mandarWhatsApp(tels, plantilla, parametros) {
  const token = process.env.WA_TOKEN, phoneId = process.env.WA_PHONE_ID, idioma = process.env.WA_IDIOMA || 'es_AR';
  if (!token || !phoneId) return 0; // todavía no conectado
  let ok = 0;
  for (const t of [...new Set(tels.map(normalizarTel).filter(Boolean))]) {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: t, type: 'template', template: { name: plantilla, language: { code: idioma },
        components: [{ type: 'body', parameters: parametros.map(text => ({ type: 'text', text: String(text).slice(0, 1000) })) }] } }) });
    if (r.ok) ok++; else console.error('WhatsApp', t, r.status, await r.text());
  }
  return ok;
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- 1) Avisos del staff ---------- */
exports.alMandarAviso = onDocumentCreated('sedes/{sede}/avisos/{id}', async ev => {
  const a = ev.data?.data(); if (!a) return;
  let dnis = a.dnis || [], socios = [];
  if (a.para === 'todos') {
    const s = await db.collection(`sedes/${ev.params.sede}/socios`).get();
    socios = s.docs.map(d => d.data()).filter(x => x.situacion !== 'baja'); dnis = socios.map(x => x.dni);
  } else if (dnis.length) {
    const s = await db.collection(`sedes/${ev.params.sede}/socios`).get();
    socios = s.docs.map(d => d.data()).filter(x => dnis.includes(x.dni));
  }
  const us = await usuariosPorDni(dnis);
  const push = await mandarPush(us, { titulo: a.titulo, texto: a.texto, tag: 'av' + ev.params.id });
  // mail y WhatsApp: el del perfil de la app y, si no, el de la ficha de socio
  const porDni = new Map(us.map(u => [u.dni, u]));
  const datos = [...new Set(dnis)].map(dni => { const u = porDni.get(dni), s = socios.find(x => x.dni === dni) || {}; return { email: u?.email || s.email, tel: u?.tel || s.tel }; });
  const mail = await mandarMail(datos.map(x => x.email), { asunto: a.titulo, texto: a.texto });
  const wa = await mandarWhatsApp(datos.map(x => x.tel), 'aviso_box', [a.titulo, a.texto]);
  await ev.data.ref.update({ enviado: { push, mail, whatsapp: wa, destinatarios: dnis.length, hora: Date.now() } });
});

/* ---------- 2) Recordatorios de clase (cada 5 minutos) ---------- */
exports.recordatorios = onSchedule({ schedule: 'every 5 minutes', timeZone: ZONA }, async () => {
  const { fecha, min } = ahoraAR(); if (min < 8 * 60) return;
  for (const sede of ['moron', 'haedo']) {
    const reservas = (await db.collection(`sedes/${sede}/reservas`).where('fecha', '==', fecha).get()).docs.map(d => d.data()).filter(r => r.estado === 'reservada');
    if (!reservas.length) continue;
    const col = async c => (await db.collection(`sedes/${sede}/${c}`).get()).docs.map(d => ({ id: d.id, ...d.data() }));
    const [clases, excepciones, profes, socios] = await Promise.all(['clases', 'excepciones', 'profes', 'socios'].map(col));
    for (const r of reservas) {
      const c = clases.find(x => x.id === r.claseId); if (!c || c.dia !== diaSemana(fecha)) continue;
      const ex = excepciones.find(e => e.claseId === c.id && e.fecha === fecha) || {}; if (ex.cancelada) continue;
      const inicio = aMin(c.hora); if (min >= inicio) continue; // ya empezó
      const tipo = min >= inicio - 90 ? '90' : '8', clave = `${sede}|${c.id}|${fecha}`;
      const so = socios.find(x => x.id === r.socioId); if (!so) continue;
      const marca = db.doc(`recordatorios/${`${tipo}|${clave}|${so.dni}`.replace(/\//g, '-')}`);
      try { await marca.create({ creado: Date.now() }); } catch (e) { continue; } // ya se mandó
      if (tipo === '90') await db.doc(`recordatorios/${`8|${clave}|${so.dni}`.replace(/\//g, '-')}`).set({ creado: Date.now(), salteado: true });
      const [u] = await usuariosPorDni([so.dni]);
      if (u?.notif?.antesClase === false) continue;
      const profe = profes.find(p => p.id === (ex.profeId || c.profeId))?.nombre || 'el profe', sedeNom = sede === 'moron' ? 'Morón' : 'Haedo';
      const titulo = tipo === '90' ? `Tu clase es a las ${c.hora}` : 'Hoy tenés clase';
      const texto = tipo === '90' ? `${c.tipo} con ${profe} en ${sedeNom}. ¡Te esperamos!` : `Hoy a las ${c.hora} tenés ${c.tipo} con ${profe} en ${sedeNom}. ¡Te esperamos!`;
      if (u) await mandarPush([u], { titulo, texto, tag: `${tipo}|${clave}` });
      await mandarWhatsApp([u?.tel || so.tel], 'recordatorio_clase', [so.nombre, c.hora, c.tipo, profe]);
    }
  }
});
