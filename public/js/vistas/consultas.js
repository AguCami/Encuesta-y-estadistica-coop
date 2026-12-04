/* Vista: Consultas registradas */

export const TITULO = 'Consultas registradas';

export const html = `
<main>
  <h1>Consultas registradas</h1>
  <p class="aviso" id="aviso"></p>
  <div id="filtros"></div>

  <section class="tarjeta" style="margin-top:1rem">
    <header>
      <h2 id="titulo-tabla">Listado</h2>
      <p id="resumen"></p>
      <span style="flex:1"></span>
      <div class="fila" style="gap:.4rem">
        <input id="buscar" placeholder="Buscar socio, N° o texto…" style="width:230px">
        <button id="btn-buscar" class="chico">Buscar</button>
        <a id="btn-export" class="boton chico" href="#">Exportar CSV</a>
      </div>
    </header>
    <!-- Aparece recién cuando hay algo tildado. -->
    <div class="barra-tanda oculto" id="barra-tanda">
      <b id="tanda-cuenta">0 elegidas</b>
      <button class="chico" id="tanda-ninguna">Quitar la selección</button>
      <span style="flex:1"></span>
      <label for="tanda-estado" style="margin:0;align-self:center">Marcarlas como</label>
      <select id="tanda-estado" style="width:auto"></select>
      <label class="fila" id="tanda-caja-momento"
             style="gap:.35rem;align-items:center;margin:0;white-space:nowrap">
        <input type="checkbox" id="tanda-momento" checked style="width:auto;margin:0">
        <span>resueltas en el momento</span>
      </label>
      <button class="primario" id="tanda-aplicar">Aplicar</button>
    </div>

    <div class="tabla-scroll" id="tabla"></div>
    <div class="fila" style="justify-content:center;margin-top:.8rem">
      <button id="mas" class="oculto">Cargar más</button>
    </div>
  </section>
</main>

<dialog id="detalle">
  <div class="cuerpo" id="detalle-cuerpo"></div>
  <div class="pie">
    <button id="cerrar-detalle">Cerrar</button>
  </div>
</dialog>
`;

/* Listado, busqueda, detalle y seguimiento de las consultas. */

import {
  get, post, put, del, montarFiltros, leerFiltros, escribirFiltros,
  qs, escapar, num, fechaLarga, fechaCorta, minutos, etiquetaEstado, etiquetaPuesto, puede, avisar,
} from '/js/api.js';

const $ = (id) => document.getElementById(id);
let catalogos, usuario, filtros, offset = 0, total = 0;
// Lo tildado para corregir en tanda. Sobrevive al "Cargar más": se pueden
// elegir de varias páginas antes de aplicar.
const elegidas = new Set();


/**
 * Desde Estadísticas se puede llegar con un motivo elegido (se tocó su barra
 * o su renglón en "Qué cambió"). Los filtros de arriba no tienen selector de
 * motivo, así que se avisa acá cuál es, con la forma de sacarlo.
 */
function avisarMotivo() {
  if (!filtros.motivo_id) return;
  const m = (catalogos.motivos || []).find((x) => String(x.id) === String(filtros.motivo_id));
  const s = m && (catalogos.sectores || []).find((x) => x.id === m.sector_id);
  const linea = document.createElement('div');
  linea.className = 'fila';
  linea.style.cssText = 'margin-top:.5rem;align-items:center;gap:.5rem';
  linea.innerHTML = `<span class="chip">Solo el motivo <b>${escapar(m ? m.nombre : `#${filtros.motivo_id}`)}</b>${
    s ? ` · ${escapar(s.nombre)}` : ''}</span>
    <button type="button" class="chico" id="quitar-motivo">Quitar</button>`;
  $('filtros').appendChild(linea);
  $('quitar-motivo').onclick = () => escribirFiltros({ ...filtros, motivo_id: '' });
}

export async function iniciar(ctx) {
  // Las tres en paralelo: en la nube cada una es una ida y vuelta, y hacerlas
  // en fila se notaba al cambiar de pantalla.
  ({ usuario, catalogos } = ctx);
  filtros = leerFiltros();
  $('buscar').value = filtros.q || '';

  montarFiltros($('filtros'), catalogos, filtros, (nuevos) => escribirFiltros({ ...nuevos, q: filtros.q }));
  avisarMotivo();
  $('btn-buscar').onclick = () => escribirFiltros({ ...filtros, q: $('buscar').value });
  $('buscar').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-buscar').click(); });
  $('btn-export').href = `/api/consultas/export?${qs(filtros)}`;
  $('mas').onclick = () => cargar(true);
  $('cerrar-detalle').onclick = () => $('detalle').close();
  montarTanda();

  await cargar();
}

// --------------------------------------------------- corregir en tanda ---
/*
 * Marcar de a una lo que no se marco en el momento no es viable con
 * doscientas: se tilda lo que haga falta y se cambia el estado de todas
 * juntas. Es para corregir el registro, asi que queda asentado en el
 * seguimiento de cada consulta de donde venia.
 */

function montarTanda() {
  // Cambiar el estado de consultas ajenas es cosa de supervisores.
  if (!puede(usuario, 'supervisor')) return;
  $('tanda-estado').innerHTML = catalogos.estados
    .map((e) => `<option value="${e.id}">${escapar(e.nombre)}</option>`).join('');
  $('tanda-estado').onchange = pintarTanda;
  $('tanda-ninguna').onclick = () => {
    elegidas.clear();
    $('tabla').querySelectorAll('[data-elegir]').forEach((ch) => { ch.checked = false; });
    const todas = $('elegir-todas');
    if (todas) todas.checked = false;
    pintarTanda();
  };
  $('tanda-aplicar').onclick = aplicarTanda;
}

function pintarTanda() {
  const barra = $('barra-tanda');
  if (!barra || !puede(usuario, 'supervisor')) return;
  const n = elegidas.size;
  barra.classList.toggle('oculto', !n);
  $('tanda-cuenta').textContent = `${num(n)} elegida${n === 1 ? '' : 's'}`;
  // "En el momento" solo significa algo si se las marca como solucionadas.
  $('tanda-caja-momento').classList.toggle('oculto', $('tanda-estado').value !== 'resuelta');

  const todas = $('elegir-todas');
  if (todas) {
    const enPantalla = [...$('tabla').querySelectorAll('[data-elegir]')];
    todas.checked = enPantalla.length > 0 && enPantalla.every((ch) => ch.checked);
  }
}

async function aplicarTanda() {
  const ids = [...elegidas];
  const estado = $('tanda-estado').value;
  const enElMomento = estado === 'resuelta' && $('tanda-momento').checked;
  // «quedan en X» evita tener que concordar la etiqueta con el número.
  const comoQueda = etiquetaEstado(estado);

  if (!confirm(`${ids.length} consulta${ids.length === 1 ? '' : 's'} van a quedar en `
    + `«${comoQueda}»${enElMomento ? ', resueltas en el momento' : ''}.\n\n`
    + 'Queda asentado en el seguimiento de cada una. ¿Seguís?')) return;

  const boton = $('tanda-aplicar');
  boton.disabled = true;
  boton.textContent = 'Aplicando…';
  try {
    const r = await put('/api/consultas', {
      ids,
      estado,
      ...(estado === 'resuelta' ? { primer_contacto: enElMomento } : {}),
    });
    elegidas.clear();
    await cargar();
    const sobraron = r.sin_cambios
      ? ` (${num(r.sin_cambios)} ya estaba${r.sin_cambios === 1 ? '' : 'n'} así)` : '';
    avisar($('aviso'), `Listo: ${num(r.cambiadas)} consulta${r.cambiadas === 1 ? '' : 's'} `
      + `quedaron en «${comoQueda}»${sobraron}.`, 'ok');
  } catch (err) {
    avisar($('aviso'), err.message, 'error');
  } finally {
    boton.disabled = false;
    boton.textContent = 'Aplicar';
  }
}

async function cargar(agregar = false) {
  if (!agregar) offset = 0;
  const datos = await get(`/api/consultas?${qs({ ...filtros, limite: 100, offset })}`);
  total = datos.total;
  $('resumen').textContent = `${num(total)} consulta${total === 1 ? '' : 's'} entre ${fechaLarga(filtros.desde)} y ${fechaLarga(filtros.hasta)}`;
  pintarTabla(datos.filas, agregar);
  offset += datos.filas.length;
  $('mas').classList.toggle('oculto', offset >= total);
}

function pintarTabla(filas, agregar) {
  if (!filas.length && !agregar) {
    $('tabla').innerHTML = '<p class="vacio">No hay consultas con esos filtros</p>';
    return;
  }
  const cuerpo = filas.map((c) => `
    <tr data-id="${c.id}" style="cursor:pointer">
      <td class="tilde"><input type="checkbox" data-elegir="${c.id}"
        aria-label="Elegir esta consulta"${elegidas.has(c.id) ? ' checked' : ''}></td>
      <td>${fechaCorta(c.ts)}</td>
      <td>${escapar(c.sector || '—')}</td>
      <td>${escapar(c.motivo || '—')}</td>
      <td>${escapar(c.canal || '—')}</td>
      <td>${escapar(c.socio_nro || '')} ${escapar(c.socio_nombre || '')}</td>
      <td><span class="chip ${c.estado}">${etiquetaEstado(c.estado)}</span></td>
      <td>${escapar(c.operador || '—')}</td>
      <td class="num">${c.duracion_seg ? minutos(c.duracion_seg) : '—'}</td>
    </tr>`).join('');

  if (agregar) {
    $('tabla').querySelector('tbody').insertAdjacentHTML('beforeend', cuerpo);
  } else {
    $('tabla').innerHTML = `
      <table>
        <thead><tr>
          <th class="tilde"><input type="checkbox" id="elegir-todas"
            aria-label="Elegir todas las de la lista"></th>
          <th>Fecha</th><th>Sector</th><th>Motivo</th><th>Canal</th><th>Socio</th>
          <th>Estado</th><th>Operador</th><th class="num">Duración</th>
        </tr></thead>
        <tbody>${cuerpo}</tbody>
      </table>`;
  }
  $('tabla').querySelectorAll('tr[data-id]').forEach((tr) => {
    tr.onclick = (e) => {
      // Tildar no abre el detalle: son dos gestos distintos sobre la misma fila.
      if (e.target.closest('.tilde')) return;
      abrirDetalle(Number(tr.dataset.id));
    };
  });
  $('tabla').querySelectorAll('[data-elegir]').forEach((ch) => {
    ch.onchange = () => {
      const id = Number(ch.dataset.elegir);
      if (ch.checked) elegidas.add(id); else elegidas.delete(id);
      pintarTanda();
    };
  });
  const todas = $('elegir-todas');
  if (todas) {
    todas.onchange = () => {
      $('tabla').querySelectorAll('[data-elegir]').forEach((ch) => {
        ch.checked = todas.checked;
        const id = Number(ch.dataset.elegir);
        if (todas.checked) elegidas.add(id); else elegidas.delete(id);
      });
      pintarTanda();
    };
  }
  pintarTanda();
}

// --------------------------------------------------------------- detalle ---

async function abrirDetalle(id) {
  const c = await get(`/api/consultas/${id}`);
  const puedeEditar = c.operador_id === usuario.id || puede(usuario, 'supervisor');

  const dato = (etiqueta, valor) => `<div><label>${etiqueta}</label><div>${valor}</div></div>`;
  $('detalle-cuerpo').innerHTML = `
    <header style="display:flex;align-items:baseline;gap:.6rem">
      <h2>Consulta #${c.id}</h2>
      <span class="chip ${c.estado}">${etiquetaEstado(c.estado)}</span>
      ${c.prioridad === 'alta' ? '<span class="chip alta">Prioridad alta</span>' : ''}
    </header>
    <div class="grilla g3" style="margin:.8rem 0">
      ${dato('Fecha', fechaLarga(c.ts))}
      ${dato('Sector', escapar(c.sector || '—'))}
      ${dato('Motivo', escapar(c.motivo || '—'))}
      ${dato('Canal', escapar(c.canal || '—'))}
      ${dato('Puesto', etiquetaPuesto(c.puesto))}
      ${dato('Operador', escapar(c.operador || '—'))}
      ${dato('Socio', escapar(`${c.socio_nro || ''} ${c.socio_nombre || ''}`.trim() || '—'))}
      ${dato('Contacto', escapar(c.contacto || '—'))}
      ${dato('Localidad', escapar(c.localidad || '—'))}
      ${dato('Duración', c.duracion_seg ? minutos(c.duracion_seg) : '—')}
      ${dato('Primer contacto', c.primer_contacto ? 'Sí' : 'No')}
      ${dato('Reclamo / OT', escapar(c.reclamo_nro || '—'))}
    </div>
    ${c.observaciones ? `<div><label>Observaciones</label><p style="margin:.2rem 0">${escapar(c.observaciones)}</p></div>` : ''}
    ${c.encuesta && c.encuesta.respondida ? `
      <div class="aviso ok">Encuesta respondida: conformidad ${c.encuesta.satisfaccion}/5</div>` : ''}

    <h3 style="margin-top:1rem">Seguimiento</h3>
    <ul class="linea-tiempo" id="timeline">
      ${c.seguimientos.length ? c.seguimientos.map((s) => `
        <li><time>${fechaLarga(s.ts)} · ${escapar(s.usuario || '')}</time>
            <div>${escapar(s.nota)}</div></li>`).join('')
    : '<li class="solo-lectura">Sin movimientos registrados</li>'}
    </ul>

    ${puedeEditar ? `
      <div class="fila" style="margin-top:.8rem">
        <div class="campo ancho"><label for="nota">Agregar nota</label>
          <input id="nota" placeholder="Qué se hizo, a quién se derivó…"></div>
        <div class="campo corto"><label for="nuevo-estado">Nuevo estado</label>
          <select id="nuevo-estado">
            <option value="">Sin cambio</option>
            ${catalogos.estados.map((e) => `<option value="${e.id}">${e.nombre}</option>`).join('')}
          </select></div>
        <button id="guardar-seg" class="primario">Guardar</button>
        ${puede(usuario, 'supervisor') ? '<button id="borrar">Eliminar</button>' : ''}
      </div>
      <p class="aviso" id="aviso-detalle"></p>` : ''}`;

  $('detalle').showModal();

  if (puedeEditar) {
    $('guardar-seg').onclick = async () => {
      const nota = $('nota').value.trim();
      const estado = $('nuevo-estado').value;
      if (!nota && !estado) return;
      try {
        if (nota) await post(`/api/consultas/${id}/seguimientos`, { nota, estado });
        else await put(`/api/consultas/${id}`, { estado });
        $('detalle').close();
        await cargar();
      } catch (err) { avisar($('aviso-detalle'), err.message, 'error'); }
    };
    const borrar = $('borrar');
    if (borrar) {
      borrar.onclick = async () => {
        if (!confirm(`¿Eliminar la consulta #${id}? Esta acción no se puede deshacer.`)) return;
        await del(`/api/consultas/${id}`);
        $('detalle').close();
        await cargar();
      };
    }
  }
}
