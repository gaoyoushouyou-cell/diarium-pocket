/*
 * Diarium Pocket — 画面に依存しない部分(記録ファイルの形・検証・睡眠時間の計算)。
 *
 * PC の日記アプリ(diary/phone_inbox.py)が読む形式と一致させること。
 * 定数(気分・カテゴリ・上限)は diary/dialy1.py と diary/diary_extensions.py の
 * 写しで、diary/verify_phone_inbox_20260929.py が Node 経由で一致を確かめる。
 * ブラウザでは window.PocketCore、Node では require() で使う。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PocketCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const FORMAT = "diarium-pocket";
  const VERSION = 1;
  const MAX_TEXT_LENGTH = 4000;
  const MAX_MEMO = 100;
  const MAX_AMOUNT = 100000000;
  const MIN_SLEEP_MINUTES = 1;
  const MAX_SLEEP_MINUTES = 20 * 60;
  const BED_DATE_SAME_DAY_HOUR = 12;
  // 日記の「今日」が切り替わる時刻(PC の dialy1.DAY_START_HOUR と同じ)。0〜4時は前の日の続き
  const DAY_START_HOUR = 4;

  const MOODS = [
    { key: "very_good", emoji: "😄", name: "とてもよい" },
    { key: "good", emoji: "🙂", name: "よい" },
    { key: "neutral", emoji: "😐", name: "普通" },
    { key: "bad", emoji: "😔", name: "よくない" },
    { key: "very_bad", emoji: "😫", name: "つらい" },
  ];
  const EXPENSE_CATEGORIES = [
    ["食費", "🍚"], ["外食", "🍜"], ["日用品", "🧴"], ["交通", "🚃"],
    ["趣味・娯楽", "🎮"], ["交際", "🎁"], ["健康", "💊"], ["衣服", "👕"],
    ["学び", "📚"], ["その他", "🗂️"],
  ];
  const INCOME_CATEGORIES = [
    ["給与", "💼"], ["ボーナス", "🎉"], ["副業", "🧑‍💻"], ["お小遣い", "👛"],
    ["投資", "📈"], ["還付・払戻", "↩️"], ["プレゼント", "🎀"], ["その他", "🗂️"],
  ];
  const EXPENSE_QUICK_AMOUNTS = [100, 300, 500, 1000, 3000];
  const INCOME_QUICK_AMOUNTS = [1000, 5000, 10000, 30000, 100000];
  const SLEEP_QUALITY = [
    { value: 1, emoji: "😪", name: "不足" },
    { value: 2, emoji: "😐", name: "ふつう" },
    { value: 3, emoji: "😊", name: "ぐっすり" },
  ];
  // 日記のテーマ(diary_extensions.THEME_TAGS の写し。PC 側は一覧に無いテーマを受け付けない)
  const THEME_TAGS = [
    "仕事", "学び", "家族", "友人", "健康", "運動",
    "食事", "趣味", "お出かけ", "休息", "家事", "YouTube", "反省", "恋人", "瞑想", "その他",
  ];
  const PHOTO_MIMES = ["image/jpeg", "image/png", "image/webp"];
  const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
  const MAX_TASK_TEXT = 300;
  const MAX_MEMO_TEXT = 4000;
  // 勉強時間(PC の予定表アプリ destinate_app/study_core.py と同じ上限。1回の記録は 0〜960 分)
  const MAX_STUDY_MINUTES = 16 * 60;
  const STUDY_QUICK_MINUTES = [15, 30, 60, 90];
  // ルーティン(2026-10-07。PC の project/project_app/core/routines.py と同じ上限)
  const MAX_ROUTINE_KEY = 40;
  const MAX_ROUTINE_BACK_DAYS = 31;
  // ルーティーン(2026-11-11。Opus のルーティーンタブ。PC の kanban/kanban/routine_core.py と同じ上限)
  const MAX_HABIT_COUNT = 99;
  const MAX_HABIT_BACK_DAYS = 62;
  const KIND_LABELS = { entry: "日記", sleep: "睡眠", expense: "出費", income: "収入", photo: "写真", task: "タスク", memo: "メモ", study: "勉強時間", routine: "ルーティン", habit: "ルーティーン", review: "ふりかえり", front: "授業" };
  const KIND_EMOJI = { entry: "📔", sleep: "🛏️", expense: "💸", income: "💰", photo: "📷", task: "✅", memo: "📝", study: "📚", routine: "🔁", habit: "🔁", review: "🧭", front: "🎓" };
  // 送り先のフォルダ(OneDrive の「アプリ/Diarium Pocket/」の中)
  const FOLDER_FOR = { task: "tasks", memo: "memos", study: "study", routine: "routine", habit: "habits", review: "review", front: "front" };
  // 授業の回の出席・学習済み(2026-12-03。PC の project/project_app/core/front_phone.py と同じ決まり)
  const FRONT_ACTIONS = { attend: "出席", check: "学習済み", undo: "取り消し" };
  const MAX_FRONT_ITEM = 400;
  // 週次レビューの改善案への反応(2026-11-27。PC の launcher/weekly_review/feedback.py と同じ)
  const REVIEW_STATUSES = { tried: "やってみた", unfit: "合わなかった", later: "まだ" };
  const MAX_REVIEW_PROPOSALS = 3;
  const folderFor = (kind) => FOLDER_FOR[kind] || "inbox";

  const pad = (n) => String(n).padStart(2, "0");

  function localDateStr(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** 日記上の「今日」。DAY_START_HOUR 時より前は前日として扱う。 */
  function diaryDateStr(d) {
    return localDateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() - DAY_START_HOUR, d.getMinutes()));
  }

  function addDays(dateStr, days) {
    const [y, m, d] = dateStr.split("-").map(Number);
    return localDateStr(new Date(y, m - 1, d + days));
  }

  /** 端末のタイムゾーン付きの ISO 8601("2026-09-29T21:03:12+09:00")。 */
  function isoWithOffset(d) {
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? "+" : "-";
    const abs = Math.abs(off);
    return (
      `${localDateStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
      `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
    );
  }

  function isValidDateStr(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  }

  function parseHHMM(s) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "").trim());
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return { h, min };
  }

  /** PC 側 compute_sleep_minutes と同じ計算。正午より前の就寝は起床日と同じ日とみなす。 */
  function sleepMinutes(wakeDateStr, bed, wake) {
    const b = parseHHMM(bed), w = parseHHMM(wake);
    if (!b || !w || !isValidDateStr(wakeDateStr)) return null;
    const [y, mo, d] = wakeDateStr.split("-").map(Number);
    const bedDay = b.h < BED_DATE_SAME_DAY_HOUR ? d : d - 1;
    // 夏時間のない日本を前提にせず、壁時計どうしの差を分で数える
    const bedMs = Date.UTC(y, mo - 1, bedDay, b.h, b.min);
    const wakeMs = Date.UTC(y, mo - 1, d, w.h, w.min);
    const minutes = Math.floor((wakeMs - bedMs) / 60000);
    if (minutes < MIN_SLEEP_MINUTES || minutes > MAX_SLEEP_MINUTES) return null;
    return minutes;
  }

  function formatMinutes(total) {
    const h = Math.floor(total / 60), m = total % 60;
    if (h === 0) return `${m}分`;
    return m === 0 ? `${h}時間` : `${h}時間${m}分`;
  }

  /** 全角数字・カンマ・「円」が混ざっていても半角数字だけにする。 */
  function normalizeNumber(raw) {
    return String(raw || "")
      .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/[^0-9]/g, "");
  }

  /** PC 側で弾かれる内容を、スマホで保存する前に知らせる。問題なければ null。 */
  function validate(kind, data, todayStr) {
    if (kind === "review") {
      // 週次レビューの改善案への反応。日付欄は無い(どの週の何番目の改善案か)
      if (!data || !isValidDateStr(data.week_start) || new Date(`${data.week_start}T00:00:00`).getDay() !== 1) return "週の指定が正しくありません。";
      if (!Number.isInteger(data.index) || data.index < 0 || data.index >= MAX_REVIEW_PROPOSALS) return "改善案の指定が正しくありません。";
      if (!Object.prototype.hasOwnProperty.call(REVIEW_STATUSES, data.status)) return "反応の種類が正しくありません。";
      return null;
    }
    if (kind === "front") {
      // 授業の回: プロジェクトの ID・操作・項目の文字(PC から届いたマス目の full)・系列
      if (!data || typeof data.project !== "string" || !data.project) return "プロジェクトが正しくありません。";
      if (!Object.prototype.hasOwnProperty.call(FRONT_ACTIONS, data.action)) return "操作が正しくありません。";
      const item = String(data.item || "").trim();
      if (!item || item.length > MAX_FRONT_ITEM) return "項目が正しくありません。";
      if (data.branch !== undefined && data.branch !== null && typeof data.branch !== "string") return "系列が正しくありません。";
      return null;
    }
    if (kind === "task") {
      // タスクは「いつ書いたか」だけが大事なので日付欄は無い。期限は未来でもよい。
      const text = String((data && data.text) || "").trim();
      if (!text) return "やることを入力してください。";
      if (text.length > MAX_TASK_TEXT) return `${MAX_TASK_TEXT}文字以内で入力してください。`;
      if (data.due_date !== null && data.due_date !== undefined && !isValidDateStr(data.due_date))
        return "期限の日付が正しくありません。";
      const cid = data.category_id;
      if (cid !== null && cid !== undefined && !(Number.isInteger(cid) && cid > 0)) return "カテゴリの選び方が正しくありません。";
      return null;
    }
    if (kind === "memo") {
      // 追記先のメモ(PC から届いた一覧の ID)と、足す文章
      const text = String((data && data.text) || "").trim();
      if (!data || typeof data.note_id !== "string" || !data.note_id) return "追記するメモを選んでください。";
      if (!text) return "追記する内容を入力してください。";
      if (text.length > MAX_MEMO_TEXT) return `${MAX_MEMO_TEXT}文字以内で入力してください。`;
      return null;
    }
    if (!data || !isValidDateStr(data.date)) return "日付を選んでください。";
    if (data.date > todayStr) return "未来の日付は保存できません。";
    if (kind === "routine") {
      // プロジェクトの ID(PC から届いた前線の一覧)と、ルーティンの名前
      if (typeof data.project !== "string" || !data.project) return "プロジェクトが正しくありません。";
      const key = String(data.routine || "").trim();
      if (!key || key.length > MAX_ROUTINE_KEY) return "ルーティンの名前が正しくありません。";
      if (data.date < addDays(todayStr, -MAX_ROUTINE_BACK_DAYS)) return `${MAX_ROUTINE_BACK_DAYS}日より前の日には付けられません。`;
      return null;
    }
    if (kind === "habit") {
      // Opus のルーティーンの ID と、その日の回数(値。重なったら新しい入力が使われる)
      if (!Number.isInteger(data.routine) || data.routine <= 0) return "ルーティーンが正しくありません。";
      if (!Number.isInteger(data.count) || data.count < 0 || data.count > MAX_HABIT_COUNT) return `回数は0〜${MAX_HABIT_COUNT}回です。`;
      if (data.date < addDays(todayStr, -MAX_HABIT_BACK_DAYS)) return `${MAX_HABIT_BACK_DAYS}日より前の日は直せません。`;
      return null;
    }
    if (kind === "study") {
      // 0 分も「勉強しなかったと報告した」として記録できる(未報告とは別)
      if (!Number.isInteger(data.minutes)) return "分を数字で入力してください。";
      if (data.minutes < 0 || data.minutes > MAX_STUDY_MINUTES) return `1回の記録は0〜${MAX_STUDY_MINUTES}分です。`;
      if (data.source !== undefined && data.source !== null && data.source !== "timer") return "記録の種類が正しくありません。";
      return null;
    }
    if (kind === "entry") {
      if (!MOODS.some((m) => m.key === data.mood)) return "気分を選んでください。";
      if (typeof data.text !== "string") return "本文の形式が正しくありません。";
      if (data.text.trim().length > MAX_TEXT_LENGTH) return `本文は${MAX_TEXT_LENGTH}文字以内で入力してください。`;
      const tags = data.tags || [];
      if (!Array.isArray(tags) || tags.some((t) => !THEME_TAGS.includes(t))) return "テーマの選び方が正しくありません。";
      return null;
    }
    if (kind === "photo") {
      if (!PHOTO_MIMES.includes(data.mime)) return "対応していない画像形式です。";
      if (!(data.size > 0)) return "写真を選んでください。";
      if (data.size > MAX_PHOTO_BYTES) return "写真が大きすぎます。";
      return null;
    }
    if (kind === "sleep") {
      if (!parseHHMM(data.bed_time) || !parseHHMM(data.wake_time)) return "就寝と起床、両方の時刻を選んでください。";
      if (data.quality !== null && !SLEEP_QUALITY.some((q) => q.value === data.quality))
        return "睡眠の質の値が正しくありません。";
      if (sleepMinutes(data.date, data.bed_time, data.wake_time) === null)
        return "睡眠時間を計算できませんでした。時刻を確認してください。";
      return null;
    }
    if (kind === "expense" || kind === "income") {
      const cats = kind === "expense" ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;
      if (!Number.isInteger(data.amount) || data.amount <= 0) return "金額を入力してください。";
      if (data.amount > MAX_AMOUNT) return "金額が大きすぎます。";
      if (!cats.some(([name]) => name === data.category)) return "カテゴリを選んでください。";
      if ((data.memo || "").trim().length > MAX_MEMO) return `メモは${MAX_MEMO}文字以内で入力してください。`;
      return null;
    }
    return "記録の種類が正しくありません。";
  }

  /**
   * 直近 n 日(既定7日)の勉強時間。PC から届いた集計(outbox の study)に、
   * まだ PC に届いていないスマホの記録(local: [{id, date, minutes}])を足して見せる。
   * PC の記録 ID(record_ids)に入っている記録は、もう PC の集計に入っているので足さない。
   * 勉強できる時間は PC が計算した値だけを使う(分からない日があれば割合は出さない)。
   */
  function studyWindow(outboxStudy, local, todayStr, n) {
    n = n || 7;
    const ob = outboxStudy && outboxStudy.available ? outboxStudy : null;
    const known = new Set((ob && ob.record_ids) || []);
    const pending = (local || []).filter((r) => r && !known.has(r.id) && isValidDateStr(r.date) && Number.isInteger(r.minutes));
    const byDate = {};
    ((ob && ob.days) || []).forEach((d) => { byDate[d.date] = d; });
    const localByDate = {};
    pending.forEach((r) => { localByDate[r.date] = (localByDate[r.date] || 0) + r.minutes; });
    let start = ob && ob.tracking_start ? ob.tracking_start : null;
    pending.forEach((r) => { if (!start || r.date < start) start = r.date; });
    const days = [];
    let total = 0, cap = 0, capKnown = true, todayReported = 0;
    for (let k = n - 1; k >= 0; k--) {
      const ds = addDays(todayStr, -k);
      const o = byDate[ds];
      let reported = o && o.reported_minutes !== null && o.reported_minutes !== undefined ? o.reported_minutes : null;
      if (localByDate[ds] !== undefined) reported = (reported || 0) + localByDate[ds];
      let capacity = null;
      if (o) capacity = (ds === todayStr && ob.today === todayStr) ? o.capacity_minutes : o.capacity_full_minutes;
      if (capacity === undefined) capacity = null;
      const counted = !!start && ds >= start;
      if (counted) {
        total += reported || 0;
        if (capacity === null) capKnown = false; else cap += capacity;
      }
      if (ds === todayStr) todayReported = reported || 0;
      days.push({ date: ds, reported, capacity, counted, rest: !!(o && o.rest_day) });
    }
    return {
      days, total, capacity: capKnown ? cap : null,
      ratio: capKnown && cap > 0 ? total / cap : null,
      trackingStart: start, todayReported, pending: pending.length,
    };
  }

  /**
   * ルーティン1つの直近 n 日(既定7日。今日が最後)。PC から届いた日ごとの「やった」(view.days)に、
   * まだ PC に届いていないスマホの記録(local: [{id, project, routine, date}])を足して見せる。
   * PC の記録 ID(recordIds)に入っている記録は、もう PC の集計に入っているので足さない。
   * 連続日数や目安は出さない(数えるのは何日やったかだけ)。
   */
  function routineWindow(projectId, view, local, recordIds, todayStr, n) {
    n = n || 7;
    const known = new Set(recordIds || []);
    const doneOn = new Set(((view && view.days) || []).filter((d) => d && d.done).map((d) => d.date));
    const key = view && view.key;
    let pending = 0;
    (local || []).forEach((r) => {
      if (!r || known.has(r.id) || r.project !== projectId || r.routine !== key || !isValidDateStr(r.date)) return;
      if (!doneOn.has(r.date)) pending += 1;
      doneOn.add(r.date);
    });
    const days = [];
    for (let k = n - 1; k >= 0; k--) {
      const ds = addDays(todayStr, -k);
      days.push({ date: ds, done: doneOn.has(ds) });
    }
    return {
      days, count: days.filter((d) => d.done).length,
      todayDone: doneOn.has(todayStr), yesterdayDone: doneOn.has(addDays(todayStr, -1)), pending,
    };
  }

  // ---------- ルーティーン(2026-11-11) ----------
  // 周期の計算は PC の routine_core.period_bounds と同じ。日付は "YYYY-MM-DD"、終わりは翌日(含まない)。
  const dowMon = (dateStr) => { const [y, m, d] = dateStr.split("-").map(Number); return (new Date(y, m - 1, d).getDay() + 6) % 7; };
  const daysBetween = (a, b) => {
    const [y1, m1, d1] = a.split("-").map(Number), [y2, m2, d2] = b.split("-").map(Number);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  };
  function periodBounds(spec, dateStr) {
    const p = spec && typeof spec === "object" ? spec : { type: "daily" };
    if (p.type === "weekly") {
      const s = addDays(dateStr, -((dowMon(dateStr) - (p.weekday || 0) + 7) % 7));
      return [s, addDays(s, 7)];
    }
    if (p.type === "monthly") {
      const day = p.day || 1;
      let [y, m, d] = dateStr.split("-").map(Number);
      if (d < day) { m -= 1; if (m < 1) { m = 12; y -= 1; } }
      const s = `${y}-${pad(m)}-${pad(day)}`;
      const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
      return [s, `${ny}-${pad(nm)}-${pad(day)}`];
    }
    if (p.type === "every_n" && isValidDateStr(p.start) && p.n > 0) {
      const k = Math.floor(daysBetween(p.start, dateStr) / p.n);
      const s = addDays(p.start, k * p.n);
      return [s, addDays(s, p.n)];
    }
    if (p.type === "weekdays" && Array.isArray(p.days) && p.days.length) {
      const wd = dowMon(dateStr);
      const back = Math.min(...p.days.map((w) => (wd - w + 7) % 7));
      const s = addDays(dateStr, -back);
      const swd = dowMon(s);
      const fwd = Math.min(...p.days.map((w) => ((w - swd + 7) % 7) || 7));
      return [s, addDays(s, fwd)];
    }
    return [dateStr, addDays(dateStr, 1)];
  }

  /**
   * ルーティーン1つの「今日の回数」と「今の周期の回数」。PC から届いた日ごとの {count, at}(routine.days)と、
   * スマホで押した記録(local: [{id, routine, date, count, at}])を、日ごとに「記録時刻が新しい方」でまとめる
   * (PC の routine_core.effective_counts と同じ規則)。pending は PC にまだ入っていないスマホの記録の数。
   */
  function habitView(routine, period, local, todayStr) {
    const best = {};
    const ms = (at) => { const t = Date.parse(at); return isNaN(t) ? 0 : t; };
    Object.entries((routine && routine.days) || {}).forEach(([d, v]) => {
      if (v && Number.isInteger(v.count)) best[d] = { count: v.count, t: ms(v.at), local: false };
    });
    let pending = 0;
    (local || []).forEach((r) => {
      if (!r || r.routine !== routine.id || !isValidDateStr(r.date)) return;
      const t = ms(r.at);
      const cur = best[r.date];
      if (!cur || t > cur.t) { best[r.date] = { count: r.count, t, local: true }; pending += 1; }
    });
    const [s, e] = periodBounds(period, todayStr);
    let periodCount = 0;
    Object.entries(best).forEach(([d, v]) => { if (d >= s && d < e && d <= todayStr) periodCount += v.count; });
    const target = Math.max(1, routine.target || 1);
    return {
      todayCount: best[todayStr] ? best[todayStr].count : 0, periodCount, target,
      achieved: periodCount >= target, start: s, end: addDays(e, -1), pending,
    };
  }

  /** 計測の開始(ms)から終了(ms)までの分(四捨五入。負にはしない)。 */
  function elapsedMinutes(startMs, endMs) {
    return Math.max(0, Math.round((endMs - startMs) / 60000));
  }

  function newId() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  /** inbox に置く1ファイル分の中身。 */
  function buildRecord(kind, data, now, id) {
    const clean = Object.assign({}, data);
    if (kind === "entry") {
      clean.text = clean.text.trim();
      clean.tags = THEME_TAGS.filter((t) => (clean.tags || []).includes(t));
    }
    if (kind === "task") {
      clean.text = String(clean.text || "").trim().split(/\s+/).join(" ");
      clean.due_date = clean.due_date || null;
      clean.category_id = Number.isInteger(clean.category_id) ? clean.category_id : null;
      clean.category = clean.category_id ? String(clean.category || "") || null : null;
    }
    if (kind === "memo") {
      clean.text = String(clean.text || "").trim();
      clean.note_title = String(clean.note_title || "");
    }
    if (kind === "expense" || kind === "income") clean.memo = (clean.memo || "").trim();
    if (kind === "routine") {
      const out = { project: clean.project, routine: String(clean.routine || "").trim(), date: clean.date };
      return { format: FORMAT, v: VERSION, id: id || newId(), kind, created_at: isoWithOffset(now), data: out };
    }
    if (kind === "front") {
      const out = { project: clean.project, action: clean.action, item: String(clean.item || "").trim(),
        branch: typeof clean.branch === "string" ? clean.branch : "", label: String(clean.label || "").slice(0, 80) };
      return { format: FORMAT, v: VERSION, id: id || newId(), kind, created_at: isoWithOffset(now), data: out };
    }
    if (kind === "habit") {
      const out = { routine: clean.routine, count: clean.count, date: clean.date, title: String(clean.title || "").slice(0, 80) };
      return { format: FORMAT, v: VERSION, id: id || newId(), kind, created_at: isoWithOffset(now), data: out };
    }
    if (kind === "review") {
      const out = { week_start: clean.week_start, index: clean.index, status: clean.status,
        title: String(clean.title || "").slice(0, 80) };
      return { format: FORMAT, v: VERSION, id: id || newId(), kind, created_at: isoWithOffset(now), data: out };
    }
    if (kind === "study") {
      const out = { date: clean.date, minutes: clean.minutes };
      if (clean.source === "timer") out.source = "timer";
      return { format: FORMAT, v: VERSION, id: id || newId(), kind, created_at: isoWithOffset(now), data: out };
    }
    return { format: FORMAT, v: VERSION, id: id || newId(), kind, created_at: isoWithOffset(now), data: clean };
  }

  function fileName(record) {
    const stamp = record.created_at.slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
    return `pocket-${stamp}-${record.kind}-${record.id.replace(/-/g, "").slice(0, 8)}.json`;
  }

  function serialize(record) {
    return JSON.stringify(record, null, 1);
  }

  function summarize(record) {
    const d = record.data;
    if (record.kind === "entry") {
      const mood = MOODS.find((m) => m.key === d.mood);
      const text = d.text.length > 40 ? d.text.slice(0, 40) + "…" : d.text;
      const tags = (d.tags || []).map((t) => `#${t}`).join(" ");
      return `${mood ? mood.emoji : ""} ${tags} ${text}`.replace(/\s+/g, " ").trim();
    }
    if (record.kind === "photo") {
      return `写真(${Math.max(1, Math.round((d.size || 0) / 1024)).toLocaleString("ja-JP")}KB)`;
    }
    if (record.kind === "task") {
      const where = d.category ? ` @${d.category}` : "";
      return (d.due_date ? `${d.text}(期限 ${d.due_date})` : d.text) + where;
    }
    if (record.kind === "memo") {
      const text = d.text.length > 40 ? d.text.slice(0, 40) + "…" : d.text;
      return `→ ${d.note_title || "(メモ)"}: ${text}`;
    }
    if (record.kind === "sleep") {
      const min = sleepMinutes(d.date, d.bed_time, d.wake_time);
      return `${d.bed_time} → ${d.wake_time}${min !== null ? `(${formatMinutes(min)})` : ""}`;
    }
    if (record.kind === "routine") {
      return `${d.date.slice(5).replace("-", "/")} ${d.routine} をやった`;
    }
    if (record.kind === "front") {
      return `${d.label || d.item} を${FRONT_ACTIONS[d.action] || d.action}${d.action === "undo" ? "" : "に"}`;
    }
    if (record.kind === "habit") {
      return `${d.date.slice(5).replace("-", "/")} ${d.title || "ルーティーン"} を ${d.count}回に`;
    }
    if (record.kind === "review") {
      return `改善案「${d.title || d.index + 1}」: ${REVIEW_STATUSES[d.status] || d.status}`;
    }
    if (record.kind === "study") {
      return `${d.date.slice(5).replace("-", "/")} に ${formatMinutes(d.minutes)}${d.source === "timer" ? "(計測)" : ""}`;
    }
    return `¥${d.amount.toLocaleString("ja-JP")} ${d.category}${d.memo ? `(${d.memo})` : ""}`;
  }

  /**
   * 授業のマス目(PC の grid)に、まだ PC に届いていないスマホの操作(local: [{id, project, action, item, at}])を
   * 重ねて見せる(2026-12-03)。recordIds は PC が取り込み済みの ID。復習待ちの数と「次は」も数え直す。
   */
  function frontOverlay(grid, local, recordIds, todayStr) {
    const g = JSON.parse(JSON.stringify(grid || { projects: [] }));
    g.projects = Array.isArray(g.projects) ? g.projects : [];
    const known = new Set(recordIds || []);
    const t = todayStr || g.today || "";
    (local || []).filter((r) => r && !known.has(r.id))
      .sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")))
      .forEach((r) => {
        const pj = g.projects.find((p) => p.id === r.project);
        if (!pj) return;
        for (const row of pj.rows || []) {
          if (row.kind !== "lecture") continue;
          const c = (row.cells || []).find((x) => x.full === r.item);
          if (!c) continue;
          if (r.action === "attend") c.state = "attended";
          else if (r.action === "check") c.state = "learned";
          else if (r.action === "undo") c.state = c.state === "learned" ? "attended" : (c.date && c.date < t ? "missed" : "upcoming");
          c.pending = true;
          break;
        }
      });
    let total = 0;
    let best = null;
    g.projects.forEach((pj) => {
      let n = 0;
      (pj.rows || []).forEach((row) => {
        if (row.kind !== "lecture") return;
        (row.cells || []).forEach((c) => {
          if (c.state === "attended" || c.state === "missed") {
            n += 1;
            const key = c.date || "9999";
            if (!best || key < best.key) best = { key, project: pj.short || pj.title, id: pj.id, no: c.no, date: c.date, text: c.text };
          }
        });
      });
      pj.review = n;
      total += n;
    });
    g.review_total = total;
    g.suggestion = best ? { project: best.project, id: best.id, no: best.no, date: best.date, text: best.text } : null;
    return g;
  }

  return {
    FRONT_ACTIONS, MAX_FRONT_ITEM, frontOverlay,
    FORMAT, VERSION, MAX_TEXT_LENGTH, MAX_MEMO, MAX_AMOUNT, MOODS, EXPENSE_CATEGORIES, INCOME_CATEGORIES,
    EXPENSE_QUICK_AMOUNTS, INCOME_QUICK_AMOUNTS, SLEEP_QUALITY, KIND_LABELS, KIND_EMOJI,
    THEME_TAGS, PHOTO_MIMES, MAX_PHOTO_BYTES, MAX_TASK_TEXT, MAX_MEMO_TEXT, MAX_STUDY_MINUTES, STUDY_QUICK_MINUTES,
    MAX_ROUTINE_KEY, MAX_ROUTINE_BACK_DAYS, MAX_HABIT_COUNT, MAX_HABIT_BACK_DAYS, REVIEW_STATUSES,
    folderFor, studyWindow, routineWindow, periodBounds, habitView, elapsedMinutes,
    DAY_START_HOUR, localDateStr, diaryDateStr, addDays, isoWithOffset, isValidDateStr, parseHHMM, sleepMinutes, formatMinutes,
    normalizeNumber, validate, newId, buildRecord, fileName, serialize, summarize,
  };
});
