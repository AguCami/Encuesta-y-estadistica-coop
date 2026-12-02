'use strict';

const crypto = require('node:crypto');
const { all, get, run, cliente } = require('../db');
const { json, error, texto, enteroONull, enRango, hoy, partesFecha, csv } = require('../util');
const { filtroConsultas } = require('../filtros');
const { requiere, esSupervisor } = require('../auth');

const SELECT_BASE = `
  SELECT c.*,
         s.nombre  AS sector,
         m.nombre  AS motivo,
         ca.nombre AS canal,
         l.nombre  AS localidad,
         u.nombre  AS operador
    FROM consultas c
    LEFT JOIN sectores    s  ON s.id  = c.sector_id
    LEFT JOIN motivos     m  ON m.id  = c.motivo_id
    LEFT JOIN canales     ca ON ca.id = c.canal_id
    LEFT JOIN localidades l  ON l.id  = c.localidad_id
    LEFT JOIN usuarios    u  ON u.id  = c.operador_id`;

const ESTADOS = new Set(['resuelta', 'derivada', 'pendiente', 'reclamo']);
const PRIORIDADES = new Set(['baja', 'normal', 'alta']);
const PUESTOS = new Set(['call_center', 'mesa_informes', 'otro']);

const listar = requiere('admin', async ({ res, query }) => {
  const f = filtroConsultas(query);
  const limite = Math.min(Math.max(enteroONull(query.limite) ?? 100, 1), 500);
  const offset = Math.max(enteroONull(query.offset) ?? 0, 0);
  const total = (await get(`SELECT COUNT(*) AS n FROM consultas c WHERE ${f.sql}`, f.params)).n;
  const filas = await all(`${SELECT_BASE} WHERE ${f.sql} ORDER BY c.ts DESC LIMIT ? OFFSET ?`,
    [...f.params, limite, offset]);
  json(res, { total, limite, offset, filas });
});

const ver = requiere('admin', async ({ res, params }) => {
  const id = enteroONull(params.id);
  const fila = await get(`${SELECT_BASE} WHERE c.id = ?`, [id]);
  if (!fila) return error(res, 404, 'Consulta no encontrada');
  fila.seguimientos = await all(
    `SELECT g.*, u.nombre AS usuario FROM seguimientos g
       LEFT JOIN usuarios u ON u.id = g.usuario_id
      WHERE g.consulta_id = ? ORDER BY g.ts`, [id]);
  fila.encuesta = await get('SELECT * FROM encuestas WHERE consulta_id = ?', [id]) || null;
  json(res, fila);
});

const crear = requiere('operador', async ({ res, body, usuario }) => {
  const sectorId = enteroONull(body.sector_id);
  if (!sectorId || !await get('SELECT id FROM sectores WHERE id = ?', [sectorId])) {
    return error(res, 400, 'Elegi un sector');
  }
  const canalId = enteroONull(body.canal_id);
  if (!canalId || !await get('SELECT id FROM canales WHERE id = ?', [canalId])) {
    return error(res, 400, 'Elegi un canal de contacto');
  }
  const motivoId = enteroONull(body.motivo_id);
  // Hay motivos que se resuelven siempre en el momento (pedir una boleta, un
  // estado de cuenta). Se marcan en Administración y el estado lo pone el
  // servidor: así no depende de que el personal se acuerde de tocar nada.
  let siempreResuelta = false;
  if (motivoId) {
    const m = await get('SELECT sector_id, siempre_resuelta FROM motivos WHERE id = ?', [motivoId]);
    if (!m) return error(res, 400, 'Motivo inexistente');
    if (m.sector_id !== sectorId) return error(res, 400, 'El motivo no pertenece al sector elegido');
    siempreResuelta = !!m.siempre_resuelta;
  }

  const p = partesFecha();
  const estado = siempreResuelta ? 'resuelta'
    : (ESTADOS.has(body.estado) ? body.estado : 'resuelta');
  // El puesto no lo elige el navegador: lo manda el del usuario. Solo quien
  // no tiene uno fijo ('otro', como el administrador) puede elegir.
  const puesto = usuario.puesto === 'call_center' || usuario.puesto === 'mesa_informes'
    ? usuario.puesto
    : (PUESTOS.has(body.puesto) ? body.puesto : 'call_center');
  const prioridad = PRIORIDADES.has(body.prioridad) ? body.prioridad : 'normal';
  const duracion = Math.max(0, Math.min(enteroONull(body.duracion_seg) ?? 0, 24 * 3600));

  const r = await run(
    `INSERT INTO consultas
       (ts, fecha, hora, dow, operador_id, puesto, canal_id, sector_id, motivo_id, localidad_id,
        socio_nro, socio_nombre, contacto, estado, prioridad, primer_contacto, duracion_seg,
        reclamo_nro, observaciones, cerrada_ts, cerrada_por)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [p.ts, p.fecha, p.hora, p.dow, usuario.id, puesto, canalId, sectorId, motivoId,
      enteroONull(body.localidad_id), texto(body.socio_nro, 30), texto(body.socio_nombre, 120),
      texto(body.contacto, 120), estado, prioridad,
      siempreResuelta || body.primer_contacto !== false ? 1 : 0, duracion,
      texto(body.reclamo_nro, 40), texto(body.observaciones, 2000),
      estado === 'resuelta' ? p.ts : null, estado === 'resuelta' ? usuario.id : null]);

  const id = Number(r.lastInsertRowid);

  // Encuesta de satisfaccion opcional: se genera el token y se devuelve el link
  // para pasarselo al socio (WhatsApp / email / QR en el mostrador).
  let encuesta = null;
  if (body.generar_encuesta) {
    const token = crypto.randomBytes(9).toString('base64url');
    await run(`INSERT INTO encuestas (token, consulta_id, sector_id, canal_id, operador_id, origen, creada)
         VALUES (?,?,?,?,?,?,?)`, [token, id, sectorId, canalId, usuario.id, 'operador', p.ts]);
    encuesta = { token, url: `/encuesta.html?t=${token}` };
  }

  json(res, { ...await get(`${SELECT_BASE} WHERE c.id = ?`, [id]), encuesta }, 201);
});

const editar = requiere('operador', async ({ res, params, body, usuario }) => {
  const id = enteroONull(params.id);
  const actual = await get('SELECT * FROM consultas WHERE id = ?', [id]);
  if (!actual) return error(res, 404, 'Consulta no encontrada');
  if (actual.operador_id !== usuario.id && !esSupervisor(usuario)) {
    return error(res, 403, 'Solo el operador que la cargo o un supervisor pueden modificarla');
  }

  const d = {};
  const num = (k) => { if (body[k] !== undefined) d[k] = enteroONull(body[k]); };
  num('sector_id'); num('motivo_id'); num('canal_id'); num('localidad_id');
  if (body.socio_nro !== undefined) d.socio_nro = texto(body.socio_nro, 30);
  if (body.socio_nombre !== undefined) d.socio_nombre = texto(body.socio_nombre, 120);
  if (body.contacto !== undefined) d.contacto = texto(body.contacto, 120);
  if (body.reclamo_nro !== undefined) d.reclamo_nro = texto(body.reclamo_nro, 40);
  if (body.observaciones !== undefined) d.observaciones = texto(body.observaciones, 2000);
  if (body.prioridad !== undefined && PRIORIDADES.has(body.prioridad)) d.prioridad = body.prioridad;
  if (body.duracion_seg !== undefined) d.duracion_seg = Math.max(0, Math.min(enteroONull(body.duracion_seg) ?? 0, 24 * 3600));
  if (body.primer_contacto !== undefined) d.primer_contacto = body.primer_contacto ? 1 : 0;
  if (body.estado !== undefined && ESTADOS.has(body.estado)) {
    d.estado = body.estado;
    const p = partesFecha();
    d.cerrada_ts = body.estado === 'resuelta' ? p.ts : null;
    d.cerrada_por = body.estado === 'resuelta' ? usuario.id : null;
  }

  const campos = Object.keys(d);
  if (!campos.length) return error(res, 400, 'Nada para actualizar');
  await run(`UPDATE consultas SET ${campos.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
    [...campos.map((c) => d[c]), id]);

  if (d.estado && d.estado !== actual.estado) {
    await run('INSERT INTO seguimientos (consulta_id, ts, usuario_id, estado, nota) VALUES (?,?,?,?,?)',
      [id, partesFecha().ts, usuario.id, d.estado, `Cambio de estado: ${actual.estado} -> ${d.estado}`]);
  }
  json(res, await get(`${SELECT_BASE} WHERE c.id = ?`, [id]));
});

const agregarSeguimiento = requiere('admin', async ({ res, params, body, usuario }) => {
  const id = enteroONull(params.id);
  if (!await get('SELECT id FROM consultas WHERE id = ?', [id])) return error(res, 404, 'Consulta no encontrada');
  const nota = texto(body.nota, 1000);
  if (!nota) return error(res, 400, 'Escribi la nota del seguimiento');
  const p = partesFecha();
  const estado = ESTADOS.has(body.estado) ? body.estado : '';
  await run('INSERT INTO seguimientos (consulta_id, ts, usuario_id, estado, nota) VALUES (?,?,?,?,?)',
    [id, p.ts, usuario.id, estado, nota]);
  if (estado) {
    await run('UPDATE consultas SET estado = ?, cerrada_ts = ?, cerrada_por = ? WHERE id = ?',
      [estado, estado === 'resuelta' ? p.ts : null, estado === 'resuelta' ? usuario.id : null, id]);
  }
  json(res, await all(`SELECT g.*, u.nombre AS usuario FROM seguimientos g
                   LEFT JOIN usuarios u ON u.id = g.usuario_id
                  WHERE g.consulta_id = ? ORDER BY g.ts`, [id]), 201);
});

/** Ventana para que el operador deshaga un registro recien cargado. */
const MINUTOS_DESHACER = 10;

/**
 * Cambia el estado de varias consultas de una. Es para corregir en tanda lo
 * que no se marco en el momento: elegir una por una y abrir el detalle de
 * cada una no es viable con doscientas.
 *
 * `primer_contacto` va aparte a proposito. "Resuelta" y "resuelta en el
 * momento" no son lo mismo: una consulta que se cerro tres dias despues es
 * resuelta pero no de primer contacto, y el KPI "Solucionadas" mira ese
 * campo. Quien corrige dice cual de las dos cosas pasó.
 */
const TOPE_TANDA = 500;

const editarVarias = requiere('supervisor', async ({ res, body, usuario }) => {
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : [])
    .map(enteroONull).filter((n) => n))];
  if (!ids.length) return error(res, 400, 'No elegiste ninguna consulta');
  if (ids.length > TOPE_TANDA) {
    return error(res, 400, `Son demasiadas de una vez: el maximo es ${TOPE_TANDA}`);
  }
  if (!ESTADOS.has(body.estado)) return error(res, 400, 'Elegi un estado valido');

  const estado = body.estado;
  const p = partesFecha();
  const marcas = ids.map(() => '?').join(',');

  // Las que ya estaban en ese estado no se tocan ni generan seguimiento.
  const previas = await all(
    `SELECT id, estado FROM consultas WHERE id IN (${marcas}) AND estado <> ?`, [...ids, estado]);
  if (!previas.length) return json(res, { ok: true, cambiadas: 0, sin_cambios: ids.length });

  const cambiar = previas.map((c) => c.id);
  const m2 = cambiar.map(() => '?').join(',');
  const campos = ['estado = ?', 'cerrada_ts = ?', 'cerrada_por = ?'];
  const args = [estado, estado === 'resuelta' ? p.ts : null, estado === 'resuelta' ? usuario.id : null];
  if (body.primer_contacto !== undefined) {
    campos.push('primer_contacto = ?');
    args.push(body.primer_contacto ? 1 : 0);
  }
  await run(`UPDATE consultas SET ${campos.join(', ')} WHERE id IN (${m2})`, [...args, ...cambiar]);

  // Queda asentado de donde vino cada una, en un solo viaje y no en N.
  const filas = previas.map(() => '(?,?,?,?,?)').join(',');
  const datos = previas.flatMap((c) => [c.id, p.ts, usuario.id, estado,
    `Cambio de estado en tanda: ${c.estado} -> ${estado}`]);
  await run(`INSERT INTO seguimientos (consulta_id, ts, usuario_id, estado, nota) VALUES ${filas}`, datos);

  json(res, { ok: true, cambiadas: cambiar.length, sin_cambios: ids.length - cambiar.length });
});

/**
 * Carga de una vez un día en que no se usó la aplicación y quedó anotado en
 * papel.
 *
 * Atención rápida no sirve para esto a propósito: ahí la fecha y la hora las
 * pone el servidor, así que no se puede registrar nada con fecha de ayer (si
 * se pudiera, se podría falsear cuándo se atendió). Acá la fecha la elige un
 * administrador y cada consulta queda marcada con `manual = 1`, de manera que
 * lo cargado así se puede borrar entero sin tocar una sola de las que se
 * registraron en el momento.
 *
 * Las consultas se reparten parejo entre la hora de apertura y la de cierre.
 * De una planilla de papel se sabe cuántas hubo de cada motivo, no a qué hora
 * fue cada una: dejar ese día plano en el mapa de día y hora es más honesto
 * que amontonarlas todas en una hora inventada.
 */
const TOPE_MANUAL = 1000;

const COLUMNAS_MANUAL = ['ts', 'fecha', 'hora', 'dow', 'puesto', 'canal_id', 'sector_id',
  'motivo_id', 'operador_id', 'estado', 'prioridad', 'primer_contacto', 'cerrada_ts',
  'cerrada_por', 'manual'];

// SQLite no acepta más de 999 valores atados por sentencia, así que las filas
// van de a tandas; todas en un solo viaje, porque contra la base en la nube
// mil idas y vueltas no entrarían en el tiempo que hay.
const POR_TANDA = Math.floor(900 / COLUMNAS_MANUAL.length);

const cargarDia = requiere('admin', async ({ res, body, usuario }) => {
  const fecha = String(body.fecha || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return error(res, 400, 'Elegí la fecha del día que falta');
  if (fecha > hoy()) return error(res, 400, 'Ese día todavía no pasó');
  if (fecha < '2015-01-01') return error(res, 400, 'Esa fecha es demasiado vieja');

  if (body.puesto !== 'call_center' && body.puesto !== 'mesa_informes') {
    return error(res, 400, 'Elegí si ese día atendió el call center o la mesa de informes');
  }
  const puesto = body.puesto;

  const canalId = enteroONull(body.canal_id);
  if (!canalId || !await get('SELECT id FROM canales WHERE id = ?', [canalId])) {
    return error(res, 400, 'Elegí el canal de contacto');
  }

  // A quién se le imputa el día. Es opcional: si no se sabe quién atendió, es
  // preferible dejarlo sin operador a inventar un nombre. Cuando sí se sabe, se
  // elige, y esas consultas entran en la actividad por operador como las demás.
  //
  // No se exige que el puesto del operador coincida con el del día: en una
  // cooperativa de cinco personas, el del call center cubre el mostrador cuando
  // hace falta, y el día que eso pasó hay que poder cargarlo como fue.
  let operadorId = enteroONull(body.operador_id);
  if (operadorId) {
    const u = await get('SELECT id FROM usuarios WHERE id = ? AND activo = 1', [operadorId]);
    if (!u) return error(res, 400, 'Ese operador no existe o está dado de baja');
  } else {
    operadorId = null;
  }

  const estadoPedido = ESTADOS.has(body.estado) ? body.estado : 'resuelta';
  const abre = enRango(body.hora_desde, 0, 23) ?? 8;
  const cierra = enRango(body.hora_hasta, 0, 23) ?? 16;
  if (cierra < abre) return error(res, 400, 'La hora de cierre no puede ser anterior a la de apertura');

  // Cuántas de cada motivo. El sector se saca del motivo acá y no se le cree
  // al navegador, igual que al registrar una consulta de a una.
  const pedidas = (Array.isArray(body.filas) ? body.filas : [])
    .map((f) => ({ motivo_id: enteroONull(f.motivo_id), cantidad: enRango(f.cantidad, 1, 999) }))
    .filter((f) => f.motivo_id && f.cantidad);
  if (!pedidas.length) return error(res, 400, 'Poné cuántas consultas hubo en al menos un motivo');

  const total = pedidas.reduce((a, f) => a + f.cantidad, 0);
  if (total > TOPE_MANUAL) {
    return error(res, 400, `Son ${total} consultas de una vez y el máximo es ${TOPE_MANUAL}`);
  }

  const motivos = new Map((await all(
    `SELECT id, sector_id, siempre_resuelta FROM motivos WHERE id IN (${pedidas.map(() => '?').join(',')})`,
    pedidas.map((f) => f.motivo_id))).map((m) => [m.id, m]));
  if (pedidas.some((f) => !motivos.get(f.motivo_id))) {
    return error(res, 400, 'Hay motivos que ya no existen: recargá la pantalla y volvé a intentar');
  }

  const dow = new Date(`${fecha}T12:00:00Z`).getUTCDay();
  const franjas = cierra - abre + 1;
  const valores = [];
  for (const f of pedidas) {
    const m = motivos.get(f.motivo_id);
    // Los motivos que se resuelven siempre en el momento (una boleta, un
    // estado de cuenta) no admiten otro estado, igual que en el registro normal.
    const estado = m.siempre_resuelta ? 'resuelta' : estadoPedido;
    for (let i = 0; i < f.cantidad; i++) {
      // Repartidas entre apertura y cierre, con los minutos desparramados para
      // que dos consultas de la misma hora no queden con el mismo instante.
      const hora = abre + (valores.length % franjas);
      const minuto = (valores.length * 17) % 60;
      const ts = `${fecha}T${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}:00`;
      valores.push([ts, fecha, hora, dow, puesto, canalId, m.sector_id, f.motivo_id,
        operadorId, estado, 'normal', estado === 'resuelta' ? 1 : 0,
        estado === 'resuelta' ? ts : null,
        // La cerró quien la atendió; si no se sabe quién fue, queda a nombre de
        // quien cargó el día, que es el que afirma que paso.
        estado === 'resuelta' ? (operadorId ?? usuario.id) : null, 1]);
    }
  }

  const encabezado = `INSERT INTO consultas (${COLUMNAS_MANUAL.join(', ')}) VALUES `;
  const hueco = `(${COLUMNAS_MANUAL.map(() => '?').join(',')})`;
  const tandas = [];
  for (let i = 0; i < valores.length; i += POR_TANDA) {
    const t = valores.slice(i, i + POR_TANDA);
    tandas.push({ sql: encabezado + t.map(() => hueco).join(','), args: t.flat() });
  }
  await cliente.batch(tandas, 'write');

  json(res, { ok: true, cargadas: valores.length, fecha, puesto, operador_id: operadorId }, 201);
});

/**
 * Deshace una carga a mano: borra de ese día solo lo que entró por `cargarDia`
 * y deja intacto todo lo que se registró en el momento. Es lo que permite
 * cargar un día sin miedo, porque si quedó mal se borra y se hace de nuevo.
 */
const borrarDiaManual = requiere('admin', async ({ res, query }) => {
  const fecha = String(query.fecha || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return error(res, 400, 'Falta la fecha');
  const where = ['fecha = ?', 'manual = 1'];
  const args = [fecha];
  if (query.puesto === 'call_center' || query.puesto === 'mesa_informes') {
    where.push('puesto = ?');
    args.push(query.puesto);
  }
  const n = (await get(`SELECT COUNT(*) AS n FROM consultas WHERE ${where.join(' AND ')}`, args)).n;
  if (!n) return error(res, 404, 'En ese día no hay nada cargado a mano');
  await run(`DELETE FROM consultas WHERE ${where.join(' AND ')}`, args);
  json(res, { ok: true, borradas: n });
});

const borrar = requiere('operador', async ({ res, params, usuario }) => {
  const id = enteroONull(params.id);
  const c = await get('SELECT id, ts, operador_id FROM consultas WHERE id = ?', [id]);
  if (!c) return error(res, 404, 'Consulta no encontrada');

  if (!esSupervisor(usuario)) {
    // El que la cargo puede deshacerla, pero solo si fue recien: sirve para
    // corregir un clic equivocado, no para borrar historia.
    const minutos = (Date.parse(partesFecha().ts) - Date.parse(c.ts)) / 60000;
    if (c.operador_id !== usuario.id) return error(res, 403, 'Solo un supervisor puede eliminar consultas de otro operador');
    if (minutos > MINUTOS_DESHACER) {
      return error(res, 403, `Pasaron más de ${MINUTOS_DESHACER} minutos: pedile a un supervisor que la elimine`);
    }
  }
  await run('DELETE FROM consultas WHERE id = ?', [id]);
  json(res, { ok: true });
});

const exportar = requiere('admin', async ({ res, query }) => {
  const f = filtroConsultas(query);
  const filas = await all(`${SELECT_BASE} WHERE ${f.sql} ORDER BY c.ts`, f.params);
  // "Cargada a mano" va en el CSV a proposito: una consulta de un dia que se
  // cargo despues desde la planilla de papel cuenta igual que las demas, pero
  // no se registro en el momento y quien lea el detalle tiene que poder verlo.
  const cabecera = ['ID', 'Fecha', 'Hora', 'Puesto', 'Operador', 'Canal', 'Sector', 'Motivo',
    'Localidad', 'Socio N', 'Socio', 'Contacto', 'Estado', 'Prioridad', 'Primer contacto',
    'Duracion (min)', 'Reclamo N', 'Cargada a mano', 'Observaciones'];
  const datos = filas.map((c) => [
    c.id, c.fecha, c.ts.slice(11, 16), c.puesto, c.operador || '', c.canal || '', c.sector || '',
    c.motivo || '', c.localidad || '', c.socio_nro, c.socio_nombre, c.contacto, c.estado, c.prioridad,
    c.primer_contacto ? 'Si' : 'No', (c.duracion_seg / 60).toFixed(1).replace('.', ','),
    c.reclamo_nro, c.manual ? 'Si' : 'No', c.observaciones.replace(/\r?\n/g, ' '),
  ]);
  csv(res, `consultas_${f.desde}_a_${f.hasta}.csv`, [cabecera, ...datos]);
});

module.exports = {
  editarVarias, listar, ver, crear, editar, agregarSeguimiento, borrar, exportar,
  cargarDia, borrarDiaManual };
