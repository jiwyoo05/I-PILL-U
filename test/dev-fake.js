// key 없이 화면을 확인할 때 쓴다: 임시 DB와 가짜 Gemini로 서버를 켠다. node test/dev-fake.js
const os = require("node:os"), path = require("node:path"), fs = require("node:fs");
const { createApp } = require("../server.js");
const { fakeLlm, toolCall } = require("./fake-llm.js");

let step = 0;
const gpt = fakeLlm(body => {
  const lastUser = body.messages.filter(m => m.role === "user").at(-1).content;
  if (body.messages.at(-1).role === "tool") return { content: "기록을 확인했어요. (가짜 Gemini 응답)\n[[빠른답: 오늘 상태 어때? | 더 없어요]]" };
  if (/같이|먹어도/.test(lastUser)) return toolCall("check_dur", { drugs: [{ name: "심바틴정" }, { name: "노비르정" }] });
  if (/지워|삭제/.test(lastUser)) return toolCall("request_delete", { kind: "med", name: "타이레놀" });
  if (/더 없/.test(lastUser)) return toolCall("finish_onboarding", {});
  step++;
  return toolCall("save_medication", { name: "타이레놀", status: "current", symptom: "감기", dose: "1정", times: ["08:00", "13:00", "19:00"], days: 5 });
});

gpt.server.listen(0, "127.0.0.1", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ipillu-dev-"));
  createApp({ dbPath: path.join(dir, "dev.db"), llmKey: "fake", llmModel: "fake", llmBase: `http://127.0.0.1:${gpt.server.address().port}`, cookieSecure: false, chatPerDay: 200, chatAllPerDay: 2000 })
    .listen(Number(process.env.PORT || 3100), "127.0.0.1", () => console.log("가짜 Gemini 서버 실행 중"));
});
