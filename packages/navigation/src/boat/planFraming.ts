import type { LatLng } from '@atlas/core';

/**
 * When the map moves to show a whole boat plan. It is drawn point by point on a chart zoomed in
 * for it, and moving that chart at every point would take the next one away. So the plan is framed
 * when it is opened whole, and when a point was added from outside the view (a search hit), but
 * never for a point put down on the chart itself or dragged.
 */
export class BoatPlanFraming {
  private known: ReadonlySet<number> = new Set();

  /**
   * Whether to frame the plan as it stands now. Call it when the plan's line has been worked out,
   * and while there are too few points for one: a plan whose first point went unseen looks like one
   * opened whole.
   */
  shouldFrame(
    points: readonly { id: number; pos: LatLng }[],
    inView: (at: LatLng) => boolean,
  ): boolean {
    const added = points.filter((p) => !this.known.has(p.id));
    const opened = added.length === points.length;
    this.known = new Set(points.map((p) => p.id));
    if (points.length < 2) return false;
    return opened || added.some((p) => !inView(p.pos));
  }
}
