import { formatLocNumber } from '../core/dataStore.js';

// Transient presentation state, separate from exploration and persistent saves.
export class CardState {
  constructor(storage = null) {
    this.storage = storage;
  }
  collapsed = new WeakSet();
  setCollapsed(flag) {
    if (flag) this.collapsed.add(this.player);
    else this.collapsed.delete(this.player);
    const key = 'vantage-card-folded:' + this.player.id;
    if (flag) this.storage?.setItem(key, 'yes');
    else this.storage?.removeItem(key);
  }
  expanded = null;
  current = null;
  lastArrival = null;
  sync(player, known) {
    if (player !== this.player || this.current !== player?.currentLocation || !known(this.expanded))
      this.expanded = null;
    if (player && player !== this.player && this.storage?.getItem('vantage-card-folded:' + player.id) === 'yes')
      this.collapsed.add(player);
    this.player = player;
    this.current = known(player?.currentLocation) ? player.currentLocation : null;
  }
  arrive(event, known) {
    if (
      !event ||
      event.id === this.lastArrival ||
      event.type !== 'move' ||
      event.playerId !== this.player?.id ||
      event.toLocId !== this.current ||
      event.fromLocId === this.current ||
      !known(this.current)
    )
      return;
    this.lastArrival = event.id;
    this.setCollapsed(false);
    this.expanded = this.current;
  }
  open(id, known) {
    if (known(id)) this.expanded = id;
  }
  close() {
    this.expanded = null;
  }
  toggle() {
    if (!this.current) return;
    this.setCollapsed(!this.collapsed.has(this.player));
  }
  get mode() {
    if (this.expanded) return 'large';
    if (!this.current) return 'hidden';
    return this.collapsed.has(this.player) ? 'compact' : 'small';
  }
}

export class LocationCard {
  state = new CardState(sessionStorage);
  constructor(safe) {
    this.safe = safe;
    this.known = (id) => Number.isInteger(id) && id >= 8 && Boolean(safe(id));
    this.el = document.querySelector('#location-card');
    this.shade = document.querySelector('#card-shade');
    this.art = this.el.querySelector('.location-art');
    this.shade.onclick = () => this.close();
    this.el.onclick = (e) => {
      const action = e.target.closest('button')?.dataset.card;
      if (action === 'close') this.close();
      if (action === 'expand') this.open(this.state.current);
      if (action === 'toggle') {
        this.state.toggle();
        this.render();
      }
    };
    const aside = document.querySelector('aside');
    // The second click of an arrival double-click can land on a newly
    // rendered control. Ignore that click, but let the first real action run.
    for (const event of ['mousedown', 'click'])
      aside.addEventListener(
        event,
        (e) => {
          if (this.state.expanded && e.detail > 1) {
            e.preventDefault();
            e.stopImmediatePropagation();
          } else this.close();
        },
        true,
      );
    for (const event of ['focusin', 'wheel'])
      aside.addEventListener(event, () => this.close(), { capture: true, passive: true });
  }
  sync(player, event) {
    this.state.sync(player, this.known);
    this.state.arrive(event, this.known);
    this.render();
  }
  open(id) {
    this.state.open(id, this.known);
    this.render();
  }
  close() {
    if (!this.state.expanded) return;
    this.state.close();
    this.render(true);
  }
  render(shrink = false) {
    const { mode, current, expanded } = this.state;
    const id = expanded || current;
    const card = this.safe(id);
    const el = this.el;
    const before = shrink && el.getBoundingClientRect();
    if (el.dataset.size !== mode || this.imageId !== id) el.getAnimations().forEach((a) => a.cancel());
    el.hidden = !card;
    this.shade.hidden = mode !== 'large';
    el.dataset.size = mode;
    el.querySelector('.card-number').textContent = card ? formatLocNumber(id) : '';
    const toggle = el.querySelector('[data-card=toggle]');
    toggle.textContent = mode === 'compact' ? '▴' : '▾';
    toggle.setAttribute('aria-label', mode === 'compact' ? '展开地点小窗' : '折叠地点小窗');
    if (this.imageId !== id || !card) {
      this.imageId = id;
      // A replacement element isolates late load/error events from the new card.
      this.art.replaceChildren();
      if (card) {
        const image = new Image();
        image.alt = '地点牌原图';
        image.onerror = () => {
          if (image.parentNode === this.art) this.art.textContent = '原图暂不可用，请检查本地资源';
        };
        image.src = '/tts_pack/' + card.image;
        this.art.append(image);
      }
    }
    if (before && card && mode === 'small' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const after = el.getBoundingClientRect();
      el.animate(
        [
          {
            transform: `translate(${before.left - after.left}px,${before.top - after.top}px) scale(${before.width / after.width})`,
          },
          { transform: 'none' },
        ],
        { duration: 295, easing: 'cubic-bezier(.2,.72,.22,1)' },
      );
    }
  }
}
