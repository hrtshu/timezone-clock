const params = new URLSearchParams(window.location.search);
const offsetParam = params.get("offset");
const secondaryOffsetParam = params.get("suboffset");
const untilParam = params.get("until");
const eventNameParam = params.get("event");
const weatherParam = params.get("weather");
const weatherLocationParam = params.get("wloc");
const locationNameParam = params.get("loc");

// 時刻の基準は +09:00 固定（ブラウザのローカルタイムゾーンは使わない）。
// 時計は名前付きタイムゾーンではなく、このベースに対する相対オフセットで
// 表現する。名前付きゾーンを捨てる帰結として、DST（夏時間）の概念は無い。
// 内部では UTC エポックに絶対オフセット（分）を加えた shifted Date を
// UTC getter で読むことで、日付・曜日・日付境界をそのまま扱う。
const BASE_OFFSET_MINUTES = 9 * 60;
const MIN_ABSOLUTE_OFFSET_MINUTES = -12 * 60;
const MAX_ABSOLUTE_OFFSET_MINUTES = 14 * 60;

// 相対オフセット文字列を分に変換する。受理形式は次の2つ:
// - 小数時間: "+1.5" / "-0.5" / "1.5"（符号なしは正として扱う）
// - ±HH:MM: "+01:30" / "-00:30"（符号なしも正として扱う）
// 変換できない場合は null を返す。
// 注意: URL 中の生の "+" は URLSearchParams では空白として解釈されるため、
// 先頭の空白は trim で落ち、符号なし（＝正）として扱われて結果は一致する。
function parseRelativeOffsetMinutes(value) {
  if (value === null || value === undefined) {
    return null;
  }
  const text = String(value).trim();
  if (!text) {
    return null;
  }

  const colonMatch = text.match(/^([+-]?)(\d{1,2}):(\d{2})$/);
  if (colonMatch) {
    const minutes = Number(colonMatch[3]);
    if (minutes > 59) {
      return null;
    }
    const total = Number(colonMatch[2]) * 60 + minutes;
    return colonMatch[1] === "-" ? -total : total;
  }

  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) {
    return null;
  }
  const minutes = Number(text) * 60;
  if (
    !Number.isFinite(minutes) ||
    Math.abs(minutes - Math.round(minutes)) > 1e-9
  ) {
    return null;
  }
  return Math.round(minutes);
}

function isAbsoluteOffsetInRange(absoluteMinutes) {
  return (
    absoluteMinutes >= MIN_ABSOLUTE_OFFSET_MINUTES &&
    absoluteMinutes <= MAX_ABSOLUTE_OFFSET_MINUTES
  );
}

// 主時計: 未指定・不正値・範囲外はベース（相対0）にフォールバックする。
function resolvePrimaryOffset() {
  const relativeMinutes = parseRelativeOffsetMinutes(offsetParam);
  if (relativeMinutes !== null) {
    const absoluteMinutes = BASE_OFFSET_MINUTES + relativeMinutes;
    if (isAbsoluteOffsetInRange(absoluteMinutes)) {
      return { relativeMinutes, absoluteMinutes };
    }
  }
  return { relativeMinutes: 0, absoluteMinutes: BASE_OFFSET_MINUTES };
}

// サブ時計: 未指定・不正値・範囲外は表示しない（null）。
function resolveSecondaryOffset() {
  if (secondaryOffsetParam === null) {
    return null;
  }
  const relativeMinutes = parseRelativeOffsetMinutes(secondaryOffsetParam);
  if (relativeMinutes === null) {
    return null;
  }
  const absoluteMinutes = BASE_OFFSET_MINUTES + relativeMinutes;
  if (!isAbsoluteOffsetInRange(absoluteMinutes)) {
    return null;
  }
  return { relativeMinutes, absoluteMinutes };
}

// 絶対オフセットの表示: "+09:00" / "+10:30" / "-05:00"
function formatOffsetMinutes(absoluteMinutes) {
  const sign = absoluteMinutes < 0 ? "-" : "+";
  const total = Math.abs(absoluteMinutes);
  const hours = String(Math.floor(total / 60)).padStart(2, "0");
  const minutes = String(total % 60).padStart(2, "0");
  return `${sign}${hours}:${minutes}`;
}

// ラベル表示はベース（+09:00）との相対オフセットだけを、短い小数形式で出す。
// 絶対オフセットは表示しない。±HH:MM 形式で受け付けた場合も小数に正規化する。
// 例: 相対 +90分 -> "+1.5" / 相対 +75分 -> "+1.25" / 相対 0分 -> "+0"
// 小数で割り切れない分単位は小数第4位までに丸める（表示専用の正規化）。
function formatRelativeOffsetMinutes(relativeMinutes) {
  const sign = relativeMinutes < 0 ? "-" : "+";
  const hours = Math.abs(relativeMinutes) / 60;
  const body = String(parseFloat(hours.toFixed(4)));
  return `${sign}${body}`;
}

function formatOffsetLabel(offset) {
  return formatRelativeOffsetMinutes(offset.relativeMinutes);
}

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// UTCエポックに絶対オフセットを加えた時刻の年月日・時分秒・曜日を返す。
function getShiftedParts(date, absoluteMinutes) {
  const shifted = new Date(date.getTime() + absoluteMinutes * 60000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    weekday: WEEKDAY_NAMES[shifted.getUTCDay()],
  };
}

function getDateWithOffset(date, absoluteMinutes) {
  const parts = getShiftedParts(date, absoluteMinutes);
  return { year: parts.year, month: parts.month, day: parts.day };
}

// 指定した絶対オフセットでの壁時計時刻を表す Date（UTCエポック）を返す。
function createDateWithOffset(values, absoluteMinutes) {
  return new Date(
    Date.UTC(
      values.year,
      values.month - 1,
      values.day,
      values.hour,
      values.minute,
      values.second,
    ) -
      absoluteMinutes * 60000,
  );
}

function parseUntil(value, primaryAbsoluteMinutes) {
  if (!value) {
    return null;
  }

  const input = value.trim();

  // 時刻だけ＋オフセット（例: 01:00:00+10:30）は、そのオフセットでの
  // 次回のその時刻として解釈する（日付付きのISO形式とは別扱い）。
  const timeWithOffsetMatch = input.match(
    /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(Z|[+-]\d{2}:?\d{2})$/i,
  );
  if (timeWithOffsetMatch) {
    const hour = Number(timeWithOffsetMatch[1]);
    const minute = Number(timeWithOffsetMatch[2]);
    const second = Number(timeWithOffsetMatch[3] || 0);
    if (hour > 23 || minute > 59 || second > 59) {
      return null;
    }
    const offsetToken = timeWithOffsetMatch[4].toUpperCase();
    let offsetMinutes = 0;
    if (offsetToken !== "Z") {
      const sign = offsetToken.startsWith("-") ? -1 : 1;
      const digits = offsetToken.slice(1).replace(":", "");
      offsetMinutes =
        sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
    }
    const offsetMs = offsetMinutes * 60000;
    const currentTime = new Date();
    const shifted = new Date(currentTime.getTime() + offsetMs);
    let candidateMs =
      Date.UTC(
        shifted.getUTCFullYear(),
        shifted.getUTCMonth(),
        shifted.getUTCDate(),
        hour,
        minute,
        second,
      ) - offsetMs;
    if (candidateMs <= currentTime.getTime()) {
      candidateMs += 24 * 60 * 60 * 1000;
    }
    return new Date(candidateMs);
  }

  const explicitOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(input);
  if (explicitOffset) {
    const parsed = new Date(input);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  // 末尾のタイムゾーン名指定（例: "2026-12-31 08:30 Asia/Tokyo"）は廃止。
  // オフセット省略時は主時計の絶対オフセットで解釈し、ゾーン名が付いた
  // 文字列は下記の形式に一致しないため解釈できない（null）ものとして扱う。
  const text = input
    .replace(/年/g, "-")
    .replace(/月/g, "-")
    .replace(/日/g, "")
    .replace(/時/g, ":")
    .replace(/分/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const dateTimeMatch = text.match(
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?)?$/,
  );
  const timeOnlyMatch = text.match(/^(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?$/);
  const now = new Date();
  let values;

  if (dateTimeMatch) {
    values = {
      year: Number(dateTimeMatch[1]),
      month: Number(dateTimeMatch[2]),
      day: Number(dateTimeMatch[3]),
      hour: Number(dateTimeMatch[4] || 0),
      minute: Number(dateTimeMatch[5] || 0),
      second: Number(dateTimeMatch[6] || 0),
    };
  } else if (timeOnlyMatch) {
    values = {
      ...getDateWithOffset(now, primaryAbsoluteMinutes),
      hour: Number(timeOnlyMatch[1]),
      minute: Number(timeOnlyMatch[2] || 0),
      second: Number(timeOnlyMatch[3] || 0),
    };
  } else {
    return null;
  }

  const parsed = createDateWithOffset(values, primaryAbsoluteMinutes);
  if (timeOnlyMatch && parsed <= now) {
    const nextDay = new Date(
      Date.UTC(values.year, values.month - 1, values.day + 1),
    );
    values.year = nextDay.getUTCFullYear();
    values.month = nextDay.getUTCMonth() + 1;
    values.day = nextDay.getUTCDate();
    return createDateWithOffset(values, primaryAbsoluteMinutes);
  }

  return parsed;
}

function formatDuration(milliseconds) {
  const sign = milliseconds < 0 ? "-" : "";
  let minutes = Math.floor(Math.abs(milliseconds) / 60000);
  const days = Math.floor(minutes / 1440);
  minutes %= 1440;
  const hours = Math.floor(minutes / 60);
  minutes %= 60;

  const dayText = days > 0 ? `${days}d ` : "";
  return `${sign}${dayText}${hours}:${String(minutes).padStart(2, "0")}`;
}

function formatTimeFromParts(parts) {
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

function formatDateFromParts(parts, includeYear) {
  const yearText = includeYear ? `${parts.year}.` : "";
  return `${yearText}${parts.month}.${parts.day} (${parts.weekday})`;
}

function formatTargetDate(now, target, absoluteMinutes) {
  const nowParts = getShiftedParts(now, absoluteMinutes);
  const targetParts = getShiftedParts(target, absoluteMinutes);
  const sameYear = nowParts.year === targetParts.year;
  const sameMonth = sameYear && nowParts.month === targetParts.month;
  const sameDay = sameMonth && nowParts.day === targetParts.day;

  if (sameDay) {
    return formatTimeFromParts(targetParts);
  }

  return `${formatDateFromParts(targetParts, !sameYear)} ${formatTimeFromParts(targetParts)}`;
}

function dateKeyFromParts(parts) {
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const primaryOffset = resolvePrimaryOffset();
const secondaryOffset = resolveSecondaryOffset();
const targetDate = parseUntil(untilParam, primaryOffset.absoluteMinutes);
const clockEl = document.getElementById("clock");
const secondaryClockEl = document.getElementById("secondary-clock");
const secondaryDateEl = document.getElementById("secondary-date");
const secondaryTimeEl = document.getElementById("secondary-time");
const secondaryOffsetEl = document.getElementById("secondary-offset");
const labelEl = document.getElementById("timezone-label");
const dateLabelEl = document.getElementById("date-label");
const offsetLabelEl = document.getElementById("offset-label");
const offsetSideLabelEl = document.getElementById("offset-side-label");
const countdownEl = document.getElementById("countdown");
const countdownDurationEl = document.getElementById("countdown-duration");
const countdownLeftEl = document.getElementById("countdown-left");
const countdownTargetEl = document.getElementById("countdown-target");
const weatherEl = document.getElementById("weather");
const weatherIconEl = document.getElementById("weather-icon");
const weatherTempEl = document.getElementById("weather-temp");
const weatherLocationEl = document.getElementById("weather-location");
const subRowEl = document.getElementById("sub-row");

// 天気とサブ時計の両方が非表示なら、包む行自体も消して空の段を残さない。
// どちらかが見える状態になったら行の display は空に戻し、見せ方は
// CSS に任せる（狭い画面では縦積み、広い画面では横並び行）。
function syncSubRowVisibility() {
  const anyVisible =
    weatherEl.style.display === "flex" ||
    secondaryClockEl.style.display === "flex";
  subRowEl.style.display = anyVisible ? "" : "none";
}

const containerEl = document.querySelector(".clock-container");

function fitToViewport() {
  // 一旦スケールを戻してコンテンツの自然な高さを測り、
  // 画面の高さ（100%）に収まる倍率まで全体を縮小する。収まる場合は等倍。
  containerEl.style.transform = "";
  const naturalHeight = containerEl.scrollHeight;
  if (naturalHeight > window.innerHeight) {
    containerEl.style.transform = `scale(${window.innerHeight / naturalHeight})`;
  }
}

function updateClock() {
  const now = new Date();
  const primaryParts = getShiftedParts(now, primaryOffset.absoluteMinutes);

  clockEl.textContent = formatTimeFromParts(primaryParts);
  clockEl.setAttribute("datetime", now.toISOString());
  dateLabelEl.textContent = formatDateFromParts(primaryParts, true);
  offsetLabelEl.textContent = formatOffsetLabel(primaryOffset);
  offsetSideLabelEl.textContent = formatOffsetLabel(primaryOffset);

  if (secondaryOffset) {
    secondaryClockEl.style.display = "flex";
    const secondaryParts = getShiftedParts(
      now,
      secondaryOffset.absoluteMinutes,
    );

    if (dateKeyFromParts(secondaryParts) === dateKeyFromParts(primaryParts)) {
      secondaryDateEl.style.display = "none";
    } else {
      secondaryDateEl.style.display = "inline";
      secondaryDateEl.textContent = formatDateFromParts(
        secondaryParts,
        secondaryParts.year !== primaryParts.year,
      );
    }
    secondaryTimeEl.textContent = formatTimeFromParts(secondaryParts);
    secondaryOffsetEl.textContent = formatOffsetLabel(secondaryOffset);
    secondaryClockEl.setAttribute("datetime", now.toISOString());
  }

  syncSubRowVisibility();

  if (targetDate && !Number.isNaN(targetDate.getTime())) {
    const remainingMilliseconds = targetDate.getTime() - now.getTime();
    countdownEl.style.display = "flex";
    countdownEl.classList.toggle("is-expired", remainingMilliseconds < 0);
    countdownDurationEl.textContent = formatDuration(remainingMilliseconds);
    countdownLeftEl.textContent = "left";
    const targetLabel = formatTargetDate(
      now,
      targetDate,
      primaryOffset.absoluteMinutes,
    );
    countdownTargetEl.textContent = eventNameParam
      ? `until ${eventNameParam} (${targetLabel})`
      : `until ${targetLabel}`;
  }

  fitToViewport();
}

updateClock();
setInterval(updateClock, 1000);
window.addEventListener("resize", fitToViewport);

// 天気表示: Open-Meteo（APIキー不要・CORS対応）から現在気温と天気を取得する。
// 取得地点は天気専用の wloc パラメータで指定し、時計のオフセットとは連動しない。
// 未指定・不正な指定の場合は東京。geolocation は使わない（キャスト先で
// 許可ダイアログが出ると時計表示の邪魔になるため）。
const WEATHER_LOCATION_PRESETS = {
  tokyo: { lat: 35.6812, lon: 139.7671, name: "東京" },
  osaka: { lat: 34.6937, lon: 135.5023, name: "大阪" },
  nagoya: { lat: 35.1815, lon: 136.9066, name: "名古屋" },
  kyoto: { lat: 35.0116, lon: 135.7681, name: "京都" },
  sapporo: { lat: 43.0618, lon: 141.3545, name: "札幌" },
  sendai: { lat: 38.2682, lon: 140.8694, name: "仙台" },
  hiroshima: { lat: 34.3853, lon: 132.4553, name: "広島" },
  fukuoka: { lat: 33.5904, lon: 130.4017, name: "福岡" },
  naha: { lat: 26.2124, lon: 127.6809, name: "那覇" },
  seoul: { lat: 37.5665, lon: 126.978, name: "ソウル" },
  shanghai: { lat: 31.2304, lon: 121.4737, name: "上海" },
  hongkong: { lat: 22.3193, lon: 114.1694, name: "香港" },
  taipei: { lat: 25.033, lon: 121.5654, name: "台北" },
  singapore: { lat: 1.3521, lon: 103.8198, name: "シンガポール" },
  bangkok: { lat: 13.7563, lon: 100.5018, name: "バンコク" },
  kolkata: { lat: 22.5726, lon: 88.3639, name: "コルカタ" },
  dubai: { lat: 25.2048, lon: 55.2708, name: "ドバイ" },
  london: { lat: 51.5074, lon: -0.1278, name: "ロンドン" },
  paris: { lat: 48.8566, lon: 2.3522, name: "パリ" },
  berlin: { lat: 52.52, lon: 13.405, name: "ベルリン" },
  moscow: { lat: 55.7558, lon: 37.6173, name: "モスクワ" },
  newyork: { lat: 40.7128, lon: -74.006, name: "ニューヨーク" },
  chicago: { lat: 41.8781, lon: -87.6298, name: "シカゴ" },
  denver: { lat: 39.7392, lon: -104.9903, name: "デンバー" },
  losangeles: { lat: 34.0522, lon: -118.2437, name: "ロサンゼルス" },
  toronto: { lat: 43.6532, lon: -79.3832, name: "トロント" },
  saopaulo: { lat: -23.5505, lon: -46.6333, name: "サンパウロ" },
  sydney: { lat: -33.8688, lon: 151.2093, name: "シドニー" },
  auckland: { lat: -36.8485, lon: 174.7633, name: "オークランド" },
};
const DEFAULT_WEATHER_LOCATION = WEATHER_LOCATION_PRESETS.tokyo;
// 更新間隔はページ読み込み時点が基準（読み込み直後に取得し、以後この間隔で再取得）
// Open-Meteo の現在値も15分刻みで更新されるため、それに合わせている
const WEATHER_REFRESH_MS = 15 * 60 * 1000;

// 地点解決は初回だけ行い、以後はキャッシュした座標で天気を取り続ける
let weatherLocationPromise = null;

function getWeatherLocation() {
  if (!weatherLocationPromise) {
    weatherLocationPromise = resolveWeatherLocation();
  }
  return weatherLocationPromise;
}

async function resolveWeatherLocation() {
  if (weatherLocationParam) {
    const key = weatherLocationParam.trim().toLowerCase();
    const preset = WEATHER_LOCATION_PRESETS[key];
    if (preset) {
      return { ...preset, name: locationNameParam || preset.name };
    }
    // プリセット名でなければ "緯度,経度" 形式として解釈する
    const parts = weatherLocationParam.split(",");
    if (parts.length === 2) {
      const lat = Number(parts[0]);
      const lon = Number(parts[1]);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lon) <= 180
      ) {
        return { lat, lon, name: locationNameParam || "" };
      }
    }
    // それでもなければ地名としてジオコーディングAPIで座標に解決する
    try {
      const geoUrl =
        "https://geocoding-api.open-meteo.com/v1/search" +
        `?name=${encodeURIComponent(weatherLocationParam.trim())}` +
        "&count=1&language=ja&format=json";
      const response = await fetch(geoUrl);
      if (response.ok) {
        const data = await response.json();
        const place = data && data.results && data.results[0];
        if (
          place &&
          typeof place.latitude === "number" &&
          typeof place.longitude === "number"
        ) {
          return {
            lat: place.latitude,
            lon: place.longitude,
            name: locationNameParam || place.name || "",
          };
        }
      }
    } catch {
      // 解決できなければ東京にフォールバックする
    }
  }
  return {
    ...DEFAULT_WEATHER_LOCATION,
    name: locationNameParam || DEFAULT_WEATHER_LOCATION.name,
  };
}

// WMO weather code → 天気マークと読み上げ用の天気名
function weatherIconAndLabel(weatherCode, isDay) {
  if (weatherCode === 0) return isDay ? ["☀️", "快晴"] : ["🌙", "快晴"];
  if (weatherCode === 1) return isDay ? ["🌤️", "晴れ"] : ["🌙", "晴れ"];
  if (weatherCode === 2) return ["⛅", "晴れ時々くもり"];
  if (weatherCode === 3) return ["☁️", "くもり"];
  if (weatherCode === 45 || weatherCode === 48) return ["🌫️", "霧"];
  if (weatherCode >= 51 && weatherCode <= 55) return ["🌦️", "霧雨"];
  if (weatherCode === 56 || weatherCode === 57) return ["🌨️", "着氷性の霧雨"];
  if (weatherCode === 61) return ["🌦️", "弱い雨"];
  if (weatherCode === 63) return ["🌧️", "雨"];
  if (weatherCode === 65) return ["🌧️", "強い雨"];
  if (weatherCode === 66 || weatherCode === 67) return ["🌧️", "着氷性の雨"];
  if (weatherCode === 71) return ["🌨️", "弱い雪"];
  if (weatherCode === 73) return ["🌨️", "雪"];
  if (weatherCode === 75) return ["🌨️", "強い雪"];
  if (weatherCode === 77) return ["🌨️", "霧雪"];
  if (weatherCode === 80) return ["🌦️", "弱いにわか雨"];
  if (weatherCode === 81) return ["🌧️", "にわか雨"];
  if (weatherCode === 82) return ["🌧️", "強いにわか雨"];
  if (weatherCode === 85 || weatherCode === 86) return ["🌨️", "にわか雪"];
  if (weatherCode === 95) return ["⛈️", "雷雨"];
  if (weatherCode === 96 || weatherCode === 99) return ["⛈️", "雹を伴う雷雨"];
  return ["🌡️", ""];
}

async function updateWeather() {
  const { lat, lon, name } = await getWeatherLocation();
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    const apiUrl =
      "https://api.open-meteo.com/v1/forecast" +
      `?latitude=${lat}&longitude=${lon}` +
      "&current=temperature_2m,weather_code,is_day&timezone=auto";
    const response = await fetch(apiUrl, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!response.ok) return;
    const data = await response.json();
    const current = data && data.current;
    if (!current || typeof current.temperature_2m !== "number") return;
    const [icon, label] = weatherIconAndLabel(
      current.weather_code,
      current.is_day === 1,
    );
    const temp = Math.round(current.temperature_2m);
    weatherIconEl.textContent = icon;
    weatherTempEl.textContent = `${temp}°`;
    weatherLocationEl.textContent = name;
    weatherEl.setAttribute(
      "aria-label",
      [name, label, `${temp}度`].filter(Boolean).join(" "),
    );
    weatherEl.style.display = "flex";
    syncSubRowVisibility();
    fitToViewport();
  } catch {
    // 取得できない間は天気欄を出さない（次回更新で再試行、時計表示は継続）
  }
}

// 天気はクエリ文字列がある場合にだけ表示する（素のURLでは時計のみ）
if (
  weatherParam !== "off" &&
  weatherParam !== "0" &&
  window.location.search !== ""
) {
  updateWeather();
  setInterval(updateWeather, WEATHER_REFRESH_MS);
}
