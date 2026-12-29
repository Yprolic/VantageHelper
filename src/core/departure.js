// Preview only the printed edge. No target card, title, image or map mutation
// until the active player has explicitly confirmed the same edge.
export class Departure {
  constructor(store, db) {
    this.store = store;
    this.db = db;
    this.clear();
  }

  clear() {
    this.pending = null;
    this.panel = false;
  }

  // A shared frontier may have been drawn from another visited origin.
  // Only the active player's printed exits authorize a click.
  directionFor(node) {
    const from = this.store.getActivePlayer()?.currentLocation;
    const exits = this.db.getLocationSafeSummary(from)?.exits;
    if (!exits || !node) return null;
    if (Number.isInteger(node.id) && node.id !== from) {
      return (
        Object.values(exits).find(
          (exit) => exit.availability === 'direct_adjacent' && exit.destination === node.id,
        )?.dir ?? null
      );
    }
    if (node.status === 'star_stub' && node.origin === from && node.id === `star:${from}:${node.dir}`) {
      return (
        Object.values(exits).find((exit) => exit.availability === 'storybook' && exit.short === node.dir)?.dir ??
        null
      );
    }
    return null;
  }

  preview(direction) {
    this.clear();
    const session = this.store.getActiveSession();
    if (session?.status !== 'active' || session?.ending) return null;
    const player = this.store.getActivePlayer();
    const from = player?.currentLocation;
    const exit = this.db.getLocationSafeSummary(from)?.exits[direction];
    if (exit?.availability !== 'direct_adjacent' || !Number.isInteger(exit.destination)) return null;
    this.pending = Object.freeze({
      from,
      direction,
      playerId: player.id,
      sessionId: session.id,
      destination: exit.destination,
      cost: 1,
    });
    return this.pending;
  }

  confirm() {
    const pending = this.pending;
    this.clear();
    if (!pending) return null;
    const player = this.store.getActivePlayer();
    const session = this.store.getActiveSession();
    if (
      session?.status !== 'active' ||
      session.ending ||
      session.id !== pending.sessionId ||
      player?.id !== pending.playerId ||
      player.currentLocation !== pending.from
    )
      return null;
    const exit = this.db.getLocationSafeSummary(pending.from)?.exits[pending.direction];
    if (
      exit?.availability !== 'direct_adjacent' ||
      exit.destination !== pending.destination ||
      !this.db.getLocation(exit.destination)
    )
      return null;
    return this.store.movePlayerTo(exit.destination, { reason: 'direct_move', dir: exit.short, cost: 1 });
  }
}
