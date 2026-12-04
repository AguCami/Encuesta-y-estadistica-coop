'use strict';

const { all, get } = require('../db');
const { json, hoy, sumarDias } = require('../util');
const { requiere } = require('../auth');
const { desahogoActivo } = require('./informacion');

/**
 * Todo lo que necesita la pantalla de atencion rapida en una sola llamada:
 * los botones (sector + motivo), los mas usados por este operador y el
 * contador del dia, para que el tablero se dibuje sin esperar nada mas.
 */
const tablero = requiere('operador', async ({ res, usuario }) => {
  const dia = hoy();
  const desde30 = sumarDias(dia, -30);
  // Los mas usados se cuentan hasta ayer: asi no cambian de lugar en el dia
  // mientras el operador va registrando, y aprende donde esta cada uno.
  const ayer = sumarDias(dia, -1);

  const sectores = await all(`
    SELECT id, nombre, detalle, puesto FROM sectores WHERE activo = 1 ORDER BY orden, nombre`);
  const motivos = await all(`
    SELECT id, sector_id, nombre, orden FROM motivos WHERE activo = 1 ORDER BY orden, nombre`);

  // Los mas usados por este operador: se muestran arriba de todo. Se traen
  // de sobra porque la pantalla se queda solo con los del puesto elegido.
  const frecuentes = await all(`
    SELECT c.motivo_id, COUNT(*) AS total
      FROM consultas c
     WHERE c.operador_id = ? AND c.motivo_id IS NOT NULL AND c.fecha BETWEEN ? AND ?
     GROUP BY c.motivo_id ORDER BY total DESC, c.motivo_id LIMIT 30`, [usuario.id, desde30, ayer]);

  // Si el operador es nuevo, se usan los mas consultados de toda la cooperativa.
  const respaldo = frecuentes.length ? [] : await all(`
    SELECT c.motivo_id, COUNT(*) AS total
      FROM consultas c
     WHERE c.motivo_id IS NOT NULL AND c.fecha BETWEEN ? AND ?
     GROUP BY c.motivo_id ORDER BY total DESC, c.motivo_id LIMIT 30`, [desde30, ayer]);

  const hoyPorMotivo = await all(`
    SELECT c.motivo_id, COUNT(*) AS total
      FROM consultas c
     WHERE c.operador_id = ? AND c.fecha = ? AND c.motivo_id IS NOT NULL
     GROUP BY c.motivo_id`, [usuario.id, dia]);

  const mias = await get('SELECT COUNT(*) AS n FROM consultas WHERE operador_id = ? AND fecha = ?',
    [usuario.id, dia]);
  const totalHoy = await get('SELECT COUNT(*) AS n FROM consultas WHERE fecha = ?', [dia]);
  const pendientesHoy = await get(
    "SELECT COUNT(*) AS n FROM consultas WHERE fecha = ? AND estado = 'pendiente'", [dia]);

  json(res, {
    fecha: dia,
    canales: await all('SELECT id, nombre FROM canales WHERE activo = 1 ORDER BY orden, nombre'),
    sectores,
    motivos,
    frecuentes: (frecuentes.length ? frecuentes : respaldo).map((f) => f.motivo_id),
    hoy_por_motivo: Object.fromEntries(hoyPorMotivo.map((f) => [f.motivo_id, f.total])),
    hoy: { mias: mias.n, total: totalHoy.n, pendientes: pendientesHoy.n },
    // El boton de desahogo se ve solo si un administrador lo habilito.
    desahogo: await desahogoActivo(),
  });
});

module.exports = { tablero };
