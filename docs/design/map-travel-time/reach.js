/* Travel time along main roads: a shortest-path search from one spot to every junction.
   Speeds are fixed estimates for a busy day, not live traffic. */
class Reach {
  static KMH = { bike: [40, 27, 24, 21, 18], auto: [36, 23, 20, 18, 15], walk: [4.8, 4.8, 4.8, 4.8, 4.8] }; // motorway, trunk, primary, secondary, tertiary
  static LANE = { bike: 13, auto: 11, walk: 4.5 }; // the last stretch on small streets

  constructor(rows) { // row: from, to, class, one-way, metres, then the line as steps of 0.00001 degrees from 78 E, 17 N
    let n = 0; for (const r of rows) n = Math.max(n, r[0] + 1, r[1] + 1);
    this.n = n; this.lng = new Float64Array(n); this.lat = new Float64Array(n); this.out = Array.from({ length: n }, () => []);
    this.edges = rows.map((r, i) => {
      const line = []; let x = 0, y = 0;
      for (let k = 5; k < r.length; k += 2) { x += r[k]; y += r[k + 1]; line.push([78 + x / 1e5, 17 + y / 1e5]); }
      const [a, b] = r, end = line[line.length - 1];
      [this.lng[a], this.lat[a]] = line[0]; [this.lng[b], this.lat[b]] = end;
      this.out[a].push(i); this.out[b].push(i);
      return { a, b, c: r[2], one: r[3], m: r[4], line };
    });
  }

  metres(lat1, lng1, lat2, lng2) { const x = (lng1 - lng2) * 106200, y = (lat1 - lat2) * 110650; return Math.sqrt(x * x + y * y); }

  near(lat, lng, want = 4) {
    const best = [];
    for (let i = 0; i < this.n; i++) {
      const d = this.metres(lat, lng, this.lat[i], this.lng[i]);
      if (best.length < want || d < best[best.length - 1][1]) { best.push([i, d]); best.sort((p, q) => p[1] - q[1]); if (best.length > want) best.pop(); }
    }
    return best;
  }

  /* toYou: work out the trip from everywhere to the spot (a helper coming), not from the spot outwards (you going). */
  from(lat, lng, ride, toYou) {
    const time = this.time = new Float64Array(this.n).fill(Infinity), prev = this.prev = new Int32Array(this.n).fill(-1);
    const speed = Reach.KMH[ride].map(v => v / 3.6), lane = Reach.LANE[ride] / 3.6, heap = [];
    this.start = { lat, lng }; this.lane = lane;
    const push = (t, i) => { let k = heap.push([t, i]) - 1; while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= t) break; heap[k] = heap[p]; k = p; } heap[k] = [t, i]; };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { let k = 0; for (;;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= last[0]) break; heap[k] = heap[c]; k = c; } heap[k] = last; } return top; };
    for (const [i, d] of this.near(lat, lng, 5)) { time[i] = d * 1.25 / lane; push(time[i], i); }
    while (heap.length) {
      const [t, i] = pop(); if (t > time[i]) continue; if (t > 2700) break;
      for (const k of this.out[i]) {
        const e = this.edges[k], ahead = e.a === i, j = ahead ? e.b : e.a;
        if (ride !== 'walk' && e.one && (ahead ? 1 : -1) * (toYou ? -1 : 1) !== e.one) continue;
        const v = t + e.m / speed[e.c] + 2; if (v < time[j]) { time[j] = v; prev[j] = k; push(v, j); }
      }
    }
    return this;
  }

  /* Minutes to a spot. near is the spot's closest junctions, worked out once. */
  to(near) { let best = Infinity, at = -1; for (const [i, d] of near) { const t = this.time[i] + d * 1.25 / this.lane; if (t < best) { best = t; at = i; } } return { min: best / 60, at }; }

  path(at) { // the road line from the spot to a junction
    const parts = []; let i = at;
    while (this.prev[i] >= 0) { const e = this.edges[this.prev[i]], ends = e.b === i; parts.push(ends ? e.line : [...e.line].reverse()); i = ends ? e.a : e.b; }
    return [[this.start.lng, this.start.lat], ...parts.reverse().flat()];
  }
}
