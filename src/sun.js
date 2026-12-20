// 太陽の位置（方位と高度）。天文年鑑の略算式で、誤差は 0.1度ほど。
const RAD = Math.PI / 180;
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// 1〜365 の通し日 → [月, 日]（平年）
export function dayToMD(n) {
  let m = 0, d = Math.max(1, Math.min(365, Math.round(n)));
  while (d > DAYS[m]) { d -= DAYS[m]; m++; }
  return [m + 1, d];
}
export function mdToDay(m, d) { let n = d; for (let i = 0; i < m - 1; i++) n += DAYS[i]; return n; }

/**
 * @param lat 緯度, lon 経度（度）, day 通し日, minutes その土地の標準時での 0時からの分, tz 標準時の時差（日本は 9）
 * @returns { alt 高度（度）, az 方位（度。北=0、東=90、南=180、西=270） }
 */
export function sunPosition(lat, lon, day, minutes, tz = 9, year = 2027) {
  const [m, d] = dayToMD(day);
  const jd = Date.UTC(year, m - 1, d, 0, 0, 0) / 86400000 + 2440587.5 + (minutes - tz * 60) / 1440;
  const n = jd - 2451545.0;
  const L = (280.460 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * RAD;
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 0.0000004 * n) * RAD;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const H = (gmst * 15 + lon) * RAD - ra;
  const p = lat * RAD;
  const alt = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(H));
  return { alt: alt / RAD, az: ((az / RAD) % 360 + 360) % 360 };
}

// その日の 日の出・南中・日の入り（分）。大気差を含めて高度 -0.833度で判定
export function sunTimes(lat, lon, day, tz = 9) {
  let rise = null, set = null, noon = 0, best = -99;
  let prev = sunPosition(lat, lon, day, 0, tz).alt;
  for (let t = 1; t <= 1440; t++) {
    const a = sunPosition(lat, lon, day, t, tz).alt;
    if (prev < -0.833 && a >= -0.833 && rise == null) rise = t;
    if (prev >= -0.833 && a < -0.833) set = t;
    if (a > best) { best = a; noon = t; }
    prev = a;
  }
  return { rise, set, noon, maxAlt: best };
}

const DIRS = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
export const azName = (az) => DIRS[Math.round(az / 22.5) % 16];
export const hhmm = (min) => `${Math.floor(min / 60)}:${String(Math.round(min) % 60).padStart(2, '0')}`;
