// 테스트용 가짜 Gemini 서버. 받은 요청을 적어 두고, 정해진 답을 순서대로 돌려준다.
const http = require("node:http");

function fakeLlm(reply) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", c => { body += c; });
    req.on("end", () => {
      const json = JSON.parse(body);
      requests.push({ auth: req.headers.authorization, url: req.url, body: json });
      const out = reply(json, requests.length);
      res.statusCode = out.status || 200;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(out.status ? { error: { message: out.detail || "fake" } } : { choices: [{ finish_reason: out.finish_reason || "stop", message: { role: "assistant", ...out } }] }));
    });
  });
  return { server, requests };
}

const toolCall = (name, args) => ({ content: null, tool_calls: [{ id: "call_" + name, type: "function", function: { name, arguments: JSON.stringify(args) } }] });

module.exports = { fakeLlm, toolCall };
