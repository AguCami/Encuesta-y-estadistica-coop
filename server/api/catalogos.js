'use strict';

const { all, get, run } = require('../db');
const { json, error, texto, enteroONull } = require('../util');
const { requiere } = require('../auth');
const HISTORICO = require('../datos/historico');

/** Todo lo que la interfaz necesita para dibujar los selectores. */
async function catalogos({ res }) {
  const primera = await get('SELECT MIN(fecha) AS f FROM consultas');
  const cargado = await get("SELECT valor FROM meta WHERE clave = 'historico'");
  json(res, {
    primera_consulta: (primera && primera.f) || null,
    // Para la tarjeta de Administración: qué trae el histórico y si ya entró.
    historico: {
      total: HISTORICO.TOTAL,
      desde: HISTORICO.DESDE,
      hasta: HISTORICO.HASTA,
      por_puesto: HISTORICO.POR_PUESTO,
      cargado: !!cargado,
    },
    sectores: await all('SELECT id, nombre, detalle, orden, puesto, activo FROM sectores ORDER BY orden, nombre'),
    motivos: await all('SELECT id, sector_id, nombre, siempre_resuelta, orden, activo FROM motivos ORDER BY orden, nombre'),
    canales: await all('SELECT id, nombre, orden, activo FROM canales ORDER BY orden, nombre'),
    localidades: await all('SELECT id, nombre, activo FROM localidades ORDER BY nombre'),
    operadores: await all("SELECT id, usuario, nombre, rol, puesto, activo FROM usuarios ORDER BY nombre"),
    estados: [
      { id: 'resuelta', nombre: 'Solucionada' },
      { id: 'pendiente', nombre: 'No solucionada' },
      { id: 'derivada', nombre: 'Derivada' },
      { id: 'reclamo', nombre: 'Reclamo generado' },
    ],
    puestos: [
      { id: 'call_center', nombre: 'Call center' },
      { id: 'mesa_informes', nombre: 'Mesa de informes' },
      { id: 'otro', nombre: 'Otro' },
    ],
    prioridades: [
      { id: 'baja', nombre: 'Baja' },
      { id: 'normal', nombre: 'Normal' },
      { id: 'alta', nombre: 'Alta' },
    ],
  });
}

const TABLAS = {
  sectores: { campos: ['nombre', 'detalle', 'orden', 'puesto', 'activo'] },
  motivos: { campos: ['sector_id', 'nombre', 'siempre_resuelta', 'orden', 'activo'] },
  canales: { campos: ['nombre', 'orden', 'activo'] },
  localidades: { campos: ['nombre', 'activo'] },
};

function normalizar(tabla, body) {
  const d = {};
  if (body.nombre !== undefined) d.nombre = texto(body.nombre, 120);
  if (body.detalle !== undefined) d.detalle = texto(body.detalle, 300);
  if (body.orden !== undefined) d.orden = enteroONull(body.orden) ?? 100;
  if (body.activo !== undefined) d.activo = body.activo ? 1 : 0;
  if (tabla === 'motivos' && body.sector_id !== undefined) d.sector_id = enteroONull(body.sector_id);
  // Los motivos que se resuelven siempre en el momento: el servidor les pone
  // el estado al registrarlos, sin preguntar.
  if (tabla === 'motivos' && body.siempre_resuelta !== undefined) {
    d.siempre_resuelta = body.siempre_resuelta ? 1 : 0;
  }
  // El puesto decide en qué tablero de atención rápida aparece el grupo.
  if (tabla === 'sectores' && body.puesto !== undefined) {
    d.puesto = ['call_center', 'mesa_informes', 'ambos'].includes(body.puesto) ? body.puesto : 'ambos';
  }
  return d;
}

const crear = requiere('admin', async ({ res, params, body }) => {
  const tabla = params.tabla;
  if (!TABLAS[tabla]) return error(res, 404, 'Catalogo inexistente');
  const d = normalizar(tabla, body);
  if (!d.nombre) return error(res, 400, 'El nombre es obligatorio');
  if (tabla === 'motivos' && !d.sector_id) return error(res, 400, 'El motivo necesita un sector');
  // Un motivo nuevo va al final de su sector, no mezclado por orden alfabetico.
  if (tabla === 'motivos' && d.orden === undefined) {
    const ultimo = await get('SELECT MAX(orden) AS o FROM motivos WHERE sector_id = ?', [d.sector_id]);
    d.orden = ((ultimo && ultimo.o) || 0) + 10;
  }
  const campos = Object.keys(d);
  try {
    const r = await run(`INSERT INTO ${tabla} (${campos.join(', ')}) VALUES (${campos.map(() => '?').join(', ')})`,
      campos.map((c) => d[c]));
    json(res, await get(`SELECT * FROM ${tabla} WHERE id = ?`, [Number(r.lastInsertRowid)]), 201);
  } catch (e) {
    error(res, 409, /UNIQUE/i.test(e.message) ? 'Ya existe un registro con ese nombre' : e.message);
  }
});

const editar = requiere('admin', async ({ res, params, body }) => {
  const tabla = params.tabla;
  if (!TABLAS[tabla]) return error(res, 404, 'Catalogo inexistente');
  const id = enteroONull(params.id);
  if (!await get(`SELECT id FROM ${tabla} WHERE id = ?`, [id])) return error(res, 404, 'No encontrado');
  const d = normalizar(tabla, body);
  const campos = Object.keys(d);
  if (!campos.length) return error(res, 400, 'Nada para actualizar');
  try {
    await run(`UPDATE ${tabla} SET ${campos.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
      [...campos.map((c) => d[c]), id]);
    json(res, await get(`SELECT * FROM ${tabla} WHERE id = ?`, [id]));
  } catch (e) {
    error(res, 409, /UNIQUE/i.test(e.message) ? 'Ya existe un registro con ese nombre' : e.message);
  }
});

/**
 * No se borra: se desactiva. Las consultas historicas siguen apuntando al
 * registro, asi las estadisticas viejas no pierden el nombre del sector.
 */
/**
 * Reordena los motivos de un sector: recibe los ids en el orden nuevo y los
 * numera de 10 en 10. Va todo junto para que mover un boton sea un solo viaje.
 */
const ordenarMotivos = requiere('admin', async ({ res, body }) => {
  const ids = Array.isArray(body.ids) ? body.ids.map(enteroONull).filter(Boolean) : [];
  if (!ids.length) return error(res, 400, 'Faltan los motivos a ordenar');
  const filas = await all(`SELECT id, sector_id FROM motivos WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  if (filas.length !== ids.length || new Set(filas.map((f) => f.sector_id)).size !== 1) {
    return error(res, 400, 'Los motivos tienen que ser de un mismo sector');
  }
  for (const [i, id] of ids.entries()) {
    await run('UPDATE motivos SET orden = ? WHERE id = ?', [(i + 1) * 10, id]);
  }
  json(res, { ok: true });
});

const desactivar = requiere('admin', async ({ res, params }) => {
  const tabla = params.tabla;
  if (!TABLAS[tabla]) return error(res, 404, 'Catalogo inexistente');
  const id = enteroONull(params.id);
  await run(`UPDATE ${tabla} SET activo = 0 WHERE id = ?`, [id]);
  json(res, { ok: true });
});

module.exports = { catalogos, crear, editar, desactivar, ordenarMotivos };
