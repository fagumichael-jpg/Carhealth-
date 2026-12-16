import { settings } from '../data/store.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const ICON = {
  thumbUp: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 11v9H4v-9z"/><path d="M7 11l4-8a2 2 0 0 1 3 2l-1 5h6a2 2 0 0 1 2 2.3l-1.3 6.5A2 2 0 0 1 17.7 20H7"/></svg>',
  thumbDown: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 13V4H4v9z"/><path d="M7 13l4 8a2 2 0 0 0 3-2l-1-5h6a2 2 0 0 0 2-2.3l-1.3-6.5A2 2 0 0 0 17.7 4H7"/></svg>',
  back: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  search: '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  help: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7"/><path d="M12 17h.01"/></svg>',
  engine: (color) => `<svg width="50" height="50" viewBox="0 0 48 48" fill="none" stroke="${color}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" role="img" aria-label="Check engine light"><path d="M10 18h6l3-4h10v4h5l3 4h3v10h-3l-3 4H18l-4-4h-4z"/><path d="M4 22v8"/><path d="M4 26h6"/><path d="M22 14v-4h8"/></svg>`,
};

export const SYMBOL = { green: '✓', yellow: '!', red: '!', gray: '?' };
export const COLOR = { green: '#34C759', yellow: '#FFCC00', red: '#FF5A52', gray: '#A1A1AA' };
export const FG = { green: '#5EE07F', yellow: '#FFD84D', red: '#FF8A84', gray: '#D1D1D6' };

export const back = (to = '#/', label = to === '#/' ? 'Home' : 'Back') => `<a class="back" href="${to}">${ICON.back} ${label}</a>`;

// ---- units ----
const imperial = () => settings().units === 'imperial';
export const temp = (c, withUnit = true) => (c == null ? '–' : imperial() ? Math.round(c * 1.8 + 32) + (withUnit ? '°F' : '') : Math.round(c) + (withUnit ? '°C' : ''));
export const tempUnit = () => (imperial() ? '°F' : '°C');
export const toTemp = (c) => (imperial() ? c * 1.8 + 32 : c);
export const speed = (k) => (k == null ? '–' : imperial() ? Math.round(k * 0.6214) + ' mph' : Math.round(k) + ' km/h');
export const dist = (k) => (k == null ? '–' : imperial() ? Math.round(k * 0.6214).toLocaleString() + ' mi' : Math.round(k).toLocaleString() + ' km');
export const speedUnit = () => (imperial() ? 'mph' : 'km/h');
export const toSpeed = (k) => (imperial() ? k * 0.6214 : k);

// ---- dates ----
export const dayName = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export const timeName = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export function when(t) {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return 'today ' + timeName(t);
  if (d.toDateString() === y.toDateString()) return 'yesterday ' + timeName(t);
  return dayName(t) + ', ' + timeName(t);
}

// ---- charts ----
// Line chart with a shaded "normal" band. points: [{at, v}]
export function lineChart({ points, band, min, max, fmt = (v) => v.toFixed(1), label, unitLabel, from }) {
  const W = 352, H = 260, x0 = 48, x1 = 344, y0 = 16, y1 = 236;
  const start = from ?? (points[0] ? points[0].at : Date.now() - 42 * 86400000);
  const end = Date.now();
  const X = (t) => x0 + ((t - start) / Math.max(1, end - start)) * (x1 - x0);
  const Y = (v) => y1 - ((v - min) / (max - min)) * (y1 - y0);
  const pts = points.filter((p) => p.v != null && p.at >= start);
  const path = pts.map((p, i) => (i ? 'L' : 'M') + X(p.at).toFixed(1) + ' ' + Y(Math.max(min, Math.min(max, p.v))).toFixed(1)).join(' ');
  const last = pts[pts.length - 1];
  const out = last && band && (last.v < band.lo || last.v > band.hi);
  const weeks = Math.round((end - start) / (7 * 86400000));
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    ${band ? `<rect x="${x0}" y="${Y(Math.min(max, band.hi)).toFixed(1)}" width="${x1 - x0}" height="${(Y(Math.max(min, band.lo)) - Y(Math.min(max, band.hi))).toFixed(1)}" fill="#173D22"/>` : ''}
    <line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y0}" stroke="#2C2C2E"/>
    <line x1="${x0}" y1="${(y0 + y1) / 2}" x2="${x1}" y2="${(y0 + y1) / 2}" stroke="#2C2C2E"/>
    <line x1="${x0}" y1="${y1}" x2="${x1}" y2="${y1}" stroke="#8E8E93"/>
    <text x="${x0 - 6}" y="${y0 + 5}" text-anchor="end" font-size="13" fill="#C7C7CC">${fmt(max)}</text>
    <text x="${x0 - 6}" y="${(y0 + y1) / 2 + 5}" text-anchor="end" font-size="13" fill="#C7C7CC">${fmt((max + min) / 2)}</text>
    <text x="${x0 - 6}" y="${y1 + 5}" text-anchor="end" font-size="13" fill="#C7C7CC">${fmt(min)}</text>
    <path d="${path}" fill="none" stroke="#6CB4FF" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
    ${last ? `<circle cx="${X(last.at).toFixed(1)}" cy="${Y(Math.max(min, Math.min(max, last.v))).toFixed(1)}" r="7" fill="${out ? '#FF5A52' : '#34C759'}" stroke="#fff" stroke-width="2"/>` : ''}
    <text x="${x0}" y="256" font-size="13" fill="#C7C7CC">${weeks} weeks ago</text>
    <text x="${(x0 + x1) / 2}" y="256" text-anchor="middle" font-size="13" fill="#C7C7CC">${Math.round(weeks / 2)} weeks ago</text>
    <text x="${x1}" y="256" text-anchor="end" font-size="13" fill="#C7C7CC">Today</text>
  </svg>${legend(band, unitLabel, 'line')}</div>`;
}

// Bar chart. bars: [{label, v}]
export function barChart({ bars, band, min = 0, max, fmt = (v) => Math.round(v), label, unitLabel }) {
  const W = 352, H = 220, x0 = 40, x1 = 352, y0 = 16, y1 = 186;
  const Y = (v) => y1 - ((v - min) / (max - min)) * (y1 - y0);
  const slot = (x1 - x0) / Math.max(1, bars.length);
  const bw = Math.min(34, slot * 0.6);
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    ${band ? `<rect x="${x0}" y="${Y(Math.min(max, band.hi)).toFixed(1)}" width="${x1 - x0}" height="${(Y(Math.max(min, band.lo)) - Y(Math.min(max, band.hi))).toFixed(1)}" fill="#173D22"/>` : ''}
    <line x1="${x0}" y1="${y1}" x2="${x1}" y2="${y1}" stroke="#8E8E93"/>
    <text x="${x0 - 6}" y="${y1 + 5}" text-anchor="end" font-size="13" fill="#C7C7CC">${fmt(min)}</text>
    <text x="${x0 - 6}" y="${(y0 + y1) / 2 + 5}" text-anchor="end" font-size="13" fill="#C7C7CC">${fmt((min + max) / 2)}</text>
    <text x="${x0 - 6}" y="${y0 + 5}" text-anchor="end" font-size="13" fill="#C7C7CC">${fmt(max)}</text>
    ${bars
      .map((b, i) => {
        const cx = x0 + slot * i + slot / 2;
        const v = b.v == null ? null : Math.max(min, Math.min(max, b.v));
        const h = v == null ? 0 : Math.max(2, y1 - Y(v));
        return `${v == null ? '' : `<rect x="${(cx - bw / 2).toFixed(1)}" y="${(y1 - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${b.color || '#6CB4FF'}"/>`}
        <text x="${cx.toFixed(1)}" y="208" text-anchor="middle" font-size="13" fill="#C7C7CC">${esc(b.label)}</text>`;
      })
      .join('')}
  </svg>${legend(band, unitLabel, 'bar')}</div>`;
}

function legend(band, unitLabel, kind) {
  return `<div class="legend">${band ? '<span><span style="width:20px;height:14px;background:#173D22;border:1px solid #34C759"></span>Normal for this car</span>' : ''}<span><span style="width:${kind === 'bar' ? 14 : 20}px;height:${kind === 'bar' ? 14 : 4}px;background:#6CB4FF"></span>${esc(unitLabel)}</span></div>`;
}

// ---- top view of the car, with a circle on the part ----
export function carMap(fix) {
  const s = fix.spot || {};
  const hose = !!fix.hose;
  return `<div class="map"><svg viewBox="0 0 320 420" role="img" aria-label="${esc('Car seen from above. ' + fix.where)}">
    <text x="160" y="14" text-anchor="middle" font-size="14" font-weight="700" fill="#C7C7CC">FRONT</text>
    <text x="40" y="215" text-anchor="middle" font-size="13" fill="#C7C7CC" transform="rotate(-90 40 215)">Driver side</text>
    <text x="280" y="215" text-anchor="middle" font-size="13" fill="#C7C7CC" transform="rotate(90 280 215)">Passenger side</text>
    <rect x="72" y="62" width="20" height="52" rx="6" fill="#3A3A3C"/><rect x="228" y="62" width="20" height="52" rx="6" fill="#3A3A3C"/>
    <rect x="72" y="300" width="20" height="52" rx="6" fill="#3A3A3C"/><rect x="228" y="300" width="20" height="52" rx="6" fill="#3A3A3C"/>
    <rect x="90" y="22" width="140" height="378" rx="48" fill="#1C1C1E" stroke="#D1D1D6" stroke-width="3"/>
    <path d="M98 130 H222" stroke="#8E8E93" stroke-width="2"/>
    <path d="M104 140 L216 140 L206 175 L114 175 Z" fill="#2C2C2E" stroke="#8E8E93" stroke-width="2"/>
    <path d="M114 300 L206 300 L214 325 L106 325 Z" fill="#2C2C2E" stroke="#8E8E93" stroke-width="2"/>
    <rect x="122" y="44" width="76" height="72" rx="8" fill="none" stroke="#C7C7CC" stroke-width="2" stroke-dasharray="6 4"/>
    <text x="160" y="84" text-anchor="middle" font-size="14" fill="#C7C7CC">Engine</text>
    <rect x="118" y="250" width="84" height="44" rx="8" fill="none" stroke="#C7C7CC" stroke-width="2" stroke-dasharray="6 4"/>
    <text x="160" y="270" text-anchor="middle" font-size="13" fill="#C7C7CC">Gas tank</text>
    <text x="160" y="286" text-anchor="middle" font-size="12" fill="#C7C7CC">(under car)</text>
    <path d="M160 250 V116" stroke="${hose ? '#FFCC00' : '#8E8E93'}" stroke-width="${hose ? 5 : 2}" stroke-dasharray="8 5" fill="none"/>
    <rect x="140" y="345" width="40" height="26" rx="6" fill="none" stroke="#C7C7CC" stroke-width="2" stroke-dasharray="6 4"/>
    <circle cx="232" cy="322" r="7" fill="#8E8E93"/>
    ${s.r ? `<circle cx="${s.cx}" cy="${s.cy}" r="${s.r}" fill="none" stroke="#FFCC00" stroke-width="5"/>` : ''}
  </svg>
  <div style="font-size:18px;line-height:1.4;padding:0 10px;text-align:center"><b class="fg-yellow">${esc(fix.where)}</b></div>
  <div class="small muted" style="padding:0 10px;text-align:center">Seen from above. Dashed lines are under the hood or under the car. Location is approximate.</div></div>`;
}
