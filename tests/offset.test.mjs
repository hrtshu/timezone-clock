// オフセット方式の検証: app.js を vm 上でスタブ付きで読み込み、
// 純粋関数（オフセット解析・整形・until 解釈）を取り出して検証する。
// 実行: node --test tests/offset.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";

const appCode = readFileSync(new URL("../app.js", import.meta.url), "utf8");

function loadApp(search) {
  const makeElement = () => ({
    textContent: "",
    style: {},
    classList: { toggle() {} },
    setAttribute() {},
    scrollHeight: 100,
  });
  const elements = new Map();
  const sandbox = {
    console,
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout,
    clearTimeout,
    URLSearchParams,
    fetch: async () => {
      throw new Error("テストではネットワークを使わない");
    },
    window: {
      location: { search },
      innerHeight: 1000,
      addEventListener() {},
    },
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, makeElement());
        return elements.get(id);
      },
      querySelector: () => makeElement(),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(
    appCode +
      "\n;globalThis.__exports = { parseRelativeOffsetMinutes, resolvePrimaryOffset, resolveSecondaryOffset, formatOffsetMinutes, formatOffsetLabel, getShiftedParts, parseUntil, BASE_OFFSET_MINUTES };",
    sandbox,
  );
  return sandbox.__exports;
}

test("オフセット文字列の解析: 小数時間と ±HH:MM", () => {
  const { parseRelativeOffsetMinutes } = loadApp("");
  assert.equal(parseRelativeOffsetMinutes("+1.5"), 90);
  assert.equal(parseRelativeOffsetMinutes("1.5"), 90);
  assert.equal(parseRelativeOffsetMinutes("-1.5"), -90);
  assert.equal(parseRelativeOffsetMinutes("+01:30"), 90);
  assert.equal(parseRelativeOffsetMinutes("-00:30"), -30);
  assert.equal(parseRelativeOffsetMinutes("0"), 0);
  assert.equal(parseRelativeOffsetMinutes("abc"), null);
  assert.equal(parseRelativeOffsetMinutes(""), null);
  assert.equal(parseRelativeOffsetMinutes(null), null);
  assert.equal(parseRelativeOffsetMinutes("+1:75"), null);
});

test("offset 未指定はベース +09:00", () => {
  const app = loadApp("");
  assert.equal(app.BASE_OFFSET_MINUTES, 540);
  const primary = app.resolvePrimaryOffset();
  assert.equal(primary.relativeMinutes, 0);
  assert.equal(primary.absoluteMinutes, 540);
  assert.equal(app.formatOffsetLabel(app.resolvePrimaryOffset()), "+0");
});

test("offset=+1.5 は絶対 +10:30 で、ラベルは相対のみを小数形式で表示する", () => {
  const app = loadApp("?offset=%2B1.5");
  const primary = app.resolvePrimaryOffset();
  assert.equal(primary.absoluteMinutes, 630);
  assert.equal(app.formatOffsetLabel(primary), "+1.5");
});

test("ラベルは ±HH:MM 入力も小数形式に正規化し、絶対オフセットを表示しない", () => {
  const colon = loadApp("?offset=%2B01%3A30");
  assert.equal(colon.formatOffsetLabel(colon.resolvePrimaryOffset()), "+1.5");
  const quarter = loadApp("?offset=%2B01%3A15");
  assert.equal(quarter.formatOffsetLabel(quarter.resolvePrimaryOffset()), "+1.25");
  const negative = loadApp("?offset=-0.5");
  assert.equal(negative.formatOffsetLabel(negative.resolvePrimaryOffset()), "-0.5");
});

test("日付境界: JST 23:30 の瞬間に +1.5 を加えると翌日 01:00・曜日も翌日", () => {
  const app = loadApp("");
  // 2026-01-01T14:30:00Z は +09:00 で 2026-01-01 23:30（木）
  const epoch = new Date("2026-01-01T14:30:00Z");
  const base = app.getShiftedParts(epoch, 540);
  assert.deepEqual(
    [base.year, base.month, base.day, base.hour, base.minute, base.weekday],
    [2026, 1, 1, 23, 30, "Thu"],
  );
  const shifted = app.getShiftedParts(epoch, 630);
  assert.deepEqual(
    [
      shifted.year,
      shifted.month,
      shifted.day,
      shifted.hour,
      shifted.minute,
      shifted.weekday,
    ],
    [2026, 1, 2, 1, 0, "Fri"],
  );
});

test("負オフセットと範囲チェック", () => {
  assert.equal(loadApp("?offset=-9").resolvePrimaryOffset().absoluteMinutes, 0);
  const minusNine = loadApp("?offset=-9");
  assert.equal(
    minusNine.formatOffsetLabel(minusNine.resolvePrimaryOffset()),
    "-9",
  );
  // 絶対 +15:00 は上限 +14:00 を超えるためベースにフォールバック
  assert.equal(loadApp("?offset=%2B6").resolvePrimaryOffset().absoluteMinutes, 540);
  // 絶対 -13:00 は下限 -12:00 を下回るためベースにフォールバック
  assert.equal(loadApp("?offset=-22").resolvePrimaryOffset().absoluteMinutes, 540);
  // 境界値そのものは受理する
  assert.equal(loadApp("?offset=%2B5").resolvePrimaryOffset().absoluteMinutes, 840);
  assert.equal(loadApp("?offset=-21").resolvePrimaryOffset().absoluteMinutes, -720);
});

test("不正値は主時計がベースにフォールバックする", () => {
  assert.equal(loadApp("?offset=foo").resolvePrimaryOffset().absoluteMinutes, 540);
  assert.equal(loadApp("?offset=").resolvePrimaryOffset().absoluteMinutes, 540);
});

test("suboffset: 正常時は併用でき、不正値・未指定では表示しない", () => {
  assert.equal(loadApp("").resolveSecondaryOffset(), null);
  const secondary = loadApp("?suboffset=%2B1.5").resolveSecondaryOffset();
  assert.equal(secondary.relativeMinutes, 90);
  assert.equal(secondary.absoluteMinutes, 630);
  assert.equal(loadApp("?suboffset=foo").resolveSecondaryOffset(), null);
  assert.equal(loadApp("?suboffset=%2B6").resolveSecondaryOffset(), null);
});

test("旧パラメータ tz / subtz は読み取らない", () => {
  const app = loadApp("?tz=America/New_York&subtz=Europe/London");
  assert.equal(app.resolvePrimaryOffset().absoluteMinutes, 540);
  assert.equal(app.resolveSecondaryOffset(), null);
});

test("until: ISO 8601 オフセット付きはそのまま解釈する", () => {
  const app = loadApp("");
  const parsed = app.parseUntil("2026-12-31T08:30:00+09:00", 540);
  assert.equal(parsed.getTime(), Date.parse("2026-12-31T08:30:00+09:00"));
});

test("until: オフセット省略時は主時計の絶対オフセットで解釈する", () => {
  const app = loadApp("");
  // 主時計が +10:30 のとき、壁時計 2026-12-31 08:30 は UTC で前日 22:00
  const parsed = app.parseUntil("2026-12-31 08:30", 630);
  assert.equal(parsed.getTime(), Date.UTC(2026, 11, 30, 22, 0, 0));
});

test("until: 時刻＋オフセット形式は維持する", () => {
  const app = loadApp("");
  const parsed = app.parseUntil("01:00:00+10:30", 540);
  // vm の別レルムの Date のため instanceof は使わず getTime で判定する
  assert.ok(parsed && typeof parsed.getTime === "function" && !Number.isNaN(parsed.getTime()));
  const parts = app.getShiftedParts(parsed, 630);
  assert.equal(parts.hour, 1);
  assert.equal(parts.minute, 0);
});

test("until: 末尾のタイムゾーン名指定は廃止され解釈できない", () => {
  const app = loadApp("");
  assert.equal(app.parseUntil("2026-12-31 08:30 Asia/Tokyo", 540), null);
});
