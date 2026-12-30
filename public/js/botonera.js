/*
 * La botonera de Atención rápida: cómo se arma el tablero y cómo se busca un
 * motivo escribiendo. La usan la aplicación y la demostración (que la trae
 * incrustada), así lo que se muestra es lo mismo que se instala.
 *
 * Nada de acá habla con el servidor: recibe los datos y devuelve HTML, o
 * escucha el teclado y avisa qué motivo se eligió.
 */

/** Con hasta esta cantidad de motivos el tablero entra entero y los frecuentes sobran. */
export const TOPE_SIN_FRECUENTES = 15;
export const CANTIDAD_FRECUENTES = 9;

// Los colores de la paleta (--s1 … --s8). Cada sector tiene el suyo.
const COLORES_SECTOR = 8;

const escaparBotonera = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Sin acentos y en minúscula: "Información" y "informacion" son lo mismo. */
export const textoPlano = (t) => String(t ?? '').normalize('NFD')
  .replace(/[̀-ͯ]/g, '').toLowerCase();

/** El orden que eligió la administración; a igual orden, alfabético. */
export const ordenarMotivos = (lista) => lista.slice().sort((a, b) =>
  (a.orden || 0) - (b.orden || 0) || a.nombre.localeCompare(b.nombre, 'es'));

/**
 * El color se saca de la posición del sector en la lista completa, no en la
 * del puesto: así un sector tiene siempre el mismo color, aunque se cambie de
 * tablero, y el color de un botón de "Los que más usás" coincide con el de su
 * columna.
 */
function colorDeSector(todos, id) {
  const i = Math.max(0, todos.findIndex((s) => s.id === id));
  return `var(--s${(i % COLORES_SECTOR) + 1})`;
}

const colorNumero = (i) => `var(--s${(i % COLORES_SECTOR) + 1})`;

/**
 * De qué toma el color cada botón del tablero.
 *
 * Con varios sectores, del sector: es lo que agrupa las columnas, y el botón
 * de "Los que más usás" queda del mismo color que su columna.
 *
 * Con uno solo (mesa de informes tiene todo en un grupo) el color del sector
 * no distingue nada, porque sería el mismo en los quince botones. Ahí pasa a
 * ser del motivo, que es lo único que hay para diferenciar: la mano va al
 * color y no al renglón.
 */
function colorDeFicha(conMotivos, delPuesto, todosSectores) {
  if (conMotivos.length !== 1) return (m) => colorDeSector(todosSectores, m.sector_id);
  const posicion = new Map(delPuesto.map((m, i) => [m.id, i]));
  return (m) => colorNumero(posicion.get(m.id) ?? 0);
}

function fichaHTML(motivo, { hoy, sector, color, buscable, mostrarSector }) {
  // El texto de búsqueda lleva también el sector: "info pagos" encuentra la
  // Información de Pagos y no la de Cortes.
  const buscar = buscable && sector
    ? ` data-buscar="${escaparBotonera(textoPlano(`${motivo.nombre} ${sector.nombre}`))}"`
      + ` data-sector="${escaparBotonera(sector.nombre)}"`
    : '';
  return `
    <button type="button" class="ficha" data-motivo="${motivo.id}" style="--color-sector:${color}"${buscar}>
      <span class="titulo">${escaparBotonera(motivo.nombre)}</span>
      ${sector && !buscable && mostrarSector ? `<span class="de-sector">${escaparBotonera(sector.nombre)}</span>` : ''}
      <span class="veces${hoy ? '' : ' oculto'}" data-veces="${motivo.id}">${hoy} hoy</span>
    </button>`;
}

/**
 * Arma el tablero de un puesto.
 *
 *   sectores        los del puesto, ya en orden
 *   todosSectores   todos los activos (para el color)
 *   motivos         todos los activos
 *   frecuentes      ids de motivo, del más usado al menos usado
 *   hoyPorMotivo    { [motivo_id]: veces hoy }
 *
 * Devuelve el HTML de las dos partes y si hay que mostrar los frecuentes.
 */
export function tableroHTML({ sectores, todosSectores, motivos, frecuentes, hoyPorMotivo }) {
  const porId = new Map(sectores.map((s) => [s.id, s]));
  const delPuesto = ordenarMotivos(motivos.filter((m) => porId.has(m.sector_id)));
  const conMotivos = sectores.filter((s) => delPuesto.some((m) => m.sector_id === s.id));
  const unSolo = conMotivos.length === 1;
  const color = colorDeFicha(conMotivos, delPuesto, todosSectores);
  // De qué sector es cada frecuente solo vale decirlo si hay más de uno. Con
  // uno solo los nueve botones repetían el mismo nombre debajo, cortado por la
  // mitad ("Mesa de infor…"), diciendo algo que ya dice el título del tablero.
  const mostrarSector = !unSolo;
  const opciones = (m, buscable) => ({
    hoy: hoyPorMotivo[m.id] || 0,
    sector: porId.get(m.sector_id),
    color: color(m),
    buscable,
    mostrarSector,
  });

  // Los frecuentes solo valen la pena si el tablero no entra de un vistazo.
  const mostrarFrecuentes = delPuesto.length > TOPE_SIN_FRECUENTES;
  const listaFrecuentes = mostrarFrecuentes
    ? frecuentes.map((id) => delPuesto.find((m) => m.id === id)).filter(Boolean)
      .slice(0, CANTIDAD_FRECUENTES)
    : [];

  return {
    hayMotivos: conMotivos.length > 0,
    mostrarFrecuentes: listaFrecuentes.length > 0,
    // Para que "Los que más usás" se pinte igual que el tablero: es el mismo
    // motivo en dos lugares y tiene que verse igual en los dos.
    coloresPropios: unSolo,
    frecuentes: listaFrecuentes.map((m) => fichaHTML(m, opciones(m, false))).join(''),
    sectores: conMotivos.map((s) => `
      <section class="tarjeta sector-columna${unSolo ? ' colores-propios' : ''}" style="--color-sector:${colorDeSector(todosSectores, s.id)}">
        <header><h2 title="${escaparBotonera(s.detalle || '')}">${escaparBotonera(s.nombre)}</h2></header>
        <div class="botonera">
          ${delPuesto.filter((m) => m.sector_id === s.id).map((m) => fichaHTML(m, opciones(m, true))).join('')}
        </div>
      </section>`).join(''),
  };
}

/**
 * Buscar un motivo escribiendo: se teclea "sin l", queda marcado "Sin luz" y
 * Enter lo registra. Las flechas eligen entre varios; Esc o Backspace hasta
 * vaciar sale de la búsqueda. Si no se toca nada por un rato, se borra sola.
 *
 *   raiz      el contenedor de la pantalla (se le pone la clase "buscando")
 *   zona      donde están las fichas buscables
 *   cartel    el elemento donde se dice qué se está buscando
 *   alElegir  recibe (motivoId, ficha)
 *
 * `tecla(e)` devuelve true si la tecla era suya, para que nadie más la use.
 */
const partir = (t) => textoPlano(t).split(/[^a-z0-9ñ]+/).filter(Boolean);

export function crearBuscador({ raiz, zona, cartel, alElegir }) {
  let texto = '';
  let elegida = 0;
  let coincidencias = [];
  let reloj = null;

  function limpiar() {
    texto = '';
    clearTimeout(reloj);
    raiz.classList.remove('buscando');
    cartel.classList.add('oculto');
    zona.querySelectorAll('.coincide, .elegida').forEach((f) => f.classList.remove('coincide', 'elegida'));
  }

  function actualizar() {
    clearTimeout(reloj);
    if (!texto.trim()) { limpiar(); return; }
    reloj = setTimeout(limpiar, 10000);

    // Cada palabra escrita tiene que ser el comienzo de una palabra del botón:
    // "sin l" es "Sin luz", y no "Sin agua" por la ele de "Reclamos".
    const palabras = partir(texto);
    const fichas = [...zona.querySelectorAll('[data-buscar]')];
    coincidencias = fichas.filter((f) => {
      const suyas = partir(f.dataset.buscar);
      return palabras.every((p) => suyas.some((s) => s.startsWith(p)));
    });
    fichas.forEach((f) => f.classList.toggle('coincide', coincidencias.includes(f)));

    // Primero el que empieza con lo escrito: "luz" elige "Luz" antes que "Sin luz".
    const empieza = coincidencias.findIndex((f) => f.dataset.buscar.startsWith(palabras[0]));
    elegida = Math.max(0, empieza);
    marcar();
    raiz.classList.add('buscando');
  }

  function marcar() {
    zona.querySelectorAll('.elegida').forEach((f) => f.classList.remove('elegida'));
    const f = coincidencias[elegida];
    if (f) {
      f.classList.add('elegida');
      f.scrollIntoView({ block: 'nearest' });
    }
    const n = coincidencias.length;
    // Con el sector: hay varios "Información" y hay que saber cuál se registra.
    const titulo = f ? `${f.querySelector('.titulo').textContent} · ${f.dataset.sector}` : '';
    cartel.classList.remove('oculto');
    cartel.innerHTML = n
      ? `<span class="lupa" aria-hidden="true">⌕</span><b>${escaparBotonera(texto)}</b>
         <span class="sep">·</span> Enter registra <b>${escaparBotonera(titulo)}</b>
         ${n > 1 ? `<span class="sep">·</span> ${n} motivos, flechas para elegir` : ''}
         <span class="sep">·</span> Esc cancela`
      : `<span class="lupa" aria-hidden="true">⌕</span><b>${escaparBotonera(texto)}</b>
         <span class="sep">·</span> ningún motivo con ese nombre <span class="sep">·</span> Esc cancela`;
    cartel.classList.toggle('sin-resultado', !n);
  }

  function mover(paso) {
    if (!coincidencias.length) return;
    elegida = (elegida + paso + coincidencias.length) % coincidencias.length;
    marcar();
    clearTimeout(reloj);
    reloj = setTimeout(limpiar, 10000);
  }

  function tecla(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const destino = e.target instanceof Element ? e.target : null;
    if (destino && destino.closest('input, textarea, select, [contenteditable="true"]')) return false;
    // Con un diálogo o el juego abiertos, el teclado es de ellos.
    if (document.querySelector('dialog[open], .pacman')) return false;

    if (!texto) {
      // La búsqueda arranca con una letra o un número, nunca con un espacio
      // (que apretaría el botón que tenga el foco).
      if (e.key.length !== 1 || e.key === ' ') return false;
    }
    switch (e.key) {
      case 'Escape': limpiar(); return true;
      case 'Backspace': texto = texto.slice(0, -1); actualizar(); return true;
      case 'Enter': {
        const f = coincidencias[elegida];
        limpiar();
        if (f) alElegir(Number(f.dataset.motivo), f);
        return true;
      }
      case 'ArrowDown': case 'ArrowRight': mover(1); return true;
      case 'ArrowUp': case 'ArrowLeft': mover(-1); return true;
      default:
        if (e.key.length !== 1) return false;
        texto += e.key;
        actualizar();
        return true;
    }
  }

  return { tecla, limpiar, activo: () => !!texto };
}
