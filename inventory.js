const STOCK_FIELDS = ["deskLines", "chairLines", "discardDeskLines", "discardChairLines", "needDeskLines", "needChairLines"];
const STOCK_LABELS = ["机", "椅子"];
const CURRENT_FIELDS = STOCK_FIELDS.slice(0, 2);
const DISCARD_FIELDS = STOCK_FIELDS.slice(2, 4);
const NEED_FIELDS = STOCK_FIELDS.slice(4);

function stockCounts(lines) {
  const counts = new Map();
  for (const line of Object.values(lines || {})) {
    if (!line || typeof line.size !== "string") continue;
    const count = Number(line.count);
    if (!Number.isSafeInteger(count) || count < 0 || (!count && !line.confirmed)) continue;
    counts.set(line.size, (counts.get(line.size) ?? 0) + count);
  }
  return counts;
}

function countLines(counts) {
  return [...counts].map(([size, count]) => ({size, count, confirmed:true}));
}

function mergeStockRecord(remote, before, after) {
  const merged = {...remote, id:after.id};
  for (const field of STOCK_FIELDS) {
    const oldCounts = stockCounts(before[field]);
    const newCounts = stockCounts(after[field]);
    const changed = [...new Set([...oldCounts.keys(), ...newCounts.keys()])]
      .filter(size => oldCounts.get(size) !== newCounts.get(size));
    if (!changed.length) continue;
    const current = stockCounts(remote[field]);
    for (const size of changed) {
      if (newCounts.has(size)) current.set(size, newCounts.get(size));
      else current.delete(size);
    }
    merged[field] = countLines(current);
  }
  return merged;
}

function stockPlanSignature() {
  return JSON.stringify(STATE.stocks.map(stock => [String(stock.id), ...STOCK_FIELDS.map(field =>
    [...stockCounts(stock[field])].sort(([a], [b]) => a.localeCompare(b))
  )]).sort(([a], [b]) => a.localeCompare(b)));
}

function usableStock(stock, item) {
  const counts = stockCounts(stock[CURRENT_FIELDS[item]]);
  for (const [size, discard] of stockCounts(stock[DISCARD_FIELDS[item]])) {
    if (counts.has(size)) counts.set(size, Math.max(0, counts.get(size) - discard));
  }
  return counts;
}

function renderInventoryPanel(panelNumber) {
  const panel = document.getElementById(`panel-${panelNumber}`);
  const coordinator = panelNumber === 10;
  const all = panelNumber === 2 || coordinator;
  const rooms = orderedRooms();
  const form = h("form", {className:"inventory-form"});
  const notice = h("p", {className:"room-management-error", role:"alert"});
  const edits = [];
  const markDirty = () => { form.dataset.dirty = "true"; notice.textContent = ""; };
  form.addEventListener("input", markDirty);
  const sizes = [...new Set([...SIZES, ...STATE.stocks.flatMap(stock =>
    STOCK_FIELDS.flatMap(field => [...stockCounts(stock[field]).keys()]))])];
  const sizeLabel = size => size === "廃棄" ? size : size + "号";
  const roomLabel = (room, next) => next ? room.nw || `未設定（旧：${room.old}）` : room.old;

  function countTable(field, item, next) {
    const body = h("tbody");
    for (const room of rooms) {
      if (next && room.type !== "normal") continue;
      const original = stockCounts(getStock(room.id)[field]);
      const name = roomLabel(room, next);
      const cells = sizes.map(size => {
        const input = h("input", {type:"number", min:"0", max:String(Number.MAX_SAFE_INTEGER), step:"1",
          inputmode:"numeric", value:original.get(size) ?? "", "aria-label":`${room.floor} ${name} ${STOCK_LABELS[item]} ${sizeLabel(size)}`});
        edits.push({
          roomId:room.id, field, original:new Map([[size, original.get(size)]]),
          read:() => new Map([[size, input.value === "" ? undefined : input.valueAsNumber]])
        });
        return h("td", {}, input);
      });
      body.appendChild(h("tr", {}, h("th", {scope:"row"}, name, h("small", {}, room.floor)), ...cells));
    }
    return div("inventory-scroll", h("table", {className:"inventory-table"},
      h("caption", {}, STOCK_LABELS[item]),
      h("thead", {}, h("tr", {}, h("th", {scope:"col"}, next ? "新教室" : "旧教室"),
        ...sizes.map(size => h("th", {scope:"col"}, sizeLabel(size))))), body));
  }

  function discardEditor(room, field, item) {
    const original = stockCounts(getStock(room.id)[field]);
    const entries = div("inventory-discard-lines");
    function add(size = sizes[0], count = 1) {
      const sizeSelect = schoolSelect(sizes.map(value => [value, sizeLabel(value)]), size);
      sizeSelect.setAttribute("aria-label", `${STOCK_LABELS[item]}の廃棄号数`);
      const choices = Array.from({length:100}, (_, index) => [String(index + 1), `${index + 1}台`]);
      if (count > 100) choices.push([String(count), `${count}台`]);
      const countSelect = schoolSelect(choices, String(count));
      countSelect.setAttribute("aria-label", `${STOCK_LABELS[item]}の廃棄台数`);
      const row = div("inventory-discard-line", sizeSelect, countSelect);
      row.appendChild(h("button", {type:"button", className:"btn ghost", onClick:() => {
        row.remove();
        markDirty();
      }}, "削除"));
      entries.appendChild(row);
    }
    for (const [size, count] of original) if (count > 0) add(size, count);
    edits.push({roomId:room.id, field, original, read:() => {
      const result = new Map();
      for (const row of entries.children) {
        const [size, count] = row.querySelectorAll("select");
        result.set(size.value, (result.get(size.value) || 0) + Number(count.value));
      }
      return result;
    }});
    return div("inventory-discard-item", h("h4", {}, STOCK_LABELS[item]), entries,
      h("button", {type:"button", className:"btn ghost", onClick:() => {
        add();
        markDirty();
        entries.lastElementChild.querySelector("select").focus();
      }}, "＋ 廃棄を追加"));
  }

  const current = h("section", {className:"inventory-section"}, h("h3", {}, "現在の在庫"),
    h("p", {}, "廃棄予定分も含めた実数を入力します。空欄は未確認、0は確認済みです。"),
    ...CURRENT_FIELDS.map((field, item) => countTable(field, item, false)));
  const discards = h("section", {className:"inventory-section"}, h("h3", {}, "廃棄予定"));
  for (const room of rooms) {
    discards.appendChild(h("details", {className:"inventory-room-discard"},
      h("summary", {}, `${room.old}（${room.floor}）`),
      div("inventory-discard-grid", ...DISCARD_FIELDS.map((field, item) => discardEditor(room, field, item)))));
  }
  form.append(current, discards);
  if (all) form.appendChild(h("section", {className:"inventory-section"}, h("h3", {}, "新年度の必要数"),
    ...NEED_FIELDS.map((field, item) => countTable(field, item, true))));

  form.addEventListener("submit", event => {
    event.preventDefault();
    const changes = new Map();
    for (const {roomId, field, original, read} of edits) {
      const next = read();
      for (const size of new Set([...original.keys(), ...next.keys()])) {
        const value = next.get(size);
        if (value === original.get(size)) continue;
        if (!STATE.rooms.some(room => room.id === roomId)) {
          notice.textContent = "編集中の教室が別の端末で削除されました。画面を開き直してください。";
          notice.scrollIntoView({block:"center"});
          return;
        }
        if (!changes.has(roomId)) changes.set(roomId, {});
        const fields = changes.get(roomId);
        fields[field] ||= stockCounts(getStock(roomId)[field]);
        if (value === undefined) fields[field].delete(size);
        else fields[field].set(size, value);
      }
    }
    if (changes.size && STATE.aiPlan && !STATE.aiPlanStock) STATE.aiPlanStock = stockPlanSignature();
    for (const [id, fields] of changes) {
      const stock = STATE.stocks.find(entry => entry.id === id);
      const data = Object.fromEntries(Object.entries(fields).map(([field, counts]) => [field, countLines(counts)]));
      if (stock) Object.assign(stock, data);
      else STATE.stocks.push({id, ...data});
    }
    saveAndSync();
    showToast(changes.size ? "入力内容を反映しました" : "保存する変更はありません");
  });
  form.append(notice, h("button", {type:"submit", className:"btn layout-save"}, "変更を保存"));
  panel.replaceChildren(h("header", {className:"layout-heading"}, h("h2", {},
    coordinator ? "取りまとめ担当者用" : panelNumber === 2 ? "在庫入力" : "机・椅子の数を入力")), form);
}

function renderWorkspacePicker() {
  document.getElementById("panel-8").replaceChildren(h("h2", {}, "作業を選ぶ"),
    div("workspace-choices",
      h("button", {className:"workspace-choice", type:"button", onClick:() => goTab(9)},
        h("strong", {}, "机・椅子の数を入力"), h("span", {}, "教室ごとの台数と廃棄予定")),
      h("button", {className:"workspace-choice", type:"button", onClick:() => goTab(10)},
        h("strong", {}, "取りまとめ担当者用"), h("span", {}, "現在の在庫の確認と新年度の必要数"))));
}
