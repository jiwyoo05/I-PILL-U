// 서버 전체 흐름을 가짜 Gemini로 확인한다. 실제 Gemini는 부르지 않는다.
const assert = require("node:assert"), os = require("node:os"), path = require("node:path"), fs = require("node:fs");
const { createApp } = require("../server.js");
const { fakeLlm, toolCall } = require("./fake-llm.js");

const listen = s => new Promise(r => s.listen(0, "127.0.0.1", () => r(s.address().port)));
const close = s => new Promise(r => s.close(r));

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ipillu-"));
  let script = [];
  const gpt = fakeLlm(() => script.shift() || { content: "네." });
  const gptPort = await listen(gpt.server);
  const cfg = { dbPath: path.join(dir, "t.db"), llmKey: "sk-test-secret", llmModel: "test-model", llmBase: `http://127.0.0.1:${gptPort}`, cookieSecure: false, chatPerDay: 200, chatAllPerDay: 2000 };
  let app = createApp(cfg), port = await listen(app);

  const client = () => {
    let cookie = "";
    return async (method, url, body) => {
      const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { "Content-Type": "application/json", cookie }, body: body && JSON.stringify(body) });
      const sc = r.headers.get("set-cookie");
      if (sc) cookie = sc.split(";")[0];
      const text = await r.text();
      return { status: r.status, setCookie: sc, text, json: () => JSON.parse(text) };
    };
  };
  const signupBody = id => ({ id, pw: "pass-word-1", name: "민수", age: 30, sex: "남성", height: 170, weight: 65 });

  // 화면 파일과 DUR
  const a = client();
  assert.ok((await a("GET", "/")).text.includes("I PILL U"));
  assert.ok((await a("GET", "/dur.js")).text.startsWith("const DUR="));
  assert.equal((await a("GET", "/login-bg.webp")).status, 200);
  assert.equal((await a("GET", "/../server.js")).status, 404);
  assert.equal((await a("GET", "/.env")).status, 404);

  // 로그인 없이는 아무것도 못 한다
  assert.equal((await a("GET", "/api/state")).status, 401);
  assert.equal((await a("POST", "/api/chat", { text: "안녕" })).status, 401);

  // 가입: 빠진 항목은 서버에서도 막는다
  for (const k of ["id", "pw", "name", "age", "sex", "height", "weight"]) {
    const b = signupBody("user1"); delete b[k];
    assert.equal((await a("POST", "/api/signup", b)).status, 400, k);
  }
  const su = await a("POST", "/api/signup", signupBody("user1"));
  assert.equal(su.status, 200);
  assert.match(su.setCookie, /HttpOnly/);
  assert.ok(!su.text.includes("pass-word-1"));
  assert.ok(su.json().state.chat[0].text.includes("민수님"));
  assert.equal((await client()("POST", "/api/signup", signupBody("user1"))).status, 409);

  // 비밀번호 틀림, 로그아웃, 다시 로그인
  const b = client();
  assert.equal((await b("POST", "/api/login", { id: "user1", pw: "wrong-pass" })).status, 401);
  assert.equal((await b("POST", "/api/login", { id: "nobody", pw: "wrong-pass" })).status, 401);
  assert.equal((await b("POST", "/api/login", { id: "user1", pw: "pass-word-1" })).status, 200);
  assert.equal((await b("POST", "/api/logout", {})).status, 200);
  assert.equal((await b("GET", "/api/state")).status, 401);

  // 대화: key는 Gemini로만 가고, 도구로 저장되고, 금기는 코드가 판정해 카드로 나온다
  script = [toolCall("check_dur", { drugs: [{ name: "심바틴정40밀리그람" }, { name: "노비르정" }] }), { content: "같이 드시면 안 돼요.\n[[빠른답: 왜요? | 다른 약은?]]" }];
  let res = (await a("POST", "/api/chat", { text: "심바틴이랑 노비르 같이 먹어도 돼?" })).json();
  assert.equal(gpt.requests[0].auth, "Bearer sk-test-secret");
  assert.equal(gpt.requests[0].url, "/chat/completions");
  assert.equal(gpt.requests[0].body.model, "test-model");
  assert.equal(gpt.requests[0].body.messages[0].role, "system");
  assert.equal(gpt.requests[1].body.messages.at(-1).role, "tool");
  let last = res.state.chat.at(-1);
  assert.equal(last.text, "같이 드시면 안 돼요.");
  assert.deepEqual(last.chips, ["왜요?", "다른 약은?"]);
  assert.equal(last.cards[0].result.conflicts.length, 1);
  assert.ok(!JSON.stringify(res).includes("sk-test-secret"));

  // Gemini 호환 규칙: 인자 없는 도구에는 parameters가 없고, 도구 호출의 서명을 다음 요청에 그대로 돌려준다
  const toolDefs = gpt.requests[0].body.tools.map(x => x.function);
  assert.ok(!("parameters" in toolDefs.find(x => x.name === "show_checklist")));
  assert.ok(toolDefs.find(x => x.name === "check_dur").parameters);
  const signed = toolCall("show_checklist", {});
  signed.tool_calls[0].extra_content = { google: { thought_signature: "sig-1" } };
  script = [signed, { content: "체크해 주세요." }];
  await a("POST", "/api/chat", { text: "먹었어" });
  assert.equal(gpt.requests.at(-1).body.messages.find(m => m.tool_calls).tool_calls[0].extra_content.google.thought_signature, "sig-1");

  // 약 저장 후 체크: 오늘 목록에 있는 약만 체크된다
  script = [toolCall("save_medication", { name: "타이레놀", status: "current", symptom: "감기", dose: "1정", times: ["08:00"], start: new Date().toISOString().slice(0, 10) }), { content: "저장했어요." }];
  res = (await a("POST", "/api/chat", { text: "타이레놀 먹어" })).json();
  const med = res.state.meds.find(m => m.name === "타이레놀");
  assert.ok(med);
  assert.equal((await a("POST", "/api/check", { key: "x@08:00", on: true })).status, 404);
  res = (await a("POST", "/api/check", { key: `${med.id}@08:00`, on: true })).json();
  assert.equal(Object.keys(Object.values(res.state.intake)[0]).length, 1);

  // 다른 사용자는 내 기록을 못 건드린다
  const c = client();
  await c("POST", "/api/signup", signupBody("user2"));
  assert.equal((await c("GET", "/api/state")).json().state.meds.length, 0);
  assert.equal((await c("POST", "/api/delete", { kind: "med", id: med.id, confirm: true })).status, 404);

  // 삭제: 위험하면 확인 전에는 지워지지 않고, 확인 창 정보가 온다
  assert.equal((await a("POST", "/api/delete", { kind: "med", id: med.id })).status, 409);
  script = [toolCall("request_delete", { kind: "med", name: "타이레놀" }), { content: "확인 창에서 골라 주세요." }];
  res = (await a("POST", "/api/chat", { text: "타이레놀 지워줘" })).json();
  assert.equal(res.modal.name, "타이레놀");
  assert.ok(res.state.meds.some(m => m.id === med.id));
  res = (await a("POST", "/api/delete-keep", { kind: "med", id: med.id })).json();
  assert.ok(res.state.chat.at(-1).text.includes("그대로"));
  res = (await a("POST", "/api/delete", { kind: "med", id: med.id, confirm: true })).json();
  assert.ok(!res.state.meds.some(m => m.id === med.id));

  // Gemini 오류는 이유를 안내하고, 대화를 막지 않는다
  script = [{ status: 401 }];
  res = (await a("POST", "/api/chat", { text: "안녕" })).json();
  assert.ok(res.state.chat.at(-1).text.includes("API key"));
  assert.ok(res.state.chat.at(-1).sys);
  script = [{ status: 400, detail: "API key not valid" }];
  res = (await a("POST", "/api/chat", { text: "안녕" })).json();
  assert.ok(res.state.chat.at(-1).text.includes("API key"), "Gemini는 잘못된 key를 400으로 준다");
  script = [{ status: 429 }];
  res = (await a("POST", "/api/chat", { text: "안녕" })).json();
  assert.ok(res.state.chat.at(-1).text.includes("한도"));
  assert.ok(!gpt.requests.at(-1).body.messages.some(m => (m.content || "").includes("API key가 올바르지")), "오류 안내는 Gemini로 보내지 않는다");

  // 잘못된 요청
  assert.equal((await a("POST", "/api/chat", { text: "" })).status, 400);
  assert.equal((await a("POST", "/api/chat", { text: "가".repeat(2001) })).status, 400);
  const raw = await fetch(`http://127.0.0.1:${port}/api/login`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" });
  assert.equal(raw.status, 415);

  // 서버를 껐다 켜도 기록과 비밀번호가 남는다
  await close(app);
  app = createApp(cfg); port = await listen(app);
  const d = client();
  res = (await d("POST", "/api/login", { id: "user1", pw: "pass-word-1" })).json();
  assert.ok(res.state.meds.some(m => m.name === "심바틴"));

  // key가 없으면 원인을 말한다
  await close(app);
  app = createApp({ ...cfg, llmKey: "" }); port = await listen(app);
  const e = client();
  await e("POST", "/api/login", { id: "user1", pw: "pass-word-1" });
  const noKey = await e("POST", "/api/chat", { text: "안녕" });
  assert.equal(noKey.status, 503);
  assert.ok(noKey.json().error.includes("GEMINI_API_KEY"));

  await close(app); await close(gpt.server);
  console.log("server ok");
})().catch(e => { console.error(e); process.exit(1); });
