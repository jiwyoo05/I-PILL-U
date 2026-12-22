// 화면. 상태는 서버가 돌려준 기록 한 덩어리이고, 바뀔 때마다 다시 그린다.
const $app = document.getElementById("app");
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const CHECK_SVG = '<svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg>';

let S = null;
const ui = { busy: null, screen: "login", tab: "home", month: null, day: null, popOpen: false, chatOpen: false, chatUnread: false, modal: null, toast: null, form: {}, errors: {}, authErr: "" };

class ApiError extends Error {}
async function api(path, body, signal) {
  const opts = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal } : { signal };
  let r;
  try { r = await fetch(path, opts); } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError("서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
  }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && S) { logoutLocal("로그인이 끝났어요. 다시 로그인해 주세요."); throw new ApiError(data.error); }
  if (!r.ok) throw new ApiError(data.error || "요청을 처리하지 못했어요. 다시 시도해 주세요.");
  return data;
}

function enter(st) { S = st; ui.chatOpen = !S.onboarded; ui.tab = "home"; ui.screen = "app"; ui.authErr = ""; ui.form = {}; render(); scrollChat(); }

function logoutLocal(message) { S = null; ui.modal = null; ui.screen = "login"; ui.form = {}; ui.authErr = message || ""; render(); }

// ---------- 로그인·회원가입 ----------
const SIGNUP = [
  ["id", "ID", "text", "4자 이상", v => v.length >= 4 ? "" : "ID는 4자 이상으로 입력하세요."],
  ["pw", "PW", "password", "8자 이상", v => v.length >= 8 ? "" : "PW는 8자 이상으로 입력하세요."],
  ["name", "이름", "text", "", v => v.trim() ? "" : "이름을 입력하세요."],
  ["age", "나이", "number", "세", v => v >= 1 && v <= 120 ? "" : "나이를 1~120 사이로 입력하세요."],
  ["height", "키", "number", "cm", v => v >= 50 && v <= 250 ? "" : "키를 50~250cm로 입력하세요."],
  ["weight", "몸무게", "number", "kg", v => v >= 10 && v <= 400 ? "" : "몸무게를 10~400kg으로 입력하세요."],
];
const signupErrors = () => {
  const e = {};
  for (const [k, , , , check] of SIGNUP) { const v = ui.form[k] || ""; if (!v) e[k] = "필수 항목이에요."; else { const msg = check(v); if (msg) e[k] = msg; } }
  if (!ui.form.sex) e.sex = "성별을 선택하세요.";
  return e;
};
const field = ([k, label, type, ph]) => `<div class="field"><label for="f-${k}">${label}</label><input id="f-${k}" data-f="${k}" type="${type}" placeholder="${esc(ph)}" value="${esc(ui.form[k] || "")}" autocomplete="${type === "password" ? "new-password" : "off"}"><span class="err" data-err="${k}"></span></div>`;

function authView() {
  if (ui.screen === "login") return `<div class="auth"><form class="auth-box" id="login-form">
    <span class="logo auth-logo">I PILL U</span>
    <h1>먹는 약과 증상을<br>한곳에서 챙겨요</h1>
    <div class="fields">
      <div class="field"><label for="l-id">ID</label><input id="l-id" autocomplete="username"></div>
      <div class="field"><label for="l-pw">PW</label><input id="l-pw" type="password" autocomplete="current-password"></div>
    </div>
    ${ui.authErr ? `<p class="auth-err" role="alert">${esc(ui.authErr)}</p>` : ""}
    <button class="btn block">로그인</button>
    <div class="auth-foot"><button type="button" class="link" data-act="to-signup">회원가입</button></div>
  </form></div>`;
  const e = signupErrors();
  return `<div class="auth"><form class="auth-box" id="signup-form">
    <h1>기본 정보를 모두<br>입력해 주세요</h1>
    <div class="fields">
      ${field(SIGNUP[0])}${field(SIGNUP[1])}${field(SIGNUP[2])}
      <div class="two">${field(SIGNUP[3])}
        <div class="field"><span class="lab" id="sex-l">성별</span><div class="seg" role="group" aria-labelledby="sex-l">
          ${["여성", "남성"].map(x => `<button type="button" data-sex="${x}" aria-pressed="${ui.form.sex === x}">${x}</button>`).join("")}
        </div></div>
      </div>
      <div class="two">${field(SIGNUP[4])}${field(SIGNUP[5])}</div>
    </div>
    ${ui.authErr ? `<p class="auth-err" role="alert">${esc(ui.authErr)}</p>` : ""}
    <button class="btn block" id="signup-btn" ${Object.keys(e).length ? "disabled" : ""}>챗봇으로 넘어가기</button>
    <div class="auth-foot"><button type="button" class="link" data-act="to-login">이미 계정이 있어요</button></div>
  </form></div>`;
}

// ---------- 챗봇 ----------
function durCard(res) {
  const list = res.conflicts.map(c => `<div class="conf"><b>${c.drug ? `${esc(c.drug)} + ` : ""}${esc(c.with)}</b> ${c.via === "residual" ? `(끊은 약, 몸에 ${durationLabel(c.remainH)} 더 남음)` : c.via === "planned" ? "(함께 먹으려는 약)" : "(복용 중)"}: ${esc(c.content)}${c.remark ? `<br><span class="src">조건: ${esc(c.remark)}</span>` : ""}</div>`).join("");
  return `<div class="card">${list}
    <span class="src">${res.notInSample && res.notInSample.length ? `${esc(res.notInSample.join(", "))}은 DUR 표본에 없어 대조하지 못했어요. ` : ""}${esc(DUR.meta.source)} ${DUR.meta.selected_pair_groups}개 조합 표본으로 확인했어요. 없다고 나와도 안전 판정이 아니에요.</span>
    <button class="btn soft" data-act="share">의사·약사에게 보여줄 내 상태</button></div>`;
}
function doseButton(d) {
  const late = d.doneAt ? (d.late ? '<span class="pill quiet">늦게 먹음</span>' : '<span class="pill">제때 먹음</span>') : d.missed ? '<span class="pill bad">아직 안 먹음</span>' : "";
  return `<button class="dose row" role="checkbox" aria-checked="${!!d.doneAt}" data-dose="${esc(d.key)}">
    <span class="tick">${CHECK_SVG}</span><span class="when num">${d.time}</span>
    <span class="body"><span class="t">${esc(d.med.name)}</span> <span class="s">${esc(d.med.dose || "")}</span></span>${late}</button>`;
}
function checkCard() {
  const now = new Date(), ds = dosesOn(S, iso(now), now);
  return `<div class="card rows">${ds.map(doseButton).join("") || "오늘 먹을 약이 없어요."}</div>`;
}
function msgView(m) {
  if (m.role === "user") return `<div class="msg user">${esc(m.text)}</div>`;
  const cards = (m.cards || []).map(c => c.type === "dur" ? durCard(c.result) : checkCard()).join("");
  const danger = m.tone === "danger" || (m.cards || []).some(c => c.type === "dur" && c.result.conflicts.length);
  return `<div class="msg bot ${danger ? "danger" : ""}" ${m.streaming ? 'id="streaming"' : ""}><span class="msg-text">${esc(m.text || (m.streaming ? "생각하는 중이에요" : ""))}</span>${cards}</div>`;
}
function chatView(title) {
  const last = S.chat[S.chat.length - 1];
  const chips = !ui.busy && last && last.role === "bot" && last.chips ? last.chips : [];
  return `<section class="chat float" aria-label="챗봇">
    <div class="chat-head"><span>${esc(title)}</span><button class="chat-close" data-act="chat-close" aria-label="챗봇 닫기"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <div class="msgs" id="msgs" aria-live="polite">${S.chat.map(msgView).join("")}</div>
    ${chips.length ? `<div class="quick">${chips.map(c => `<button data-chip="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : ""}
    ${`<form class="composer" id="chat-form"><input id="chat-input" aria-label="챗봇에게 말하기" placeholder="약이나 증상을 말해 주세요" autocomplete="off">${ui.busy ? '<button type="button" class="btn soft" data-act="stop">멈추기</button>' : '<button class="btn">보내기</button>'}</form>`}
  </section>`;
}
function scrollChat() { const el = document.getElementById("msgs"); if (el) el.scrollTop = el.scrollHeight; }
async function send(text) {
  if (ui.busy) return;
  S.chat.push({ role: "user", text }, { role: "bot", text: "", streaming: true });
  ui.busy = new AbortController();
  render(); scrollChat();
  try {
    const r = await api("/api/chat", { text }, ui.busy.signal);
    S = r.state;
    if (r.modal) ui.modal = r.modal;
  } catch (e) {
    S && S.chat.pop();
    if (e.name === "AbortError") { await refresh(); }
    else if (S) S.chat.push({ role: "bot", sys: true, tone: "danger", text: e.message });
  } finally {
    ui.busy = null;
    if (S) {
      if (!ui.chatOpen) ui.chatUnread = true;
      render(); scrollChat();
      const input = document.getElementById("chat-input");
      if (input) input.focus();
    }
  }
}
async function refresh() {
  const before = S.notices.length, msgCount = S.chat.length;
  const r = await api("/api/state").catch(() => null);
  if (!r || !S) return;
  S = r.state;
  if (S.chat.length > msgCount) { if (!ui.chatOpen) ui.chatUnread = true; }
  render();
  if (S.chat.length > msgCount) scrollChat();
  if (S.notices.length > before) toast(S.notices[0].text);
}

// ---------- 홈 ----------
function dayBarSheet(now) {
  const rows = dayBarRows(S, now);
  const pct = h => (h / 24 * 100).toFixed(2);
  const nowH = now.getHours() + now.getMinutes() / 60;
  const nowLine = `<i class="nowline" style="left:${pct(nowH)}%"></i>`;
  const row = r => `<div class="bar-row"><span class="bar-name">${esc(r.med.name)}</span><div class="track">
    ${r.spans.map(s => `<i class="span ${s.plan ? "plan" : ""}" style="left:${pct(s.a)}%;width:${pct(s.b - s.a)}%"></i>`).join("")}
    ${r.doses.map(d => `<i class="dot ${d.done ? "done" : ""}" style="left:${pct(d.h)}%" title="${esc(d.time)}"></i>`).join("")}${nowLine}</div></div>`;
  const detail = r => {
    const m = r.med, avoid = avoidList(m);
    const hl = m.halfH == null ? "반감기 정보 없음" : r.remainH != null ? `끊었지만 몸에 ${durationLabel(r.remainH)} 더 남아 있어요 (반감기 ${halfLabel(m.halfH)})` : `반감기 ${halfLabel(m.halfH)}`;
    return `<div class="row"><div class="body"><div class="t">${esc(m.name)} ${r.doses.length ? `<span class="s num">${r.doses.map(d => d.time).join(" ")}</span>` : ""}</div>
      <div class="s">${esc(hl)}</div>
      <div class="s">${avoid.length ? `같이 먹으면 안 돼요: <b class="avoid">${esc(avoid.slice(0, 4).join(", "))}${avoid.length > 4 ? ` 외 ${avoid.length - 4}개` : ""}</b>` : "DUR 표본에 금기 정보가 없어요. 안전하다는 뜻은 아니에요."}</div></div></div>`;
  };
  return `<section class="sheet"><div class="sheet-head"><h2>오늘 24시간</h2></div>
    <div class="daybar">${rows.map(row).join("") || `<div class="bar-row"><span class="bar-name"></span><div class="track">${nowLine}</div></div>`}
      <div class="bar-row axis-row"><span class="bar-name"></span><div class="axis num"><span style="left:0">0시</span><span style="left:25%">6시</span><span style="left:50%">12시</span><span style="left:75%">18시</span><span style="left:100%">24시</span></div></div></div>
    <div class="legend"><span><i class="lg-dot"></i>먹는 시간</span><span><i style="background:var(--mid)"></i>반감기</span><span><i class="lg-plan"></i>체크 전 예상 반감기</span></div>
    ${rows.length ? `<div class="rows bar-detail">${rows.map(detail).join("")}</div>` : '<p class="note" style="margin-top:12px">챗봇에 먹는 약을 알려주면 여기에 표시돼요.</p>'}
    <p class="note" style="margin-top:12px">반감기는 일반 문헌의 근사값이라 사람마다 달라요.</p></section>`;
}
function homeView() {
  const now = new Date(), today = iso(now), ds = dosesOn(S, today, now);
  const done = ds.filter(d => d.doneAt).length, missed = ds.filter(d => d.missed);
  const headline = !ds.length ? `${S.profile.name}님, 오늘 먹을 약은 없어요`
    : done === ds.length ? `${S.profile.name}님, 오늘 약을 다 챙겼어요`
    : `오늘 약 ${ds.length - done}번이 남았어요`;
  const cur = S.meds.filter(m => m.status === "current"), on = S.symptoms.filter(s => s.status === "ongoing"), off = S.symptoms.filter(s => s.status !== "ongoing");
  const left = S.meds.filter(m => m.status === "past" && (residual(S, m, now) || {}).active);
  return `<div class="hero"><h1>${esc(headline)}</h1>
      ${missed.length ? `<p class="warn">${esc(missed[0].med.name)} ${missed[0].time}${missed.length > 1 ? ` 외 ${missed.length - 1}번` : ""}이 아직 체크되지 않았어요.</p>` : `<p>복용 중인 약 ${cur.length}개, 남아 있는 증상 ${on.length}개${left.length ? `, 몸에 남은 약 ${left.length}개` : ""}</p>`}</div>
    ${dayBarSheet(now)}
    <section class="sheet"><div class="sheet-head"><h2>오늘 먹을 약</h2><span class="note">체크해야 먹은 걸로 기록돼요</span></div>
      <div class="rows">${ds.map(doseButton).join("") || '<p class="note">챗봇에 먹는 약을 알려주면 여기에 체크리스트가 생겨요.</p>'}</div></section>
    <section class="sheet"><div class="sheet-head"><h2>복용 중인 약</h2></div>
      <div class="rows">${cur.map(m => `<div class="row"><div class="body"><div class="t">${esc(m.name)} <span class="s">${esc(m.dose || "")}</span></div><div class="s">${esc(m.symptom || "증상 모름")}, ${m.times && m.times.length ? `${scheduleLabel(m)} ${m.times.join(" ")}` : "복용 시간 없음"}</div></div><span class="pill ${m.end ? "" : "quiet"}">${m.end ? `${Math.round((dateOf(m.end) - dateOf(today)) / DAY) + 1}일 남음` : "계속 복용"}</span></div>`).join("") || '<p class="note">복용 중인 약이 없어요.</p>'}</div></section>
    <section class="sheet"><div class="sheet-head"><h2>내 증상</h2></div>
      <div class="chips">${on.map(s => `<span class="sym">${esc(s.name)}</span>`).join("")}${off.map(s => `<span class="sym off">${esc(s.name)} 완화</span>`).join("")}${S.symptoms.length ? "" : '<p class="note">기록된 증상이 없어요.</p>'}</div></section>`;
}

// ---------- 캘린더 ----------
function calItems(now) {
  const today = iso(now), out = [];
  for (const m of S.meds) {
    if (!m.start || m.status === "planned") continue;
    const end = m.end || today;
    out.push({ cls: m.status === "current" ? "cur" : "past", name: m.name, a: m.start, b: end, med: m });
    // 며칠에 걸쳐 지금까지 이어지는 반감기만 그린다. 시간 단위는 홈의 24시간 바에서 보여준다.
    if (m.halfH >= 24 && m.status === "past") { const r = residual(S, m, now); if (r && r.active) out.push({ cls: "tail", name: `${m.name} 반감기`, a: addDays(end, 1), b: iso(new Date(+now + r.remainH * HOUR)), med: m }); }
  }
  for (const s of S.symptoms) if (s.start) out.push({ cls: "symp", name: s.name, a: s.start, b: s.end || today, sym: s });
  return out;
}
function calendarView() {
  const now = new Date(), today = iso(now);
  const base = ui.month || today.slice(0, 7);
  const [y, mo] = base.split("-").map(Number);
  const first = new Date(y, mo - 1, 1);
  let cursor = addDays(iso(first), -first.getDay());
  const items = calItems(now), sel = ui.day || today, weeks = [];
  for (let w = 0; w < 6; w++) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(cursor, i));
    if (w > 3 && Number(days[0].slice(5, 7)) !== mo) break;
    const ws = days[0], we = days[6];
    const here = items.filter(i => i.a <= we && i.b >= ws);
    const bars = here.map((i, row) => {
      const s = Math.max(0, (dateOf(i.a) - dateOf(ws)) / DAY), e = Math.min(6, (dateOf(i.b) - dateOf(ws)) / DAY);
      return `<div class="bar ${i.cls}" style="grid-column:${Math.round(s) + 1}/${Math.round(e) + 2};grid-row:${row + 1}" title="${esc(i.name)}">${esc(i.name)}</div>`;
    }).join("");
    weeks.push(`<div class="week"><div class="wk-days">${days.map(d => `<button data-day="${d}" class="${Number(d.slice(5, 7)) !== mo ? "other" : ""} ${d === today ? "today" : ""} ${d === sel ? "sel" : ""}" aria-label="${d}"><b class="num">${Number(d.slice(8))}</b>${Object.keys(S.intake[d] || {}).length ? `<span class="taken num">${Object.keys(S.intake[d]).length}번</span>` : ""}</button>`).join("")}</div>
      <div class="bars">${bars}</div></div>`);
    cursor = addDays(cursor, 7);
  }
  const dayItems = items.filter(i => i.a <= sel && i.b >= sel);
  const row = i => {
    const m = i.med;
    if (i.sym) return `<div class="row"><div class="body"><div class="t">${esc(i.name)}</div><div class="s">증상, ${i.sym.status === "ongoing" ? "지속 중" : "완화됨"}${i.sym.note ? `, ${esc(i.sym.note)}` : ""}</div></div></div>`;
    const taken = Object.entries(S.intake[sel] || {}).filter(([k]) => k.startsWith(m.id + "@")).map(([, v]) => new Date(v).toTimeString().slice(0, 5)).sort();
    const hl = i.cls === "tail" ? "복용은 끝났지만 몸에 남아 있는 기간" : `반감기 ${halfLabel(m.halfH)}${m.halfH != null && m.halfH < 24 ? " (오늘 24시간 화면에서 표시)" : ""}`;
    return `<div class="row"><div class="body"><div class="t">${esc(m.name)} <span class="s">${esc(m.dose || "")}</span></div><div class="s">${esc(m.symptom || "증상 모름")}, ${hl}${m.reason ? `, ${esc(m.reason)}` : ""}</div></div>${taken.length && i.cls !== "tail" ? `<span class="pill num">${taken.join(" ")} 복용</span>` : ""}</div>`;
  };
  return `<section class="sheet"><div class="cal-head"><h2>${y}년 ${mo}월</h2>
      <button class="round" data-month="-1" aria-label="이전 달">&lt;</button><button class="round" data-month="1" aria-label="다음 달">&gt;</button></div>
      <div class="dow">${"일월화수목금토".split("").map(d => `<span>${d}</span>`).join("")}</div>${weeks.join("")}
      <div class="legend"><span><i style="background:var(--accent)"></i>복용 중</span><span><i style="background:var(--mid)"></i>과거 복용</span>
        <span><i style="background:repeating-linear-gradient(135deg,var(--raised) 0 3px,var(--well) 3px 6px)"></i>지금도 남은 반감기</span><span><i style="border:1px solid var(--mid);background:var(--sheet)"></i>증상</span><span><b class="taken" style="position:static">n번</b> 그날 체크한 복용</span></div></section>
    <section class="sheet"><div class="sheet-head"><h2>${Number(sel.slice(5, 7))}월 ${Number(sel.slice(8))}일</h2></div>
      <div class="rows">${dayItems.map(row).join("") || '<p class="note">이날 기록이 없어요.</p>'}</div></section>`;
}

// ---------- 기록 ----------
function recordsView() {
  const now = new Date();
  const medRow = m => { const r = residual(S, m, now); return `<div class="row"><div class="body"><div class="t">${esc(m.name)} ${r && r.active && m.status === "past" ? '<span class="pill">몸에 남아 있음</span>' : ""}</div><div class="s">${esc(medLine(m).split(": ")[1] || "")}</div></div><button class="btn soft" style="padding:8px 12px" data-del="med:${m.id}">제거</button></div>`; };
  const group = (t, list, f) => list.length ? `<section class="sheet"><div class="sheet-head"><h2>${t}</h2></div><div class="rows">${list.map(f).join("")}</div></section>` : "";
  const groups = group("복용 중", S.meds.filter(m => m.status === "current"), medRow) + group("복용 예정", S.meds.filter(m => m.status === "planned"), medRow) + group("끊은 약", S.meds.filter(m => m.status === "past"), medRow)
    + group("증상", S.symptoms, s => `<div class="row"><div class="body"><div class="t">${esc(s.name)}</div><div class="s">${s.status === "ongoing" ? "지속 중" : "완화됨"}${s.start ? `, ${s.start}부터` : ""}${s.note ? `, ${esc(s.note)}` : ""}</div></div><button class="btn soft" style="padding:8px 12px" data-del="symptom:${s.id}">제거</button></div>`);
  return `<div class="hero"><h1>내 기록</h1><p>수정은 챗봇에 말하면 돼요. 예: 타이레놀 끊었어, 두통이 나았어</p></div>${groups || '<section class="sheet"><p class="note">챗봇에 약이나 증상을 말하면 여기에 쌓여요.</p></section>'}
    <section class="sheet"><div class="sheet-head"><h2>내 상태 공유</h2></div><button class="btn soft" data-act="share">의사·약사에게 보여줄 내 상태</button></section>`;
}

// ---------- 모달과 전체 그리기 ----------
function modalView() {
  const m = ui.modal;
  if (!m) return "";
  if (m.type === "delete") return `<div class="modal-bg"><div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="mh"><h2 id="mh">${esc(m.name)} 기록을 지울까요?</h2>
    <ul>${m.reasons.map(r => `<li>${esc(r)}</li>`).join("")}</ul><p class="note">지우면 DUR 확인과 캘린더에서도 빠져요.${m.kind === "med" && orphanSymptom(S, S.meds.find(x => x.id === m.id)) ? ` 이 약으로만 기록된 ${esc(orphanSymptom(S, S.meds.find(x => x.id === m.id)).name)} 증상도 함께 지워요.` : ""}</p>
    <div class="modal-btns"><button class="btn soft" data-act="modal-close">유지하기</button><button class="btn danger" data-act="confirm-del">괜찮아요, 삭제</button></div></div></div>`;
  return `<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="mh"><h2 id="mh">의사·약사에게 보여주세요</h2>
    <div class="share" id="share-text">${esc(shareText(S, new Date()))}</div>
    <div class="modal-btns"><button class="btn soft" data-act="modal-close">닫기</button><button class="btn" data-act="copy">복사하기</button></div></div></div>`;
}
function render() {
  const active = document.activeElement && document.activeElement.id;
  const draftText = (document.getElementById("chat-input") || {}).value || "";
  const scrollMsgs = (document.getElementById("msgs") || {}).scrollTop;
  if (ui.screen !== "app") { $app.innerHTML = authView(); showSignupErrors(); return; }
  {
    const unread = S.notices.filter(n => !n.read).length;
    $app.innerHTML = `<header class="top"><span class="logo">I PILL U</span>
      <nav class="tabs" aria-label="메뉴">${[["home", "홈"], ["calendar", "캘린더"], ["records", "기록"]].map(([k, l]) => `<button data-tab="${k}" ${ui.tab === k ? 'aria-current="page"' : ""}>${l}</button>`).join("")}</nav>
      <button class="bell" data-act="pop" aria-label="알림 ${unread}개"><svg viewBox="0 0 24 24"><path d="M12 22a2.5 2.5 0 0 0 2.4-2h-4.8A2.5 2.5 0 0 0 12 22zm7-6v-5a7 7 0 0 0-5.5-6.8V3.5a1.5 1.5 0 0 0-3 0v.7A7 7 0 0 0 5 11v5l-2 2v1h18v-1z"/></svg>${unread ? `<span class="badge num">${unread}</span>` : ""}</button>
      <button class="link" data-act="logout">로그아웃</button>
      ${ui.popOpen ? `<div class="pop">${S.notices.length ? S.notices.slice(0, 20).map(n => `<p class="${n.read ? "" : "unread"}">${esc(n.text)}<span class="time num">${new Date(n.at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}</span></p>`).join("") : "<p>새 알림이 없어요.</p>"}</div>` : ""}
    </header>
    <div class="shell"><main class="main">${ui.tab === "home" ? homeView() : ui.tab === "calendar" ? calendarView() : recordsView()}</main></div>
    ${ui.chatOpen ? chatView("챗봇") : `<button class="fab" data-act="chat-open" aria-label="챗봇 열기"><svg viewBox="0 0 24 24"><path d="M12 3C6.5 3 2 6.9 2 11.6c0 2.5 1.3 4.8 3.3 6.3L4.5 21.5l4.3-1.9c1 .3 2.1.4 3.2.4 5.5 0 10-3.8 10-8.4S17.5 3 12 3z"/></svg>${ui.chatUnread ? '<span class="badge"></span>' : ""}</button>`}
    ${modalView()}${ui.toast ? `<div class="toast" role="status">${esc(ui.toast)}</div>` : ""}`;
  }
  const input = document.getElementById("chat-input");
  if (input) { input.value = draftText; if (active === "chat-input") input.focus(); }
  const msgs = document.getElementById("msgs");
  if (msgs && scrollMsgs != null) msgs.scrollTop = scrollMsgs;
}
function showSignupErrors() {
  const e = signupErrors();
  document.querySelectorAll("[data-err]").forEach(el => { const k = el.dataset.err; el.textContent = ui.form[k] ? (e[k] || "") : ""; });
  const b = document.getElementById("signup-btn");
  if (b) b.disabled = Object.keys(e).length > 0;
}
function toast(t) { ui.toast = t; render(); setTimeout(() => { ui.toast = null; if (S) render(); }, 2600); }
async function removeOnServer(kind, id, confirm) {
  try {
    const r = await api("/api/delete", { kind, id, confirm });
    S = r.state; ui.modal = null;
    toast(`${r.deleted} 기록을 삭제했어요.`);
  } catch (e) { ui.modal = null; toast(e.message); }
}
const openDelete = (kind, id) => {
  const reasons = deleteRisk(S, kind, id, new Date());
  if (!reasons.length) return removeOnServer(kind, id, false);
  const name = kind === "med" ? S.meds.find(m => m.id === id).name : S.symptoms.find(s => s.id === id).name;
  ui.modal = { type: "delete", kind, id, name, reasons }; render();
};

document.addEventListener("input", e => {
  const k = e.target.dataset && e.target.dataset.f;
  if (k) { ui.form[k] = e.target.value; showSignupErrors(); }
});
document.addEventListener("submit", async e => {
  e.preventDefault();
  if (e.target.id === "chat-form") {
    const input = document.getElementById("chat-input"), t = input.value;
    if (!t.trim()) return;
    if (ui.busy) return;
    input.value = ""; send(t); return;
  }
  if (e.target.id === "login-form") {
    try {
      enter((await api("/api/login", { id: document.getElementById("l-id").value.trim(), pw: document.getElementById("l-pw").value })).state);
    } catch (err) { ui.authErr = err.message; render(); }
    return;
  }
  if (e.target.id === "signup-form") {
    if (Object.keys(signupErrors()).length) return;
    const f = ui.form;
    try {
      enter((await api("/api/signup", { id: f.id.trim(), pw: f.pw, name: f.name.trim(), age: +f.age, sex: f.sex, height: +f.height, weight: +f.weight })).state);
    } catch (err) { ui.authErr = err.message; render(); }
  }
});
document.addEventListener("click", e => {
  const t = e.target.closest("button"); if (!t) return;
  const d = t.dataset;
  if (d.sex) { ui.form.sex = d.sex; document.querySelectorAll("[data-sex]").forEach(b => b.setAttribute("aria-pressed", b.dataset.sex === d.sex)); return showSignupErrors(); }
  if (d.tab) { ui.tab = d.tab; ui.popOpen = false; return render(); }
  if (d.chip) return void send(d.chip);
  if (d.day) { ui.day = d.day; return render(); }
  if (d.month) { const [y, m] = (ui.month || iso(new Date()).slice(0, 7)).split("-").map(Number); const x = new Date(y, m - 1 + Number(d.month), 1); ui.month = iso(x).slice(0, 7); return render(); }
  if (d.dose) {
    const on = !(S.intake[iso(new Date())] || {})[d.dose];
    api("/api/check", { key: d.dose, on }).then(r => { S = r.state; render(); }, err => toast(err.message));
    return;
  }
  if (d.del) { const [kind, id] = d.del.split(":"); return openDelete(kind, id); }
  switch (d.act) {
    case "to-signup": ui.screen = "signup"; ui.form = {}; ui.authErr = ""; return render();
    case "to-login": ui.screen = "login"; ui.authErr = ""; return render();
    case "logout": api("/api/logout", {}).catch(() => {}); return logoutLocal();
    case "pop": ui.popOpen = !ui.popOpen; if (ui.popOpen) { /* 열어 봤다고 읽음 처리하지 않는다: 체크해야 꺼진다 */ } return render();
    case "stop": if (ui.busy) ui.busy.abort(); return;
    case "chat-open": ui.chatOpen = true; ui.chatUnread = false; render(); scrollChat(); { const i = document.getElementById("chat-input"); if (i) i.focus(); } return;
    case "chat-close": ui.chatOpen = false; return render();
    case "tab-calendar": ui.tab = "calendar"; return render();
    case "share": ui.modal = { type: "share" }; return render();
    case "modal-close": {
      const m = ui.modal; ui.modal = null; render();
      if (m.type === "delete") api("/api/delete-keep", { kind: m.kind, id: m.id }).then(r => { S = r.state; render(); }, err => toast(err.message));
      return;
    }
    case "confirm-del": return void removeOnServer(ui.modal.kind, ui.modal.id, true);
    case "copy": { const txt = document.getElementById("share-text").textContent; (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => toast("복사했어요."), () => { const r = document.createRange(); r.selectNodeContents(document.getElementById("share-text")); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }); return; }
  }
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && ui.modal) { ui.modal = null; render(); } });

// 놓친 약 확인은 서버가 한다. 30초마다 받아 오고, 대화 중에는 건너뛴다.
setInterval(() => {
  if (!S || ui.screen !== "app" || ui.busy) return;
  refresh();
}, 30000);

render(); // 로그인을 기억하지 않는다: 열 때마다 시작 화면에서 출발하고, 기록은 계정에 남아 있다
