// prototype_dur.json을 읽어 금기 쌍과 제품 이름 색인을 만든다. 서버가 켜질 때 한 번 돈다.
const fs = require("node:fs");

const STEM = /^(.*?)(\d|정|캡슐|주사|주$|시럽|크림|겔|연고|플라스타|패취|패치|액|과립|$)/;

function buildDurIndex(file) {
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const ingr = {}, pairs = new Map(), stems = {}, clash = new Set();
  const add = (code, ko, en, item) => {
    (ingr[code] ||= { ko: new Set(), en }).ko.add(ko);
    const s = item.split("(")[0].trim().match(STEM)[1].trim();
    if (s.length >= 3) {
      if (stems[s] && stems[s] !== code) clash.add(s);
      stems[s] = code;
    }
  };
  for (const i of d.items) {
    add(i.INGR_CODE, i.INGR_KOR_NAME, i.INGR_ENG_NAME, i.ITEM_NAME);
    add(i.MIXTURE_INGR_CODE, i.MIXTURE_INGR_KOR_NAME, i.MIXTURE_INGR_ENG_NAME, i.MIXTURE_ITEM_NAME);
    pairs.set(`${i.INGR_CODE}|${i.MIXTURE_INGR_CODE}`, [i.INGR_CODE, i.MIXTURE_INGR_CODE, i.PROHBT_CONTENT.trim(), i.REMARK]);
  }
  for (const s of clash) delete stems[s];
  const m = d.metadata;
  return {
    meta: { source: m.source, no_match_meaning: m.no_match_meaning, warnings: m.warnings, selected_records: m.selected_records, selected_pair_groups: m.selected_pair_groups },
    ingr: Object.fromEntries(Object.entries(ingr).map(([k, v]) => [k, { ko: [...v.ko].sort(), en: v.en }])),
    pairs: [...pairs.values()],
    stems,
  };
}

module.exports = { buildDurIndex };
