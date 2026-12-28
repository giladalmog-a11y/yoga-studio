// Lucide icons (ISC licence), as used by the site design.
const P = {
  logo: ['<path transform="scale(.375)" d="M45 58C32.36 53.81 15 53.86 15 41.86C15 32.38 26.11 30.27 32 28C40.79 24.61 42.6 19.09 42.6 15.5C42.6 9.65 37.8 5 32 5C26.2 5 21.4 9.65 21.4 15.5C21.4 19.09 23.21 24.61 32 28C37.89 30.27 49 32.38 49 41.86C49 53.86 31.64 53.81 19 58"/>', 4.2], // the studio's own mark (docs/brand), not Lucide
  shirt: ['<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>'],
  lock: ['<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'],
  level: ['<path d="M5 20v-4"/><path d="M12 20V10"/><path d="M19 20V4"/>'],
  wifiOff: ['<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>'],
  arrowUpLeft: ['<path d="M7 17V7h10"/><path d="M17 17 7 7"/>'],
  arrowLeft: ['<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>'],
  mapPin: ['<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>'],
  sun: ['<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>'],
  chevronRight: ['<path d="m9 18 6-6-6-6"/>'],
  chevronLeft: ['<path d="m15 18-6-6 6-6"/>'],
  bell: ['<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>'],
  clock: ['<circle cx="12" cy="12" r="10"/><path d="M12 6v6h4"/>'],
  users: ['<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>'],
  heart: ['<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/>'],
  sparkles: ['<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>', 1.4],
  check: ['<path d="M20 6 9 17l-5-5"/>'],
  x: ['<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'],
  calendar: ['<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>'],
};

/** Inline SVG for an icon at the given pixel size. */
export const icon = (name, size = 16) => {
  const [d, sw = 2] = P[name];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
};
