// Gestes tactiles : balayage des habitudes et « tirer pour actualiser ».

const EASE = 'cubic-bezier(.2,.8,.2,1)';
export const ACTIONS_W = 168; // largeur des boutons révélés à gauche (Modifier / Supprimer)

/**
 * Balayage horizontal d'une habitude :
 *  - vers la droite au-delà du seuil -> onComplete(id)
 *  - vers la gauche -> révèle les boutons d'action (restent ouverts)
 */
export function enableSwipe(list, { onComplete, haptic }) {
  let open = null; // élément <li> dont les actions sont visibles
  let drag = null;
  let suppressClick = false;

  const rowOf = (li) => li.querySelector('.habit');

  function setOffset(li, x, animate) {
    const row = rowOf(li);
    row.style.transition = animate ? `transform .38s ${EASE}` : 'none';
    row.style.transform = x ? `translateX(${x}px)` : '';
    if (x > 0) { li.classList.add('dir-right'); li.classList.remove('dir-left'); }
    else if (x < 0) { li.classList.add('dir-left'); li.classList.remove('dir-right'); }
    else if (animate) {
      // on garde le fond visible pendant le retour, puis on le retire
      setTimeout(() => { if (!row.style.transform) li.classList.remove('dir-left', 'dir-right'); }, 380);
    } else li.classList.remove('dir-left', 'dir-right');
  }

  function close(li = open) {
    if (!li) return;
    if (li.isConnected) setOffset(li, 0, true);
    if (li === open) open = null;
  }

  list.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (open && !open.isConnected) open = null;
    const li = e.target.closest('.habit-item');
    if (!li || e.target.closest('.swipe-actions')) return;
    if (open && open !== li) close(open);
    drag = {
      li, id: e.pointerId,
      x0: e.clientX, y0: e.clientY,
      base: li === open ? -ACTIONS_W : 0,
      x: 0, active: false, armed: false,
      width: li.offsetWidth,
      done: li.classList.contains('done'),
    };
  });

  list.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;

    if (!drag.active) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; } // défilement vertical
      if (Math.abs(dx) < 10) return;
      drag.active = true;
      rowOf(drag.li).setPointerCapture?.(e.pointerId);
      drag.li.classList.add('dragging');
    }

    let x = drag.base + dx;
    if (x > 0) {
      // déjà terminée : forte résistance, ne s'arme jamais
      x = drag.done ? x * 0.25 : Math.min(x, drag.width * 0.8);
    } else if (x < -ACTIONS_W) {
      x = -ACTIONS_W + (x + ACTIONS_W) * 0.25; // effet élastique
    }
    drag.x = x;

    const threshold = Math.min(130, drag.width * 0.35);
    const armed = !drag.done && x >= threshold;
    if (armed !== drag.armed) {
      drag.armed = armed;
      drag.li.classList.toggle('armed', armed);
      if (armed) haptic(8);
    }
    setOffset(drag.li, x, false);
  });

  function end(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.active) return;
    d.li.classList.remove('dragging', 'armed');
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 60);

    if (!cancelled && d.armed) {
      setOffset(d.li, 0, true);
      onComplete(d.li.dataset.id);
    } else if (!cancelled && d.x < -ACTIONS_W / 2) {
      setOffset(d.li, -ACTIONS_W, true);
      open = d.li;
    } else {
      close(d.li);
    }
  }
  list.addEventListener('pointerup', (e) => end(e, false));
  list.addEventListener('pointercancel', (e) => end(e, true));

  // Empêche le « clic » qui suit un balayage ; un toucher sur une ligne ouverte la referme.
  list.addEventListener('click', (e) => {
    if (suppressClick) { e.stopPropagation(); e.preventDefault(); return; }
    if (open && open.contains(e.target) && !e.target.closest('.swipe-actions')) {
      e.stopPropagation();
      close();
    }
  }, true);

  // Toucher ailleurs referme les actions
  document.addEventListener('pointerdown', (e) => {
    if (open && !open.contains(e.target)) close();
  });

  return { close: () => close() };
}

/**
 * Tirer vers le bas en haut de l'écran pour actualiser.
 */
export function enablePullToRefresh({ area, content, indicator, onRefresh, haptic, canStart }) {
  const TRIGGER = 72;
  const MAX = 120;
  const REST = 58; // position pendant le chargement
  let startX = 0, startY = null, pulling = false, dist = 0, armed = false, busy = false;

  function apply(d, animate) {
    const t = animate ? `transform .4s ${EASE}, opacity .3s` : 'none';
    content.style.transition = t;
    indicator.style.transition = t;
    content.style.transform = d ? `translateY(${d}px)` : '';
    indicator.style.transform = `translate(-50%, ${d - 46}px)`;
    indicator.style.opacity = String(Math.min(1, d / TRIGGER));
    indicator.querySelector('svg').style.transform = busy ? '' : `rotate(${d * 3.2}deg)`;
  }

  area.addEventListener('touchstart', (e) => {
    if (busy || e.touches.length > 1 || window.scrollY > 1 || !canStart()) { startY = null; return; }
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    pulling = false;
  }, { passive: true });

  area.addEventListener('touchmove', (e) => {
    if (startY === null) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (!pulling) {
      if (dy > 10 && dy > Math.abs(dx) * 1.3 && window.scrollY <= 1) pulling = true;
      else if (Math.abs(dx) > 10 || dy < -10) { startY = null; return; }
      else return;
    }
    if (e.cancelable) e.preventDefault();
    dist = Math.min(MAX, (dy - 10) * 0.5);
    const nowArmed = dist >= TRIGGER;
    if (nowArmed !== armed) {
      armed = nowArmed;
      indicator.classList.toggle('armed', armed);
      if (armed) haptic(6);
    }
    apply(dist, false);
  }, { passive: false });

  async function release() {
    if (startY === null || !pulling) { startY = null; return; }
    startY = null;
    pulling = false;
    indicator.classList.remove('armed');
    if (!armed) { apply(0, true); return; }
    armed = false;
    busy = true;
    indicator.classList.add('spinning');
    apply(REST, true);
    try {
      await Promise.all([onRefresh(), new Promise((r) => setTimeout(r, 650))]);
    } finally {
      indicator.classList.remove('spinning');
      indicator.classList.add('done');
      await new Promise((r) => setTimeout(r, 280));
      busy = false;
      apply(0, true);
      setTimeout(() => indicator.classList.remove('done'), 400);
    }
  }
  area.addEventListener('touchend', release);
  area.addEventListener('touchcancel', release);
}
