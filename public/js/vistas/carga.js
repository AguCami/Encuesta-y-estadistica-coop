/* Vista: Cargar días que faltan */

export const TITULO = 'Cargar días';

export const html = `
<main>
  <div class="fila encabezado-pantalla" style="align-items:baseline">
    <h1>Cargar días que faltan</h1>
  </div>
  <p class="solo-lectura" style="margin:.2rem 0 0;max-width:62rem">
    Los días en que no se usó la aplicación no dejan ninguna consulta, así que en las
    estadísticas no se ven: no bajan los promedios ni aparecen en el mapa de día y hora.
    Acá salen todos los días del mes, también los que están en cero, para encontrar los
    huecos y cargarlos de la planilla de papel. Lo que ya está registrado no se toca.
  </p>

  <section class="tarjeta" style="margin-top:1rem">
    <header class="fila" style="align-items:center;gap:.8rem">
      <div style="flex:1;min-width:14rem">
        <h2>Qué hay cargado en cada día</h2>
        <p id="sub-dias">—</p>
      </div>
      <div class="fila" style="align-items:center;gap:.3rem;flex-wrap:nowrap">
        <button class="chico" id="mes-antes" title="Mes anterior">←</button>
        <input type="month" id="mes" style="width:11rem">
        <button class="chico" id="mes-despues" title="Mes siguiente">→</button>
      </div>
      <div class="segmentado" id="orden-dias"></div>
    </header>
    <div class="tabla-scroll" id="t-dias"></div>
  </section>

  <section class="tarjeta" style="margin-top:1rem">
    <header>
      <h2>Cargar un día a mano</h2>
      <p>elegí el día arriba o escribí la fecha acá</p>
    </header>

    <div class="fila">
      <div class="campo corto">
        <label for="c-fecha">Día</label>
        <input type="date" id="c-fecha">
      </div>
      <div class="campo">
        <label for="c-puesto">Puesto</label>
        <select id="c-puesto">
          <option value="call_center">Call center</option>
          <option value="mesa_informes">Mesa de informes</option>
        </select>
      </div>
      <div class="campo">
        <label for="c-operador">Operador</label>
        <select id="c-operador"></select>
      </div>
      <div class="campo">
        <label for="c-canal">Canal de contacto</label>
        <select id="c-canal"></select>
      </div>
      <div class="campo">
        <label for="c-estado">Quedaron como</label>
        <select id="c-estado">
          <option value="resuelta">Solucionadas</option>
          <option value="pendiente">No solucionadas</option>
        </select>
      </div>
      <div class="campo corto">
        <label for="c-abre">Abrió a las</label>
        <select id="c-abre"></select>
      </div>
      <div class="campo corto">
        <label for="c-cierra">Cerró a las</label>
        <select id="c-cierra"></select>
      </div>
    </div>

    <p class="solo-lectura" style="margin:.6rem 0 0">
      Las consultas se reparten parejo entre esas dos horas: de la planilla se sabe
      cuántas hubo de cada motivo, no a qué hora fue cada una. Si alguna la querés en
      una hora puntual, cargala en una segunda vuelta poniendo la misma hora de apertura
      y de cierre. Si ese día atendieron dos personas, cargalo en dos vueltas, una por
      cada una, con su operador y su horario.
    </p>

    <div id="estado-dia" class="aviso"></div>

    <div id="planilla" style="margin-top:.4rem"></div>

    <div class="fila" style="margin-top:1rem;align-items:center;border-top:1px solid var(--grid);padding-top:.9rem">
      <strong id="c-total" style="font-size:1.05rem">0 consultas</strong>
      <span style="flex:1"></span>
      <button class="chico" id="c-vaciar">Vaciar la planilla</button>
      <button class="primario" id="c-guardar">Cargar el día</button>
    </div>
    <div id="c-aviso" class="aviso"></div>
  </section>
</main>
`;

/* Cargar dias que faltan: ver los huecos y llenarlos sin tocar lo cargado.
   Los filtros de esta pantalla no viajan en la direccion a proposito: cambiar
   el mes no tiene que rearmar la pantalla, porque se perderia la planilla
   llena a medio camino. */

import {
  get, post, del, escapar, num, hoyISO, avisar,
} from '/js/api.js';

const $ = (id) => document.getElementById(id);

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const PUESTOS = {
  call_center: { nombre: 'Call center', canal: 'telefonico' },
  mesa_informes: { nombre: 'Mesa de informes', canal: 'presencial' },
};
const ORDENES = [
  { id: 'fecha', texto: 'Por fecha' },
  { id: 'flojos', texto: 'Los más flojos primero' },
];

let catalogos, datos = null;
let mes = hoyISO().slice(0, 7);
let orden = 'fecha';

export async function iniciar(ctx) {
  ({ catalogos } = ctx);
  $('mes').value = mes;
  $('c-fecha').max = hoyISO();

  pintarSelectores();
  pintarOrden();
  pintarPlanilla();

  $('planilla').addEventListener('input', contar);
  $('mes').onchange = () => { mes = $('mes').value || mes; recargarDias(); };
  $('mes-antes').onclick = () => correrMes(-1);
  $('mes-despues').onclick = () => correrMes(1);
  $('c-puesto').onchange = () => {
    $('c-canal').value = canalDelPuesto();
    pintarOperadores();
    pintarPlanilla();
    mirarDiaElegido();
  };
  $('c-fecha').onchange = mirarDiaElegido;
  $('c-vaciar').onclick = vaciar;
  $('c-guardar').onclick = guardar;

  await recargarDias();
}

export function limpiar() {
  datos = null;
}

// -------------------------------------------------------------- selectores ---

const puestoActual = () => $('c-puesto').value;

/** El canal se deduce del puesto, igual que en Atención rápida. */
const sinAcentos = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function canalDelPuesto() {
  const buscado = PUESTOS[puestoActual()].canal;
  const activos = catalogos.canales.filter((c) => c.activo);
  const c = activos.find((x) => sinAcentos(x.nombre) === buscado) || activos[0];
  return c ? c.id : '';
}

/**
 * Los operadores, con los del puesto elegido arriba y el resto abajo.
 *
 * No se filtra por puesto, se ordena: en una cooperativa de cinco personas el
 * del call center cubre el mostrador cuando hace falta, y el día que eso pasó
 * hay que poder cargarlo como fue. Lo que sí se cuida es que elegir a alguien
 * sea deliberado: arranca en "Sin operador", porque imputarle medio día a una
 * persona que el formulario eligió sola es peor que dejarlo sin nombre.
 */
function pintarOperadores() {
  const elegido = $('c-operador').value;
  const activos = catalogos.operadores.filter((o) => o.activo);
  const puesto = puestoActual();
  const grupo = (lista) => lista.map((o) =>
    `<option value="${o.id}"${String(o.id) === elegido ? ' selected' : ''}>${escapar(o.nombre)}</option>`).join('');
  const suyos = activos.filter((o) => o.puesto === puesto);
  const otros = activos.filter((o) => o.puesto !== puesto);
  const nombrePuesto = puesto === 'call_center' ? 'Call center' : 'Mesa de informes';

  $('c-operador').innerHTML = '<option value="">Sin operador (no sé quién atendió)</option>'
    + (suyos.length ? `<optgroup label="${nombrePuesto}">${grupo(suyos)}</optgroup>` : '')
    + (otros.length ? `<optgroup label="Otros">${grupo(otros)}</optgroup>` : '');
}

function pintarSelectores() {
  $('c-canal').innerHTML = catalogos.canales.filter((c) => c.activo)
    .map((c) => `<option value="${c.id}">${escapar(c.nombre)}</option>`).join('');
  $('c-canal').value = canalDelPuesto();
  pintarOperadores();

  const horas = (elegida) => Array.from({ length: 24 }, (_, h) => h)
    .map((h) => `<option value="${h}"${h === elegida ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`)
    .join('');
  $('c-abre').innerHTML = horas(8);
  $('c-cierra').innerHTML = horas(16);
}

function pintarOrden() {
  $('orden-dias').innerHTML = ORDENES.map((o) => `
    <button type="button" data-orden="${o.id}"${o.id === orden ? ' aria-pressed="true"' : ''}>${o.texto}</button>`).join('');
  $('orden-dias').querySelectorAll('[data-orden]').forEach((b) => {
    b.onclick = () => { orden = b.dataset.orden; pintarOrden(); pintarDias(); };
  });
}

function correrMes(n) {
  const [a, m] = mes.split('-').map(Number);
  const total = (a * 12) + (m - 1) + n;
  mes = `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
  $('mes').value = mes;
  recargarDias();
}

// ---------------------------------------------------------- mapa de días ---

async function recargarDias() {
  const desde = `${mes}-01`;
  const [a, m] = mes.split('-').map(Number);
  const ultimo = `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}`;
  // Los días que todavía no pasaron no son huecos: no se muestran.
  const hasta = ultimo > hoyISO() ? hoyISO() : ultimo;
  if (hasta < desde) {
    datos = { dias: [], referencia: { mediana_total: null } };
    return pintarDias();
  }
  datos = await get(`/api/estadisticas/dias?desde=${desde}&hasta=${hasta}`).catch((e) => {
    avisar($('c-aviso'), e.message, 'error');
    return null;
  });
  pintarDias();
  mirarDiaElegido();
}

/**
 * Cuánto le falta a un día para parecerse a un día hábil normal del mes.
 *
 * Los sábados y domingos quedan siempre aparte: tengan cero o tengan poco, es
 * lo esperable y marcarlos como huecos sería ruido. Un día hábil en cero, en
 * cambio, es exactamente lo que se está buscando.
 */
function clasificar(d, mediana) {
  if (d.fin_de_semana) return { clase: 'dia-finde', nota: 'fin de semana' };
  if (!d.total) return { clase: 'dia-cero', nota: 'sin nada cargado' };
  if (mediana && d.total < mediana / 2) {
    // En un día flojo importa en qué franja se registró: si todo lo que hay es
    // de la mañana, lo que falta es la tarde y no el día entero. Solo se dice
    // cuando la franja es angosta de verdad: cuatro consultas repartidas entre
    // las 9 y las 19 no son "solo de 9 a 19", son un día flojo entero.
    const hh = (h) => String(h).padStart(2, '0');
    const franja = d.hasta_hora - d.desde_hora + 1;
    return {
      clase: 'dia-flojo',
      nota: 'muy por debajo del mes'
        + (franja <= 5 ? ` · solo de ${hh(d.desde_hora)} a ${hh(d.hasta_hora + 1)}` : ''),
    };
  }
  return { clase: '', nota: '' };
}

function pintarDias() {
  if (!datos) return;
  const { dias, referencia: ref } = datos;
  const mediana = ref.mediana_total;

  if (!dias.length) {
    $('t-dias').innerHTML = '<p class="vacio">Ese mes todavía no empezó.</p>';
    $('sub-dias').textContent = '';
    return;
  }

  const vacios = dias.filter((d) => !d.total && !d.fin_de_semana);
  const flojos = dias.filter((d) => !d.fin_de_semana && d.total && mediana && d.total < mediana / 2);
  $('sub-dias').innerHTML = mediana
    ? `un día hábil normal de este mes tiene <b>${num(mediana)}</b> consultas · `
      + `<b>${vacios.length}</b> ${vacios.length === 1 ? 'día hábil sin nada' : 'días hábiles sin nada'} · `
      + `<b>${flojos.length}</b> por debajo de la mitad`
    : 'este mes no tiene ninguna consulta cargada';

  const tope = Math.max(...dias.map((d) => d.total), 1);
  // Ordenado por los más flojos, los fines de semana van al final aunque estén
  // en cero: no son días que falte cargar, y si suben arriba tapan justamente
  // lo que se está buscando.
  const lista = orden === 'flojos'
    ? [...dias].sort((a, b) => a.fin_de_semana - b.fin_de_semana
      || a.total - b.total || a.fecha.localeCompare(b.fecha))
    : dias;

  $('t-dias').innerHTML = `
    <table>
      <thead><tr>
        <th>Día</th>
        <th class="num">Call center</th>
        <th class="num">Mesa de informes</th>
        <th class="num">Total</th>
        <th style="width:30%">Comparado con el mes</th>
        <th></th>
      </tr></thead>
      <tbody>${lista.map((d) => {
    const c = clasificar(d, mediana);
    const marca = d.manual ? ` <span class="chip" title="Se cargó a mano desde esta pantalla">a mano: ${num(d.manual)}</span>` : '';
    return `<tr class="${c.clase}">
          <td><b>${d.fecha.slice(8)}/${d.fecha.slice(5, 7)}</b> ${DIAS[d.dow]}${marca}</td>
          <td class="num">${d.call_center || '—'}</td>
          <td class="num">${d.mesa_informes || '—'}</td>
          <td class="num"><b>${d.total || '—'}</b></td>
          <td>
            <span class="barrita"><i style="width:${Math.round((d.total / tope) * 100)}%"></i></span>
            <small class="nota-dia">${c.nota}</small>
          </td>
          <td style="text-align:right">
            <button class="chico" data-cargar="${d.fecha}">Cargar este día</button>
          </td>
        </tr>`;
  }).join('')}</tbody>
    </table>`;

  $('t-dias').querySelectorAll('[data-cargar]').forEach((b) => {
    b.onclick = () => {
      $('c-fecha').value = b.dataset.cargar;
      mirarDiaElegido();
      $('c-fecha').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  });
}

/** Qué hay ya en el día elegido, para que la carga no duplique sin avisar. */
function mirarDiaElegido() {
  const caja = $('estado-dia');
  const fecha = $('c-fecha').value;
  caja.innerHTML = '';
  caja.className = 'aviso';
  if (!fecha || !datos) return;

  const d = datos.dias.find((x) => x.fecha === fecha);
  if (!d) {
    caja.className = 'aviso';
    caja.innerHTML = `El <b>${fecha.slice(8)}/${fecha.slice(5, 7)}</b> no es de este mes. `
      + 'Lo podés cargar igual; para verlo en la tabla, cambiá el mes de arriba.';
    return;
  }

  const puesto = puestoActual();
  const ya = puesto === 'call_center' ? d.call_center : d.mesa_informes;
  const dia = `<b>${DIAS[d.dow]} ${d.fecha.slice(8)}/${d.fecha.slice(5, 7)}</b>`;
  if (!ya) {
    caja.className = 'aviso ok';
    caja.innerHTML = `El ${dia} no tiene ninguna consulta de ${PUESTOS[puesto].nombre.toLowerCase()}.`;
    return;
  }
  caja.className = 'aviso';
  caja.innerHTML = `El ${dia} ya tiene <b>${num(ya)}</b> consultas de `
    + `${PUESTOS[puesto].nombre.toLowerCase()}. Lo que cargues ahora se <b>suma</b> a eso.`
    + (d.manual
      ? ` De las de ese día, ${num(d.manual)} se cargaron a mano: `
        + '<button class="chico" id="borrar-manual">borrar solo esas</button>'
      : '');

  const boton = $('borrar-manual');
  if (boton) boton.onclick = () => borrarManual(fecha);
}

async function borrarManual(fecha) {
  const d = datos.dias.find((x) => x.fecha === fecha);
  if (!confirm(`Se borran las ${d.manual} consultas que se cargaron a mano el `
    + `${fecha.slice(8)}/${fecha.slice(5, 7)}, de los dos puestos. Las que se registraron `
    + 'en el momento no se tocan. ¿Seguimos?')) return;
  try {
    const r = await del(`/api/consultas/dia?fecha=${fecha}`);
    avisar($('c-aviso'), `Se borraron ${r.borradas} consultas cargadas a mano.`);
    await recargarDias();
  } catch (e) {
    avisar($('c-aviso'), e.message, 'error');
  }
}

// ------------------------------------------------------------- planilla ---

/** Los sectores del puesto elegido, igual que en Atención rápida. */
const sectoresDelPuesto = () => catalogos.sectores
  .filter((s) => s.activo && (!s.puesto || s.puesto === 'ambos' || s.puesto === puestoActual()));

function pintarPlanilla() {
  const grupos = sectoresDelPuesto()
    .map((s) => [s, catalogos.motivos.filter((m) => m.sector_id === s.id && m.activo)])
    .filter(([, motivos]) => motivos.length);

  if (!grupos.length) {
    $('planilla').innerHTML = '<p class="vacio">No hay motivos cargados para este puesto.</p>';
    return;
  }

  // El contenedor no se reemplaza, así que el listener se engancha una sola
  // vez en `iniciar`: acá solo se vuelve a dibujar lo de adentro.
  $('planilla').innerHTML = `<div class="grilla g2">${grupos.map(([s, motivos]) => `
    <div class="grupo-carga">
      <h3>${escapar(s.nombre)}</h3>
      ${motivos.map((m) => `
        <label class="renglon-carga">
          <span>${escapar(m.nombre)}${m.siempre_resuelta
    ? ' <small class="solo-lectura" title="Este motivo se guarda siempre como solucionado">(siempre solucionada)</small>'
    : ''}</span>
          <input type="number" min="0" max="999" step="1" inputmode="numeric"
                 data-motivo="${m.id}" placeholder="0" aria-label="${escapar(`${s.nombre}: ${m.nombre}`)}">
        </label>`).join('')}
    </div>`).join('')}</div>`;

  contar();
}

const cantidades = () => [...$('planilla').querySelectorAll('[data-motivo]')]
  .map((i) => ({ motivo_id: Number(i.dataset.motivo), cantidad: Number.parseInt(i.value, 10) || 0 }))
  .filter((f) => f.cantidad > 0);

function contar() {
  const total = cantidades().reduce((a, f) => a + f.cantidad, 0);
  $('c-total').textContent = total === 1 ? '1 consulta' : `${num(total)} consultas`;
  $('c-guardar').disabled = total === 0;
}

function vaciar() {
  $('planilla').querySelectorAll('[data-motivo]').forEach((i) => { i.value = ''; });
  contar();
}

async function guardar() {
  const fecha = $('c-fecha').value;
  if (!fecha) return avisar($('c-aviso'), 'Elegí el día que querés cargar.', 'error');
  const filas = cantidades();
  const total = filas.reduce((a, f) => a + f.cantidad, 0);
  const puesto = puestoActual();
  const operador = $('c-operador');
  const aNombreDe = operador.value
    ? `a nombre de ${operador.options[operador.selectedIndex].textContent}`
    : 'sin operador';

  if (!confirm(`Se van a cargar ${total} consultas de ${PUESTOS[puesto].nombre.toLowerCase()} `
    + `el ${fecha.slice(8)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}, ${aNombreDe}. `
    + 'Se suman a lo que ya haya en ese día. ¿Seguimos?')) return;

  $('c-guardar').disabled = true;
  try {
    const r = await post('/api/consultas/dia', {
      fecha,
      puesto,
      operador_id: operador.value ? Number(operador.value) : null,
      canal_id: Number($('c-canal').value),
      estado: $('c-estado').value,
      hora_desde: Number($('c-abre').value),
      hora_hasta: Number($('c-cierra').value),
      filas,
    });
    avisar($('c-aviso'), `Listo: se cargaron ${r.cargadas} consultas el `
      + `${fecha.slice(8)}/${fecha.slice(5, 7)}. Ya están en las estadísticas.`);
    vaciar();
    await recargarDias();
  } catch (e) {
    avisar($('c-aviso'), e.message, 'error');
  } finally {
    contar();
  }
}
