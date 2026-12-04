/*
 * Piezas del panel de estadísticas que comparten la aplicación y la
 * demostración (que las trae incrustadas): los números de arriba, el resumen
 * escrito, qué cambió contra el período anterior, la tabla por sector y el
 * corte por resultado de las barras.
 *
 * Todo recibe la respuesta de /api/estadisticas tal cual y devuelve HTML.
 * Lo que se puede tocar para ir al listado lleva data-ir-* y se engancha con
 * enlazarIrAConsultas.
 */

const panelEsc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const panelNf = new Intl.NumberFormat('es-AR');
const panelNum = (n) => (n === null || n === undefined ? '—' : panelNf.format(n));
const panelDec = (n, d = 1) => (n === null || n === undefined ? '—' : Number(n).toFixed(d).replace('.', ','));
const panelPct = (n) => (n === null || n === undefined ? '—' : `${panelDec(n, 1)}%`);
const panelFecha = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '—');

// Nombres por día de la semana de JavaScript (0 = domingo).
const NOMBRE_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/**
 * Si los dos períodos no tuvieron la misma cantidad de días con atención, la
 * comparación lo tiene que decir: cuatro días hábiles contra dos (por un fin
 * de semana en el medio) dan "+100%" sin que haya cambiado nada.
 */
export function diasDistintos(d) {
  const pa = d.resumen.periodo_anterior;
  const ahora = d.periodo.dias_con_atencion;
  if (!pa || pa.dias_con_atencion === undefined || pa.dias_con_atencion === ahora) return '';
  return ` (${ahora} día${ahora === 1 ? '' : 's'} con atención contra ${pa.dias_con_atencion})`;
}

/**
 * El subtítulo de la evolución: el período y, si hay días sin atención en el
 * medio, qué es la parte punteada de la línea.
 */
export function subtituloEvolucion(d, fecha) {
  const rango = `${fecha(d.periodo.desde)} — ${fecha(d.periodo.hasta)}`;
  const sin = d.serie.filter((x) => x.total === null).length;
  if (!sin) return rango;
  const unidad = { dia: ['día', 'días'], semana: ['semana', 'semanas'], mes: ['mes', 'meses'] }[d.periodo.granularidad]
    || ['día', 'días'];
  return `${rango} · lo punteado cruza ${sin} ${sin === 1 ? unidad[0] : unidad[1]} sin atención, que no cuentan como cero`;
}

/** "+12%", "−30%" o "nuevo" si antes no hubo ninguna. */
export function textoVariacion(ahora, antes) {
  if (!antes) return ahora ? 'nuevo' : '—';
  const v = Math.round(((ahora - antes) / antes) * 100);
  if (!v) return 'igual';
  return `${v > 0 ? '+' : '−'}${Math.abs(v)}%`;
}

// ------------------------------------------------- corte por resultado ---

/*
 * El nombre de cada parte de las barras. Lo que no se solucionó en el momento
 * se llama así, "Sin solucionar": antes decía "Otros" y en el papel no había
 * forma de saber qué era.
 */
const NOMBRE_PARTE = {
  pendiente: 'Sin solucionar', derivada: 'Derivada', reclamo: 'Reclamo generado', resuelta: 'Solucionadas',
};

/** Las partes de una barra: primero lo no resuelto, y cierra lo solucionado. */
export function partesResultado(fila, colores) {
  const pend = fila.pendientes || 0, der = fila.derivadas || 0, rec = fila.reclamos || 0;
  return [
    { estado: 'pendiente', valor: pend },
    { estado: 'derivada', valor: der },
    { estado: 'reclamo', valor: rec },
    { estado: 'resuelta', valor: (fila.total || 0) - pend - der - rec },
  ].map((x) => ({ ...x, nombre: NOMBRE_PARTE[x.estado], color: colores[x.estado] }));
}

/** La leyenda solo nombra las partes que aparecen en alguna barra. */
export function leyendaResultado(filas, colores) {
  const usados = new Set();
  for (const f of filas) for (const x of partesResultado(f, colores)) if (x.valor) usados.add(x.estado);
  return partesResultado({ total: 0 }, colores).filter((x) => usados.has(x.estado));
}

// -------------------------------------------------------- números de arriba ---

function diasAtendidosTexto(d) {
  const n = d.periodo.dias_con_atencion;
  if (!n) return 'sin atención en el período';
  const texto = `${panelNum(n)} día${n === 1 ? '' : 's'} con atención`;
  return n === d.periodo.dias ? texto : `${texto} de ${panelNum(d.periodo.dias)}`;
}

export function kpisHTML(d) {
  const r = d.resumen;
  const variacion = r.variacion_pct === null || r.variacion_pct === undefined ? ''
    : `<span class="${r.variacion_pct >= 0 ? 'sube' : 'baja'}">${r.variacion_pct >= 0 ? '▲' : '▼'} ${panelDec(Math.abs(r.variacion_pct))}%</span> vs. período anterior`;
  return `
    <div class="kpi"><div class="etiqueta">Consultas</div>
      <div class="valor">${panelNum(r.total)}</div>
      <div class="pie">${variacion || diasAtendidosTexto(d)}</div></div>
    <div class="kpi"><div class="etiqueta">Promedio por día</div>
      <div class="valor">${panelDec(r.promedio_dia)}</div>
      <div class="pie">sobre ${diasAtendidosTexto(d)}</div></div>
    <div class="kpi"><div class="etiqueta">Solucionadas</div>
      <div class="valor">${panelPct(r.pct_primer_contacto)}</div>
      <div class="pie">${panelNum(r.resueltas)} resueltas en el momento</div></div>
    <button type="button" class="kpi kpi-enlace" data-ir-estado="pendiente"
            title="Ver las consultas sin solucionar"${r.pendientes ? '' : ' disabled'}>
      <div class="etiqueta">Sin solucionar</div>
      <div class="valor">${panelNum(r.pendientes)}</div>
      <div class="pie">${panelPct(r.pct_pendientes)} del total${r.pendientes ? '<span class="no-imprimir"> · <u>ver cuáles</u></span>' : ''}</div>
    </button>`;
}

// ------------------------------------------------------- resumen escrito ---

/**
 * El pico de demanda en promedio por día de la semana: cuántas consultas
 * entran, en promedio, un lunes a las 16. Se divide por los lunes que tuvieron
 * atención, igual que el mapa de día y hora.
 */
export function picoDemanda(d) {
  const veces = {};
  for (const x of d.dias_por_dow || []) veces[x.dow] = x.dias;
  let pico = null;
  for (const c of d.heatmap || []) {
    const prom = c.total / Math.max(1, veces[c.dow] || 1);
    if (!pico || prom > pico.promedio) pico = { dow: c.dow, hora: c.hora, promedio: prom };
  }
  return pico;
}

/**
 * Tres a cinco frases con lo principal del período, armadas con los mismos
 * datos que los gráficos. Es lo que lee quien no mira gráficos, y sale
 * también en el papel.
 */
export function resumenHTML(d) {
  const r = d.resumen;
  if (!r.total) return '<p class="vacio">No hubo consultas en el período elegido.</p>';
  const frases = [];

  const v = r.variacion_pct;
  // Menos de medio punto no es un cambio: "−0%" no le dice nada a nadie.
  const redondo = v === null || v === undefined ? null : Math.round(v);
  // Un día solo: el promedio por día es el mismo total y sobra decirlo.
  const unDia = d.periodo.dias === 1;
  frases.push(`Entraron <b>${panelNum(r.total)} consultas</b> ${unDia ? 'en el día'
    : `en ${diasAtendidosTexto(d)}, <b>${panelDec(r.promedio_dia)} por día</b>`}`
    + (redondo === null ? '.'
      : `: ${redondo === 0 ? 'prácticamente igual que el'
        : `<b>${redondo > 0 ? '+' : '−'}${Math.abs(redondo)}%</b> respecto del`} período anterior${diasDistintos(d)}.`));

  const sector = d.por_sector[0];
  if (sector && d.por_sector.length > 1) {
    frases.push(`<b>${panelEsc(sector.nombre)}</b> fue el sector con más demanda: `
      + `<b>${panelPct(sector.pct)}</b> de las consultas.`);
  }

  const motivo = d.por_motivo[0];
  if (motivo) {
    frases.push(`El motivo más consultado fue <b>${panelEsc(motivo.nombre)}</b>`
      + `${motivo.sector && d.por_sector.length > 1 ? ` (${panelEsc(motivo.sector)})` : ''}, `
      + `con <b>${panelNum(motivo.total)}</b>.`);
  }

  // Dónde quedó lo sin solucionar: el sector con más pendientes.
  const conPendientes = d.por_sector.filter((s) => s.pendientes).sort((a, b) => b.pendientes - a.pendientes);
  let pendientes = `Se resolvió en el momento el <b>${panelPct(r.pct_primer_contacto)}</b>`;
  if (r.pendientes) {
    pendientes += `; quedaron <b>${panelNum(r.pendientes)} sin solucionar</b>`;
    if (conPendientes[0] && d.por_sector.length > 1) {
      pendientes += `, la mayor parte en <b>${panelEsc(conPendientes[0].nombre)}</b> (${panelNum(conPendientes[0].pendientes)})`;
    }
  }
  frases.push(`${pendientes}.`);

  const pico = picoDemanda(d);
  if (pico && unDia) {
    frases.push(`La hora de más demanda fue las <b>${pico.hora} h</b>, con <b>${panelNum(pico.promedio)} consultas</b>.`);
  } else if (pico && pico.promedio >= 1) {
    frases.push(`La franja de más demanda es el <b>${NOMBRE_DIA[pico.dow]} a las ${pico.hora} h</b>, `
      + `con <b>${panelDec(pico.promedio)} consultas</b> en promedio.`);
  }

  const { suben } = cambiosPanel(d);
  if (suben[0]) {
    frases.push(`Lo que más creció: <b>${panelEsc(suben[0].nombre)}</b>, `
      + `de ${panelNum(suben[0].anterior)} a ${panelNum(suben[0].total)} consultas.`);
  }

  return `<ul class="resumen-escrito">${frases.map((f) => `<li>${f}</li>`).join('')}</ul>`;
}

// ------------------------------------------------------------ qué cambió ---

// Con menos de esta diferencia no se lo llama un cambio: con pocas consultas,
// pasar de 1 a 2 es "+100%" y no dice nada.
const DIFERENCIA_MINIMA = 3;
const POR_LADO = 5;

/** Los motivos que más subieron y más bajaron contra el período anterior. */
export function cambiosPanel(d) {
  if (!d.resumen.anterior) return { suben: [], bajan: [], comparable: false };
  const todos = [...d.por_motivo, ...(d.motivos_sin_consultas || [])]
    .map((m) => ({ ...m, anterior: m.anterior || 0, diferencia: m.total - (m.anterior || 0) }))
    .filter((m) => Math.abs(m.diferencia) >= DIFERENCIA_MINIMA);
  return {
    comparable: true,
    suben: todos.filter((m) => m.diferencia > 0).sort((a, b) => b.diferencia - a.diferencia).slice(0, POR_LADO),
    bajan: todos.filter((m) => m.diferencia < 0).sort((a, b) => a.diferencia - b.diferencia).slice(0, POR_LADO),
  };
}

export function cambiosHTML(d) {
  const { suben, bajan, comparable } = cambiosPanel(d);
  const pa = d.resumen.periodo_anterior;
  if (!comparable) {
    return `<p class="vacio">No hay consultas en el período anterior${pa ? ` (${panelFecha(pa.desde)} al ${panelFecha(pa.hasta)})` : ''}
      para comparar.</p>`;
  }
  const varios = d.por_sector.length > 1;
  const lista = (filas, vacio) => (filas.length ? `<ol class="lista-cambios">${filas.map((m) => `
      <li><button type="button" class="fila-cambio" data-ir-motivo="${m.id}" title="Ver estas consultas">
        <span class="nombre">${panelEsc(m.nombre)}${varios && m.sector ? `<small>${panelEsc(m.sector)}</small>` : ''}</span>
        <span class="antes-ahora">${panelNum(m.anterior)} → <b>${panelNum(m.total)}</b></span>
        <span class="variacion ${m.diferencia > 0 ? 'sube' : 'baja'}">${textoVariacion(m.total, m.anterior)}</span>
      </button></li>`).join('')}</ol>` : `<p class="solo-lectura">${vacio}</p>`);
  return `
    <div class="grilla g2 cambios">
      <div><h3>Subieron</h3>${lista(suben, 'Ningún motivo subió de forma notable.')}</div>
      <div><h3>Bajaron</h3>${lista(bajan, 'Ningún motivo bajó de forma notable.')}</div>
    </div>`;
}

// ------------------------------------------------------- tabla por sector ---

export function tablaSectoresHTML(d) {
  const comparable = !!d.resumen.anterior;
  return `
    <table>
      <thead><tr><th>Sector</th><th class="num">Consultas</th><th class="num">%</th>
        ${comparable ? '<th class="num">vs. anterior</th>' : ''}
        <th class="num">Solucionadas</th><th class="num">Sin solucionar</th></tr></thead>
      <tbody>${d.por_sector.map((s) => `
        <tr class="fila-enlace" data-ir-sector="${s.id}" title="Ver las consultas de ${panelEsc(s.nombre)}">
            <td>${panelEsc(s.nombre)}</td>
            <td class="num">${panelNum(s.total)}</td>
            <td class="num">${panelPct(s.pct)}</td>
            ${comparable ? `<td class="num">${textoVariacion(s.total, s.anterior || 0)}</td>` : ''}
            <td class="num">${panelPct(s.pct_primer_contacto)}</td>
            <td class="num">${s.pendientes
    ? `<button type="button" class="enlace" data-ir-sector="${s.id}" data-ir-estado="pendiente"
                 title="Ver las sin solucionar de ${panelEsc(s.nombre)}">${panelNum(s.pendientes)}</button>`
    : '0'}</td>
        </tr>`).join('')
    || '<tr><td colspan="6" class="vacio">Sin datos</td></tr>'}
      </tbody>
    </table>`;
}

// ------------------------------------------------- ir al listado filtrado ---

/**
 * Engancha todo lo que tiene data-ir-* dentro de `raiz`: al tocarlo se llama
 * a `alIr` con lo que hay que sumarle al filtro del panel para ver esas
 * consultas en el listado ({ estado, sector_id, motivo_id }).
 */
export function enlazarIrAConsultas(raiz, alIr) {
  raiz.querySelectorAll('[data-ir-estado], [data-ir-sector], [data-ir-motivo]').forEach((el) => {
    el.addEventListener('click', (e) => {
      // El número de la tabla está dentro de una fila que también lleva: gana el más preciso.
      if (e.currentTarget !== e.target.closest('[data-ir-estado], [data-ir-sector], [data-ir-motivo]')) return;
      const extra = {};
      if (el.dataset.irEstado) extra.estado = el.dataset.irEstado;
      if (el.dataset.irSector) extra.sector_id = el.dataset.irSector;
      if (el.dataset.irMotivo) extra.motivo_id = el.dataset.irMotivo;
      alIr(extra);
    });
  });
}
