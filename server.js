// I PILL U 서버: 로그인, 사용자별 기록 저장, Gemini 호출. 외부 패키지 없이 Node만으로 돈다.
process.env.TZ ||= "Asia/Seoul"; // 복용 시각과 "오늘"은 서버가 어디 있든 한국 시간으로 계산한다

const http = require("node:http"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { promisify } = require("node:util");
const { DatabaseSync } = require("node:sqlite");
const { buildDurIndex } = require("./dur.js");

globalThis.DUR = buildDurIndex(path.join(__dirname, "data", "prototype_dur.json"));
const L = require("./public/logic.js");

const scrypt = promisify(crypto.scrypt);
const SESSION_MS = 12 * 36e5, MAX_BODY = 64 * 1024, MAX_ROUNDS = 6, MAX_CHAT_KEPT = 300;
const STATIC = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/logic.js": ["logic.js", "text/javascript"], "/style.css": ["style.css", "text/css"], "/login-bg.webp": ["login-bg.webp", "image/webp"] };
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function createApp(cfg) {
  const db = new DatabaseSync(cfg.dbPath);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);`);
  const sha = s => crypto.createHash("sha256").update(s).digest("hex");
  const durScript = "const DUR=" + JSON.stringify(DUR) + ";";

  // shortcut: 횟수 제한을 메모리에 둔다. 서버를 여러 대로 늘리면 Redis 같은 공용 저장소로 옮긴다.
  const hits = new Map();
  function limit(key, max, windowMs) {
    const now = Date.now(), h = hits.get(key);
    if (!h || h.until < now) { hits.set(key, { n: 1, until: now + windowMs }); return; }
    if (++h.n > max) throw new HttpError(429, "요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.");
  }

  // 같은 사용자의 요청은 한 줄로 처리한다. 대화 중 체크가 저장을 덮어쓰지 않게 하기 위해서다.
  const queues = new Map();
  function withUser(id, fn) {
    const run = (queues.get(id) || Promise.resolve()).catch(() => {}).then(fn);
    queues.set(id, run);
    return run;
  }
  const load = id => JSON.parse(db.prepare("SELECT state FROM users WHERE id=?").get(id).state);
  const store = (id, st) => {
    st.chat = st.chat.slice(-MAX_CHAT_KEPT);
    db.prepare("UPDATE users SET state=? WHERE id=?").run(JSON.stringify(st), id);
  };

  async function hashPw(pw, salt) { return (await scrypt(pw, salt, 64)).toString("hex"); }

  function startSession(res, id) {
    const token = crypto.randomBytes(32).toString("hex");
    db.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now());
    db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(sha(token), id, Date.now() + SESSION_MS);
    res.setHeader("Set-Cookie", `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}${cfg.cookieSecure ? "; Secure" : ""}`);
  }
  function sessionToken(req) {
    const m = (req.headers.cookie || "").match(/(?:^|;\s*)sid=([0-9a-f]{64})/);
    return m && m[1];
  }
  function userOf(req) {
    const token = sessionToken(req);
    const row = token && db.prepare("SELECT user_id, expires FROM sessions WHERE token_hash=?").get(sha(token));
    if (!row || row.expires < Date.now()) throw new HttpError(401, "다시 로그인해 주세요.");
    return row.user_id;
  }

  function readJson(req) {
    if (!/^application\/json/.test(req.headers["content-type"] || "")) throw new HttpError(415, "JSON으로 보내 주세요.");
    return new Promise((resolve, reject) => {
      let size = 0; const parts = [];
      req.on("data", c => {
        size += c.length;
        if (size > MAX_BODY) { reject(new HttpError(413, "내용이 너무 길어요.")); req.destroy(); } else parts.push(c);
      });
      req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(parts).toString() || "{}")); } catch { reject(new HttpError(400, "요청 형식이 잘못됐어요.")); } });
      req.on("error", reject);
    });
  }

  function validateSignup(b) {
    const inRange = (v, a, z) => Number.isFinite(+v) && +v >= a && +v <= z;
    if (typeof b.id !== "string" || !/^\S{4,32}$/.test(b.id)) return "ID는 공백 없이 4~32자로 입력하세요.";
    if (typeof b.pw !== "string" || b.pw.length < 8 || b.pw.length > 128) return "PW는 8~128자로 입력하세요.";
    if (typeof b.name !== "string" || !b.name.trim() || b.name.length > 30) return "이름을 30자 이내로 입력하세요.";
    if (!inRange(b.age, 1, 120)) return "나이를 1~120 사이로 입력하세요.";
    if (!["여성", "남성"].includes(b.sex)) return "성별을 선택하세요.";
    if (!inRange(b.height, 50, 250)) return "키를 50~250cm로 입력하세요.";
    if (!inRange(b.weight, 10, 400)) return "몸무게를 10~400kg으로 입력하세요.";
    return null;
  }

  async function askLlm(body, signal) {
    let r;
    try {
      r = await fetch(`${cfg.llmBase}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.llmKey}` },
        body: JSON.stringify({ model: cfg.llmModel, ...body }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new HttpError(502, "Gemini 서버에 연결하지 못했어요. 잠시 뒤 다시 보내 주세요.");
    }
    if (!r.ok) {
      const detail = await r.text().catch(() => "");
      console.error(`Gemini 오류 ${r.status}: ${detail.slice(0, 300)}`);
      // Gemini는 잘못된 key를 401이 아니라 400으로 돌려주기도 한다
      if (r.status === 401 || r.status === 403 || /API.?key/i.test(detail)) throw new HttpError(502, "Gemini API key가 올바르지 않아요. .env의 GEMINI_API_KEY를 확인해 주세요.");
      if (r.status === 404) throw new HttpError(502, `Gemini 모델(${cfg.llmModel})을 쓸 수 없어요. .env의 GEMINI_MODEL을 확인해 주세요.`);
      if (r.status === 429) throw new HttpError(502, "Gemini 사용 한도를 넘었어요. 잠시 뒤 다시 보내거나 Google AI Studio의 요금제를 확인해 주세요.");
      throw new HttpError(502, "Gemini가 답하지 못했어요. 다시 보내 주세요.");
    }
    return (await r.json()).choices[0];
  }

  // 말은 Gemini가, 판정과 기록은 logic.js의 도구가 맡는다.
  async function chat(st, text, signal) {
    let modal = null;
    st.chat.push({ role: "user", text });
    const now = new Date(), turns = L.chatTurns(st, now);
    const messages = [{ role: "system", content: turns[0].content }, ...turns.slice(1)];
    let cards = [];
    const tools = L.makeTools(st, {
      card: c => { cards = L.mergeCard(cards, c); },
      askDelete: (kind, id, name, reasons) => { modal = { type: "delete", kind, id, name, reasons }; },
      changed() {},
    });
    const schema = tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, ...(t.inputSchema ? { parameters: t.inputSchema } : {}) } })); // 인자 없는 도구는 parameters를 뺀다: Gemini가 빈 properties를 거부할 수 있다
    try {
      for (let round = 0; ; round++) {
        const choice = await askLlm({ messages, tools: schema, tool_choice: round + 1 >= MAX_ROUNDS ? "none" : "auto" }, signal);
        const msg = choice.message;
        if (msg.tool_calls && msg.tool_calls.length && round + 1 < MAX_ROUNDS) {
          messages.push(msg);
          for (const call of msg.tool_calls) {
            let out;
            try {
              const tool = tools.find(t => t.name === call.function.name);
              if (!tool) throw new Error("없는 도구입니다");
              out = tool.execute(JSON.parse(call.function.arguments || "{}"));
            } catch (e) { out = "Error: " + e.message; }
            messages.push({ role: "tool", tool_call_id: call.id, content: typeof out === "string" ? out : JSON.stringify(out) });
          }
          continue;
        }
        const parts = L.splitChips(msg.content || "");
        if (!parts.text && !cards.length) throw new HttpError(502, "Gemini가 빈 답을 보냈어요. 다시 보내 주세요.");
        st.chat.push({ role: "bot", text: parts.text, chips: parts.chips, cards });
        if (choice.finish_reason === "length") st.chat.push({ role: "bot", sys: true, text: "답이 길어서 중간에 잘렸어요. 나눠서 물어봐 주세요." });
        return modal;
      }
    } catch (e) {
      if (signal.aborted) return modal; // 사용자가 멈췄다. 그때까지 도구가 한 기록은 남는다.
      if (cards.length) st.chat.push({ role: "bot", text: "", cards }); // DUR 결과는 답변이 실패해도 보여 준다
      st.chat.push({ role: "bot", sys: true, tone: "danger", text: e instanceof HttpError ? e.message : "답하지 못했어요. 다시 보내 주세요." });
      if (!(e instanceof HttpError)) console.error(e);
      return modal;
    }
  }

  const recordName = (st, kind, id) => {
    const rec = kind === "med" ? st.meds.find(m => m.id === id) : kind === "symptom" ? st.symptoms.find(s => s.id === id) : null;
    if (!rec) throw new HttpError(404, "그런 기록이 없어요.");
    return rec.name;
  };

  async function api(req, res, route) {
    const ip = req.socket.remoteAddress;
    if (route === "GET /api/state") {
      const id = userOf(req);
      return withUser(id, () => { const st = load(id); if (L.runTracking(st, new Date())) store(id, st); return { state: st }; });
    }
    if (req.method !== "POST") throw new HttpError(404, "없는 주소예요.");
    const b = await readJson(req);

    if (route === "POST /api/signup") {
      limit(`signup:${ip}`, 10, 36e5);
      const problem = validateSignup(b);
      if (problem) throw new HttpError(400, problem);
      const salt = crypto.randomBytes(16).toString("hex"), hash = await hashPw(b.pw, salt);
      const st = L.newState({ id: b.id, name: b.name.trim(), age: +b.age, sex: b.sex, height: +b.height, weight: +b.weight });
      L.startOnboarding(st);
      try {
        db.prepare("INSERT INTO users VALUES (?,?,?,?)").run(b.id, salt, hash, JSON.stringify(st));
      } catch (e) {
        if (/UNIQUE/.test(e.message)) throw new HttpError(409, "이미 쓰고 있는 ID예요. 다른 ID를 입력하세요.");
        throw e;
      }
      startSession(res, b.id);
      return { state: st };
    }
    if (route === "POST /api/login") {
      limit(`login:${ip}`, 20, 6e4);
      const u = typeof b.id === "string" && db.prepare("SELECT * FROM users WHERE id=?").get(b.id);
      // 없는 ID도 같은 시간이 걸리게 해서 ID 존재 여부가 드러나지 않게 한다
      const hash = Buffer.from(await hashPw(String(b.pw || "").slice(0, 128), u ? u.salt : "0".repeat(32)), "hex");
      if (!u || !crypto.timingSafeEqual(hash, Buffer.from(u.hash, "hex"))) throw new HttpError(401, "ID 또는 PW가 맞지 않아요. 다시 확인해 주세요.");
      startSession(res, u.id);
      return withUser(u.id, () => { const st = load(u.id); if (L.runTracking(st, new Date())) store(u.id, st); return { state: st }; });
    }
    if (route === "POST /api/logout") {
      const token = sessionToken(req);
      if (token) db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sha(token));
      res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
      return { ok: true };
    }

    const id = userOf(req);
    if (route === "POST /api/check") {
      return withUser(id, () => {
        const st = load(id), now = new Date(), day = L.iso(now);
        if (!L.dosesOn(st, day, now).some(d => d.key === b.key)) throw new HttpError(404, "오늘 먹을 약 목록에 없어요.");
        L.setChecked(st, day, b.key, !!b.on, now);
        store(id, st);
        return { state: st };
      });
    }
    if (route === "POST /api/delete") {
      return withUser(id, () => {
        const st = load(id), name = recordName(st, b.kind, b.id), reasons = L.deleteRisk(st, b.kind, b.id, new Date());
        if (reasons.length && !b.confirm) throw new HttpError(409, "삭제 확인이 필요해요.");
        L.removeRecord(st, b.kind, b.id);
        L.say(st, `${name} 기록을 삭제했어요.`);
        store(id, st);
        return { state: st, deleted: name };
      });
    }
    if (route === "POST /api/delete-keep") {
      return withUser(id, () => {
        const st = load(id);
        L.say(st, `${recordName(st, b.kind, b.id)} 기록을 그대로 뒀어요.`);
        store(id, st);
        return { state: st };
      });
    }
    if (route === "POST /api/chat") {
      const text = typeof b.text === "string" ? b.text.trim() : "";
      if (!text || text.length > 2000) throw new HttpError(400, "메시지는 1~2000자로 보내 주세요.");
      if (!cfg.llmKey) throw new HttpError(503, "서버에 Gemini API key가 없어요. .env의 GEMINI_API_KEY를 넣고 서버를 다시 켜 주세요.");
      limit(`chat:${id}`, 20, 6e4);
      limit(`chatday:${id}`, cfg.chatPerDay, 864e5);
      limit("chatall", cfg.chatAllPerDay, 864e5);
      const ctl = new AbortController();
      res.on("close", () => { if (!res.writableEnded) ctl.abort(); });
      return withUser(id, async () => {
        const st = load(id), modal = await chat(st, text, ctl.signal);
        store(id, st);
        return { state: st, modal };
      });
    }
    throw new HttpError(404, "없는 주소예요.");
  }

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const url = new URL(req.url, "http://localhost").pathname, route = `${req.method} ${url}`;
    if (url === "/dur.js" && req.method === "GET") { res.setHeader("Content-Type", "text/javascript; charset=utf-8"); return res.end(durScript); }
    if (STATIC[url] && req.method === "GET") {
      res.setHeader("Content-Type", `${STATIC[url][1]}; charset=utf-8`);
      return fs.createReadStream(path.join(__dirname, "public", STATIC[url][0])).pipe(res);
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    try {
      if (!url.startsWith("/api/")) throw new HttpError(404, "없는 주소예요.");
      res.end(JSON.stringify(await api(req, res, route)));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      res.statusCode = e instanceof HttpError ? e.status : 500;
      res.end(JSON.stringify({ error: e instanceof HttpError ? e.message : "서버 오류가 났어요. 다시 시도해 주세요." }));
    }
  });
  server.on("close", () => db.close());
  return server;
}

if (require.main === module) {
  const env = process.env, port = Number(env.PORT || 3000), host = env.HOST || "127.0.0.1";
  const server = createApp({
    dbPath: env.DB_PATH || path.join(__dirname, "data", "app.db"),
    llmKey: env.GEMINI_API_KEY || "",
    llmModel: env.GEMINI_MODEL || "gemini-3.8-flash",
    llmBase: (env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/$/, ""),
    cookieSecure: env.COOKIE_SECURE === "true",
    chatPerDay: Number(env.CHAT_PER_DAY || 200),
    chatAllPerDay: Number(env.CHAT_ALL_PER_DAY || 2000),
  });
  server.listen(port, host, () => {
    console.log(`I PILL U 서버 실행 중: http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
    if (!env.GEMINI_API_KEY) console.log("주의: GEMINI_API_KEY가 없어 챗봇이 답하지 못합니다. .env에 넣고 다시 켜 주세요.");
  });
}

module.exports = { createApp };
