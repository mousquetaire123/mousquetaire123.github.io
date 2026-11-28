'use strict';

// Embedded in the page head so the preload and the live controls share the same theme.
module.exports = function createEtherTheme() {
  const modeKey = 'ether-theme-mode';
  const positionKey = 'ether-solar-position';
  const modes = ['light', 'dark', 'system', 'solar'];
  const scheme = matchMedia('(prefers-color-scheme:dark)');
  function read(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function write(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {}
  }
  function storedPosition() {
    try {
      const value = JSON.parse(read(positionKey));
      const coords = value?.coords;
      if (Array.isArray(coords) && coords.length === 2 && coords.every(Number.isFinite) &&
        Math.abs(coords[0]) <= 90 && Math.abs(coords[1]) <= 180 && Number.isFinite(value.updatedAt)) return value;
    } catch {}
    return null;
  }
  // NOAA fractional-year equations. Compare solar elevation to the standard
  // sunrise/sunset threshold, using UTC and geographic longitude directly.
  function afterSunset(now, [latitude, longitude]) {
    const year = now.getUTCFullYear();
    const start = Date.UTC(year, 0, 1);
    const day = Math.floor((now.getTime() - start) / 86400000);
    const days = (Date.UTC(year + 1, 0, 1) - start) / 86400000;
    const minutes = now.getUTCHours() * 60 + now.getUTCMinutes() + now.getUTCSeconds() / 60;
    const g = 2 * Math.PI / days * (day + minutes / 1440 - .5);
    const {sin, cos} = Math;
    const equation = 229.18 * (.000075 + .001868 * cos(g) - .032077 * sin(g)
      - .014615 * cos(2 * g) - .040849 * sin(2 * g));
    const declination = .006918 - .399912 * cos(g) + .070257 * sin(g)
      - .006758 * cos(2 * g) + .000907 * sin(2 * g)
      - .002697 * cos(3 * g) + .00148 * sin(3 * g);
    const rad = Math.PI / 180;
    const hourAngle = ((minutes + equation + 4 * longitude) / 4 - 180) * rad;
    const lat = latitude * rad;
    const sinAltitude = sin(lat) * sin(declination) + cos(lat) * cos(declination) * cos(hourAngle);
    return sinAltitude < sin(-.833 * rad);
  }
  const savedMode = read(modeKey);
  const legacy = read('theme');
  let mode = modes.includes(savedMode) ? savedMode : (legacy === 'dark' || legacy === 'light' ? legacy : 'system');
  let position = storedPosition();
  return {
    get mode() { return mode; },
    get hasPosition() { return position !== null; },
    get needsPositionRefresh() { return !position || Date.now() - position.updatedAt > 30 * 60 * 1000; },
    setMode(value) {
      if (!modes.includes(value)) return;
      mode = value;
      write(modeKey, mode);
    },
    setPosition(coords) {
      position = coords ? {
        coords: [coords.latitude, coords.longitude].map(value => Math.round(value * 10) / 10),
        updatedAt: Date.now()
      } : null;
      write(positionKey, position && JSON.stringify(position));
    },
    apply(now = new Date()) {
      const dark = mode === 'dark' || (mode !== 'light' &&
        (mode === 'solar' && position ? afterSunset(now, position.coords) : scheme.matches));
      if (dark) document.documentElement.dataset.theme = 'dark';
      else delete document.documentElement.dataset.theme;
      // Keep the upstream theme's early initializer in sync with the effective color.
      const effective = dark ? 'dark' : 'light';
      if (read(modeKey) !== mode) write(modeKey, mode);
      if (read('theme') !== effective) write('theme', effective);
      return dark;
    }
  };
};
