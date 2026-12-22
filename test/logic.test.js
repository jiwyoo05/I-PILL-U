// LLM이 부르는 도구의 판정과 기록, 프롬프트 조립을 확인한다. 
const assert = require("assert"), fs = require("fs");
global.DUR = require("../dur.js").buildDurIndex(__dirname + "/../data/prototype_dur.json");
const Y = require("../public/logic.js");
assert.equal(DUR.pairs.length, 75);
assert.equal(Object.keys(DUR.stems).length, 1079);
const now = new Date();
assert.equal(Y.findDrug("에스오메프라졸").name, "에스오메프라졸");
assert.equal(Y.findDrug("심바틴정 먹어도 돼?").code, "D000027"); // 파일의 제품명으로도 찾는다

const s = Y.exampleState(now), cards = [], asks = [];
const tools = Object.fromEntries(Y.makeTools(s, { card: c => cards.push(c), askDelete: (...a) => asks.push(a), changed() {} }).map(t => [t.name, t.execute]));

// DUR: 끊었어도 몸에 남은 약과 대조하고, 화면 카드는 코드가 만든다
let r = tools.check_dur({ drugs: [{ name: "심바스타틴" }] });
assert.equal(r.conflicts[0].with, "이트라코나졸");
assert.ok(r.conflicts[0].source.includes("몸에 남은"));
assert.equal(cards[0].type, "dur");
assert.ok(s.meds.some(m => m.name === "심바스타틴" && m.status === "planned"));
assert.equal(tools.check_dur({ drugs: [{ name: "로사르탄" }] }).conflicts.length, 0);
assert.equal(tools.check_dur({ drugs: [{ name: "모르는상품", ingredient: "심바스타틴" }] }).conflicts.length, 1); // 성분명으로도 찾는다

// 저장: 잘못된 값은 거르고, 끊으면 과거로 옮기며 증상도 고친다
assert.throws(() => tools.save_medication({ name: "x", times: ["아침"] }));
assert.throws(() => tools.save_medication({ name: "x", start: "지난달" }));
tools.save_medication({ name: "오메프라졸", status: "past", reason: "증상 완화" });
assert.equal(s.meds.find(m => m.name === "오메프라졸").status, "past");
assert.equal(s.symptoms.find(x => x.name === "속쓰림").status, "relieved");
tools.save_medication({ name: "클래리스로마이신", status: "current", symptom: "감기", dose: "250mg", times: ["20:00", "08:00"], days: 5 });
const cl = s.meds.find(m => m.name === "클래리스로마이신");
assert.deepEqual(cl.times, ["08:00", "20:00"]);
assert.equal(cl.end, Y.addDays(Y.iso(now), 4));

// 삭제: 위험하면 지우지 않고 확인 창으로 넘긴다
r = tools.request_delete({ kind: "med", name: "타이레놀" });
assert.equal(r.deleted, false);
assert.equal(asks.length, 1);
assert.ok(s.meds.some(m => m.name === "타이레놀"));
assert.equal(tools.request_delete({ kind: "med", name: "세티리진" }).deleted, true);

// LLM에게 복용 체크를 쓰는 도구가 없다: 체크해야만 먹은 것으로 기록된다
assert.ok(!Object.keys(tools).some(n => /dose|intake|taken/.test(n)));
const late = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 0);
const am = s.meds.find(m => m.name === "암로디핀");
delete (s.intake[Y.iso(now)] || {})[am.id + "@08:00"];
Y.runTracking(s, late);
assert.ok(s.notices.some(n => n.text.includes("암로디핀")));
Y.setChecked(s, Y.iso(now), am.id + "@08:00", true, late);
assert.ok(s.notices.find(n => n.text.includes("암로디핀")).read);

// 입력 턴: 지시로 시작하고 사용자 말로 끝나며, 오류 안내는 빠진다
s.chat.push({ role: "bot", sys: true, text: "오류" }, { role: "user", text: "안녕" });
const turns = Y.chatTurns(s, now);
assert.equal(turns[0].role, "user");
assert.ok(turns[0].content.includes("today_checklist"));
assert.equal(turns[turns.length - 1].content, "안녕");
assert.ok(!turns.some(t => t.content === "오류"));

// 빠른답 표시 분리, 스트리밍 중 덜 온 표시 숨김
assert.deepEqual(Y.splitChips("좋아요\n[[빠른답: 네 | 아니요]]"), { text: "좋아요", chips: ["네", "아니요"] });
assert.equal(Y.splitChips("좋아요\n[[빠른").text, "좋아요");
// 24시간 바: 복용 시각 표시, 시간 단위 반감기는 복용 뒤 1회, 하루 넘는 잔류 약은 오늘 내내
const b = Y.exampleState(new Date(2026, 9, 31, 15, 0));
const at15 = new Date(2026, 9, 31, 15, 0);
const rows = Y.dayBarRows(b, at15);
const ty = rows.find(r => r.med.name === "타이레놀");
assert.deepEqual(ty.doses.map(d => d.time), ["08:00", "13:00", "19:00"]);
assert.ok(ty.doses[0].done && !ty.doses[2].done);
assert.ok(ty.spans.some(x => x.plan && x.a === 19 && x.b === 21.5));
const itraRow = rows.find(r => r.med.name === "이트라코나졸");
assert.deepEqual([itraRow.spans[0].a, itraRow.spans[0].b], [0, 24]);
assert.ok(itraRow.remainH > 0);
assert.ok(!rows.some(r => r.med.name === "세티리진"), "다 빠진 약은 없다");
assert.ok(rows.every(r => r.spans.every(x => x.a >= 0 && x.b <= 24 && x.b > x.a)));
assert.ok(Y.avoidList(itraRow.med).includes("심바스타틴"));
assert.deepEqual(Y.avoidList(ty.med), []);
// 복용 주기: 이틀에 한 번이면 복용일에만 체크리스트에 뜬다
const e = Y.newState({ name: "a", age: 30, sex: "남성", height: 170, weight: 60 });
const today = new Date(2026, 9, 31, 15, 0), T = Y.iso(today);
Y.applyMed(e, { name: "아보다트", status: "current", symptom: "탈모", dose: "1정", times: ["08:00"], every_days: 2, start: T }, today);
const av = e.meds[0];
assert.equal(av.name, "두타스테리드");
assert.equal(av.halfH, 840);
assert.equal(Y.dosesOn(e, T, today).length, 1);
assert.equal(Y.dosesOn(e, Y.addDays(T, 1), today).length, 0);
assert.equal(Y.dosesOn(e, Y.addDays(T, 2), today).length, 1);
Y.setChecked(e, T, av.id + "@08:00", true, new Date(2026, 9, 31, 8, 0));
const off = new Date(2026, 10, 1, 15, 0);
const offRow = Y.dayBarRows(e, off).find(r => r.med === av);
assert.equal(offRow.doses.length, 0);
assert.deepEqual([offRow.spans[0].a, offRow.spans[0].b], [0, 24]); // 복용 없는 날에도 몸에 남아 있다
// 신고된 사례: 기록이 없어도 같이 물어본 두 약끼리 금기를 찾는다. 카드는 한 장, 금기는 한 번.
function fresh() { const st = Y.newState({ name: "a", age: 30, sex: "남성", height: 170, weight: 60 }), c = []; return { st, cards: () => c.list || [], t: Object.fromEntries(Y.makeTools(st, { card: x => { c.list = Y.mergeCard(c.list || [], x); }, askDelete() {}, changed() {} }).map(x => [x.name, x.execute])) }; }
let f = fresh();
r = f.t.check_dur({ drugs: [{ name: "심바틴정40밀리그람" }, { name: "노비르정" }] });
assert.equal(r.conflicts.length, 1, "심바틴 + 노비르");
assert.ok(r.conflicts[0].content.includes("횡문근융해증"));
assert.equal(f.cards().length, 1);
// LLM이 나눠서 두 번 불러도 찾아내고 카드는 한 장이다
f = fresh();
f.t.check_dur({ drugs: [{ name: "심바틴정40밀리그람" }] });
r = f.t.check_dur({ drugs: [{ name: "노비르정" }] });
assert.equal(r.conflicts.length, 1);
assert.equal(f.cards().length, 1);
assert.equal(f.cards()[0].result.conflicts.length, 1);

// 파일의 모든 금기 쌍을 성분명으로 물어 전부 찾아야 한다
let missed = [];
for (const [a, b] of DUR.pairs) {
  const g = fresh();
  const out = g.t.check_dur({ drugs: [{ name: DUR.ingr[a].ko[0] }, { name: DUR.ingr[b].ko[0] }] });
  if (!out.conflicts.length) missed.push([DUR.ingr[a].ko[0], DUR.ingr[b].ko[0]]);
}
assert.deepEqual(missed, []);
// 파일의 제품 이름 어간으로도 약을 찾는다
for (const [stem, code] of Object.entries(DUR.stems)) { const d = Y.findDrug(stem); assert.ok(d && d.code, stem); }

// 삭제하면 중복 기록과 이 약만의 증상이 캘린더 데이터에서도 사라진다
f = fresh();
f.t.save_medication({ name: "타이레놀", status: "current", symptom: "감기", times: ["08:00"], start: Y.iso(new Date()) });
f.t.check_dur({ drugs: [{ name: "타이레놀" }] });
Y.removeRecord(f.st, "med", f.st.meds[0].id);
assert.equal(f.st.meds.length, 0);
assert.equal(f.st.symptoms.length, 0);
// 지운 약은 LLM이 지난 대화를 보고 되살리지 못하고, 사용자가 다시 먹는다고 할 때만 저장된다
f = fresh();
f.t.save_medication({ name: "타이레놀", status: "current", times: ["08:00"] });
Y.removeRecord(f.st, "med", f.st.meds[0].id);
assert.throws(() => f.t.save_medication({ name: "타이레놀", status: "past" }));
assert.equal(f.st.meds.length, 0);
f.t.save_medication({ name: "타이레놀", status: "current", times: ["08:00"], added_again: true });
assert.equal(f.st.meds.length, 1);
console.log("ok");
