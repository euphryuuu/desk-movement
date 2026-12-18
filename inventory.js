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

function stockInputCounts(stock, field) {
  const item = CURRENT_FIELDS.indexOf(field);
  return item < 0 ? stockCounts(stock[field]) : usableStock(stock, item);
}

function stockWithEdits(stock, edits) {
  const result = {...stock};
  const apply = (counts, changes) => {
    for (const [size, value] of changes || []) {
      if (value === undefined) counts.delete(size);
      else counts.set(size, value);
    }
    return counts;
  };

  for (const field of [...DISCARD_FIELDS, ...NEED_FIELDS]) {
    if (edits[field]) result[field] = countLines(apply(stockCounts(stock[field]), edits[field]));
  }
  for (const [item, field] of CURRENT_FIELDS.entries()) {
    const discardField = DISCARD_FIELDS[item];
    const touched = new Set([...(edits[field]?.keys() || []), ...(edits[discardField]?.keys() || [])]);
    if (!touched.size) continue;
    const usable = apply(usableStock(stock, item), edits[field]);
    const discarded = stockCounts(result[discardField]);
    const gross = stockCounts(stock[field]);
    // Stored inventory includes discards so older clients can still read it.
    for (const size of touched) {
      if (usable.has(size)) gross.set(size, usable.get(size) + (discarded.get(size) ?? 0));
      else gross.delete(size);
    }
    result[field] = countLines(gross);
  }
  return result;
}

function mergeStockRecord(remote, before, after) {
  const edits = {};
  for (const field of STOCK_FIELDS) {
    const oldCounts = stockInputCounts(before, field);
    const newCounts = stockInputCounts(after, field);
    for (const size of new Set([...oldCounts.keys(), ...newCounts.keys()])) {
      if (oldCounts.get(size) === newCounts.get(size)) continue;
      (edits[field] ||= new Map()).set(size, newCounts.get(size));
    }
  }
  return stockWithEdits({...remote, id:after.id}, edits);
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

function inventorySizeOptions(item) {
  const order = Object.values(STATE.inventorySizes[CURRENT_FIELDS[item] + "Order"] || {});
  const fields = [CURRENT_FIELDS[item], DISCARD_FIELDS[item], NEED_FIELDS[item]];
  return [...new Set([...order, ...SIZES.filter(size => size !== "廃棄"), ...STATE.stocks.flatMap(stock =>
    fields.flatMap(field => [...stockCounts(stock[field]).keys()]))])];
}

function inventorySizeLabel(size) {
  return size === "廃棄" ? size : size + "号";
}

function visibleInventorySizes(item, availableSizes) {
  const configured = STATE.inventorySizes[CURRENT_FIELDS[item]];
  if (!configured) return availableSizes;
  const visible = availableSizes.filter(size => Object.values(configured).includes(size));
  return visible.length ? visible : availableSizes;
}

function renderInventorySizeSettings() {
  const panel = document.getElementById("panel-10");
  const form = h("form", {className:"inventory-size-form"});
  form.addEventListener("submit", event => event.preventDefault());
  const notice = h("p", {className:"room-management-error", role:"alert"});
  STOCK_LABELS.forEach((label, item) => {
    const options = inventorySizeOptions(item);
    const configured = visibleInventorySizes(item, options);
    const group = h("fieldset", {className:"inventory-size-group"}, h("legend", {}, label));
    for (const size of options) {
      const input = h("input", {type:"checkbox", value:size});
      input.checked = configured.includes(size);
      group.appendChild(h("label", {}, input, inventorySizeLabel(size)));
    }
    group.addEventListener("change", event => {
      const selected = [...group.querySelectorAll("input:checked")].map(input => input.value);
      if (!selected.length) {
        event.target.checked = true;
        notice.textContent = `${label}の号数を1つ以上選んでください。`;
        return;
      }
      notice.textContent = "";
      STATE.inventorySizes[CURRENT_FIELDS[item]] = selected;
      saveAndSync({preserveForm:true});
    });
    const name = h("input", {className:"inp", maxlength:"24", placeholder:"例：新2.5"});
    const position = schoolSelect([
      ["", "先頭"], ...options.map(size => [size, inventorySizeLabel(size) + "の後"])
    ], options.at(-1));
    const add = h("button", {className:"btn ghost", type:"button", onClick:() => {
      const size = name.value.normalize("NFKC").trim().replace(/号$/, "").trim();
      const ordered = inventorySizeOptions(item);
      if (!size || /[\s<>｜|]/.test(size) || size === "廃棄") {
        notice.textContent = `${label}の号数を入力してください（例：新2.5）。`;
        name.focus();
        return;
      }
      if (ordered.some(existing => existing.normalize("NFKC") === size)) {
        notice.textContent = `${label}の${inventorySizeLabel(size)}はすでにあります。`;
        name.focus();
        return;
      }
      const visible = visibleInventorySizes(item, ordered);
      ordered.splice(position.value ? ordered.indexOf(position.value) + 1 : 0, 0, size);
      STATE.inventorySizes[CURRENT_FIELDS[item] + "Order"] = ordered;
      STATE.inventorySizes[CURRENT_FIELDS[item]] = ordered.filter(entry => entry === size || visible.includes(entry));
      saveAndSync();
    }}, "号数を追加");
    group.appendChild(div("inventory-size-add",
      h("label", {}, "新しい号数", name),
      h("label", {}, "挿入位置", position), add));
    form.appendChild(group);
  });
  form.append(notice, h("button", {className:"btn layout-save", type:"button", onClick:() => goTab(9)}, "③ 数入力へ"));
  panel.replaceChildren(h("header", {className:"layout-heading"}, h("h2", {}, "号数入力")),
    h("p", {className:"inventory-instructions"}, "③ 数入力に表示する号数を選びます。新しい号数は、挿入位置を指定して追加できます。"), form);
}

function renderInventoryPanel(panelNumber) {
  const panel = document.getElementById(`panel-${panelNumber}`);
  const all = panelNumber === 2;
  const scrollPositions = [...panel.querySelectorAll(".inventory-scroll")].map(table => [table.scrollLeft, table.scrollTop]);
  const rooms = orderedRooms();
  const form = h("form", {className:"inventory-form"});
  const notice = h("p", {className:"room-management-error", role:"alert"});
  const edits = [];
  let saveTimer;
  const markDirty = () => {
    form.dataset.dirty = "true";
    notice.textContent = "";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (form.closest(".panel.active") && form.checkValidity()) form.requestSubmit();
    }, 450);
  };
  form.addEventListener("input", markDirty);
  const roomLabel = (room, next) => next ? room.nw || `未設定（旧：${room.old}）` : room.old;

  function countCells(room, field, item, next, sizes) {
    if (next && room.type !== "normal") {
      return [h("td", {colspan:String(sizes.length), className:"inventory-not-applicable"}, "対象外")];
    }
    const original = stockInputCounts(getStock(room.id), field);
    const name = roomLabel(room, next);
    return sizes.map(size => {
      const input = h("input", {type:"number", min:"0", max:String(Number.MAX_SAFE_INTEGER), step:"1",
        inputmode:"numeric", value:original.get(size) ?? "", "aria-label":`${room.floor} ${name} ${STOCK_LABELS[item]} ${inventorySizeLabel(size)} ${next ? "新年度の必要数" : "使用できる現在の在庫"}`});
      edits.push({
        roomId:room.id, field, original:new Map([[size, original.get(size)]]),
        read:() => new Map([[size, input.value === "" ? undefined : input.valueAsNumber]])
      });
      return h("td", {className:next ? "inventory-next" : "inventory-current"}, input);
    });
  }

  function countTable(item) {
    const label = STOCK_LABELS[item];
    const availableSizes = inventorySizeOptions(item);
    const sizes = all ? availableSizes : visibleInventorySizes(item, availableSizes);
    const sizeHeadings = group => sizes.map(size => h("th", {scope:"col", className:group}, inventorySizeLabel(size)));
    const head = h("thead", {},
      h("tr", {},
        h("th", {rowspan:"2", scope:"col", className:"inventory-old-room"}, "旧教室"),
        h("th", {colspan:String(sizes.length), scope:"colgroup", className:"inventory-current"}, "使用できる現在の在庫"),
        all ? h("th", {colspan:String(sizes.length + 1), scope:"colgroup", className:"inventory-next"}, "新年度の必要数") : null,
        h("th", {rowspan:"2", scope:"col", className:"inventory-discard"}, "廃棄予定")),
      h("tr", {}, ...sizeHeadings("inventory-current"),
        ...(all ? [h("th", {scope:"col", className:"inventory-next"}, "新教室"), ...sizeHeadings("inventory-next")] : [])));
    const body = h("tbody");
    for (const room of rooms) {
      body.appendChild(h("tr", {},
        h("th", {scope:"row", className:"inventory-old-room"}, room.old, h("small", {}, room.floor)),
        ...countCells(room, CURRENT_FIELDS[item], item, false, sizes),
        ...(all ? [h("th", {scope:"row", className:"inventory-next"}, roomLabel(room, true)), ...countCells(room, NEED_FIELDS[item], item, true, sizes)] : []),
        h("td", {className:"inventory-discard"}, discardEditor(room, DISCARD_FIELDS[item], item))));
    }
    const column = width => h("col", {style:{width:width + "px"}});
    const counts = () => h("colgroup", {}, ...sizes.map(() => column(48)));
    const table = h("table", {className:"inventory-table", "aria-label":`${label}の在庫と廃棄予定`,
      style:{minWidth:(110 + 48 * sizes.length + (all ? 110 + 48 * sizes.length : 0) + 190) + "px"}},
      h("colgroup", {}, column(110)), counts(),
      all ? h("colgroup", {}, column(110), ...sizes.map(() => column(48))) : null,
      h("colgroup", {}, column(190)), head, body);
    return h("section", {className:"inventory-section"},
      h("h3", {}, label),
      div("inventory-scroll", table));
  }

  function discardEditor(room, field, item) {
    const availableSizes = inventorySizeOptions(item);
    const original = stockCounts(getStock(room.id)[field]);
    const entries = div("inventory-discard-lines");
    function add(size = visibleInventorySizes(item, availableSizes)[0], count = 1) {
      const sizeSelect = schoolSelect(availableSizes.map(value => [value, inventorySizeLabel(value)]), size);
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
    return div("inventory-discard-item", entries,
      h("button", {type:"button", className:"btn ghost", onClick:() => {
        add();
        markDirty();
        entries.lastElementChild.querySelector("select").focus();
      }}, "＋ 廃棄を追加"));
  }

  form.append(h("p", {className:"inventory-instructions"}, "使用できる台数を在庫欄に、廃棄する台数を右端の廃棄予定欄に入力します。空欄は未確認、0は確認済みです。入力は自動で保存されます。"),
    ...STOCK_LABELS.map((_, item) => countTable(item)));

  form.addEventListener("submit", event => {
    event.preventDefault();
    clearTimeout(saveTimer);
    const changes = new Map();
    const currentValues = edits.map(edit => edit.read());
    for (const [index, {roomId, field, original}] of edits.entries()) {
      const next = currentValues[index];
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
        (fields[field] ||= new Map()).set(size, value);
      }
    }
    if (changes.size && STATE.aiPlan && !STATE.aiPlanStock) STATE.aiPlanStock = stockPlanSignature();
    for (const [id, fields] of changes) {
      const stock = STATE.stocks.find(entry => entry.id === id);
      const data = stockWithEdits(stock || {id}, fields);
      if (stock) Object.assign(stock, data);
      else STATE.stocks.push(data);
    }
    edits.forEach((edit, index) => { edit.original = currentValues[index]; });
    delete form.dataset.dirty;
    saveAndSync({preserveForm:true});
  });
  form.append(notice, h("button", {type:"submit", className:"btn layout-save"}, "変更を保存"));
  panel.replaceChildren(h("header", {className:"layout-heading"}, h("h2", {},
    all ? "在庫入力" : "机・椅子の数を入力")), form);
  panel.querySelectorAll(".inventory-scroll").forEach((table, index) => {
    if (scrollPositions[index]) table.scrollTo(...scrollPositions[index]);
  });
}

function renderWorkspacePicker() {
  document.getElementById("panel-8").replaceChildren(h("h2", {}, "作業を選ぶ"),
    div("workspace-choices",
      h("button", {className:"workspace-choice", type:"button", onClick:() => goTab(10)},
        h("strong", {}, "机・椅子の数を入力"), h("span", {}, "教室ごとの台数と廃棄予定")),
      h("button", {className:"workspace-choice", type:"button", onClick:() => goTab(1)},
        h("strong", {}, "取りまとめ担当者用"), h("span", {}, "現在の在庫の確認と新年度の必要数"))));
}
