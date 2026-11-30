// ══════════════════════════════════════
// Firebase
// ══════════════════════════════════════
const firebaseConfig = {
  apiKey: "AIzaSyAssdxCSvrB4pUh_ProHyc61Lo-OYmY9EU",
  authDomain: "desk-movement.firebaseapp.com",
  databaseURL: "https://desk-movement-default-rtdb.firebaseio.com",
  projectId: "desk-movement",
  storageBucket: "desk-movement.firebasestorage.app",
  messagingSenderId: "51282831774",
  appId: "1:51282831774:web:f0965915ec3d9762150e8f"
};
firebase.initializeApp(firebaseConfig);
const db = firebase.database();
const auth = firebase.auth();
const STAFF_LOGIN_URL = `https://asia-northeast1-${firebaseConfig.projectId}.cloudfunctions.net/staffLogin`;

function sharedLoginMessage(error) {
  if (error.code === "staff/forbidden") return "この職員アカウントには共有データのアクセス権がありません。";
  if (error.code === "staff/rate-limit") return "ログインの試行回数が上限に達しました。時間をおいてお試しください。";
  if (error.code === "staff/unavailable") return "職員IDの認証サービスに接続できません。管理者に連絡してください。";
  return "ログインできませんでした。職員IDとパスワードを確認してください。";
}

async function signInShared(staffId, password) {
  const fail = code => Object.assign(new Error(code), {code});
  let response;
  try {
    response = await fetch(STAFF_LOGIN_URL, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({staffId, password})
    });
  } catch {
    throw fail("staff/unavailable");
  }
  if (response.status === 401) throw fail("staff/invalid");
  if (response.status === 403) throw fail("staff/forbidden");
  if (response.status === 429) throw fail("staff/rate-limit");
  if (!response.ok) throw fail("staff/unavailable");
  const {token} = await response.json();
  return auth.signInWithCustomToken(token);
}
const sharedRef = db.ref("/plannerData");
const stateKeys = ["rooms", "stocks", "aiPlan", "aiPlanRooms", "aiPlanStock", "layoutOld", "layoutNew", "stairs"];
let defaults;
let savedState;
let sharedReady = false;
let connected = false;
let pendingWrites = 0;
let stopShared;
let sharedSession = 0;

function snapshotState() {
  return JSON.parse(JSON.stringify(Object.fromEntries(stateKeys.map(key => [key, STATE[key]]))));
}

function applyState(data) {
  Object.assign(STATE, JSON.parse(JSON.stringify(defaults)), data);
  STATE.stairs ||= {};
  STATE.rooms = Object.values(STATE.rooms || {}).filter(Boolean);
  STATE.stocks = Object.values(STATE.stocks || {}).filter(Boolean);
}

function syncStatus(message, online = false) {
  document.getElementById("syncDot").classList.toggle("on", online);
  document.getElementById("syncLabel").textContent = message;
}

function updateSharedStatus() {
  if (sharedReady) syncStatus(connected ?
    (pendingWrites ? "共有データを保存中…" : "自動保存・同期中") : "再接続を待っています", connected);
}

const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function mergeFields(remote, before, after) {
  const merged = {...remote};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (sameValue(before[key], after[key])) continue;
    if (after[key] === undefined) delete merged[key];
    else merged[key] = after[key];
  }
  return merged;
}

function mergeRecords(remote, before, after, mergeRecord = mergeFields) {
  const existing = new Map(Object.values(remote || {}).filter(Boolean).map(item => [item.id, item]));
  const previous = new Map(before.map(item => [item.id, item]));
  const next = new Map(after.map(item => [item.id, item]));
  for (const id of previous.keys()) {
    if (!next.has(id)) existing.delete(id);
  }
  for (const [id, item] of next) {
    if (!previous.has(id) && !existing.has(id)) existing.set(id, item);
    else if (existing.has(id)) existing.set(id, mergeRecord(existing.get(id), previous.get(id) || {}, item));
    else if (mergeRecord === mergeStockRecord && !sameValue(previous.get(id), item)) {
      existing.set(id, mergeRecord({}, previous.get(id), item));
    }
  }
  const remainingBefore = before.filter(item => next.has(item.id)).map(item => item.id);
  const remainingAfter = after.filter(item => previous.has(item.id)).map(item => item.id);
  if (sameValue(remainingBefore, remainingAfter)) return [...existing.values()];
  const ordered = after.map(item => existing.get(item.id)).filter(Boolean);
  return [...ordered, ...[...existing.values()].filter(item => !next.has(item.id))];
}

function updateSharedData(remote, before, after) {
  const data = mergeFields({...remote}, before, after);
  for (const key of ["rooms", "stocks"]) {
    if (!sameValue(before[key], after[key])) {
      data[key] = mergeRecords(remote[key], before[key], after[key], key === "stocks" ? mergeStockRecord : mergeFields);
    }
  }
  if (!sameValue(before.stocks, after.stocks)) {
    const roomIds = new Set(Object.values(data.rooms || {}).filter(Boolean).map(room => room.id));
    data.stocks = data.stocks.filter(stock => roomIds.has(stock.id));
  }
  data.stairs = mergeFields(remote.stairs || {}, before.stairs, after.stairs);
  data.updatedAt = Date.now();
  return data;
}

function saveAndSync() {
  if (!auth.currentUser || !sharedReady) {
    showToast("共有データに接続できていないため、保存できません");
    return;
  }
  const next = snapshotState();
  if (!sameValue(savedState, next)) {
    const before = savedState;
    const session = sharedSession;
    savedState = next;
    pendingWrites++;
    updateSharedStatus();
    sharedRef.transaction(remote => updateSharedData(remote || defaults, before, next), undefined, false)
      .then(result => {
        if (session !== sharedSession) return;
        pendingWrites--;
        if (!pendingWrites) receiveSharedState(result.snapshot.val());
        updateSharedStatus();
      })
      .catch(() => {
        if (session !== sharedSession) return;
        pendingWrites--;
        syncStatus("共有データの保存に失敗しました");
      });
  }
  renderAll();
}

function receiveSharedState(value) {
  const remote = value || {};
  const data = Object.fromEntries(stateKeys.filter(key => remote[key] !== undefined)
    .map(key => [key, remote[key]]));
  if (remote.updatedAt) {
    data.rooms ||= [];
    data.stocks ||= [];
  }
  const dirty = document.querySelector(".panel.active form[data-dirty]");
  applyState(data);
  savedState = snapshotState();
  sharedReady = true;
  updateSharedStatus();
  if (!dirty) renderAll();
}

function startFirebaseSync() {
  defaults = snapshotState();
  const gate = document.getElementById("login-gate");
  const shell = document.getElementById("app-shell");
  const form = document.getElementById("login-form");
  const submit = form.querySelector('button[type="submit"]');
  const error = document.getElementById("login-error");
  const setError = message => {
    error.textContent = message;
    error.hidden = !message;
  };

  db.ref(".info/connected").on("value", snap => {
    connected = snap.val() === true;
    updateSharedStatus();
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const id = form.elements.staffId.value.trim();
    if (!id) {
      setError("職員IDを入力してください。");
      return;
    }
    setError("");
    submit.disabled = true;
    try {
      await signInShared(id, form.elements.password.value);
      form.elements.password.value = "";
    } catch (reason) {
      setError(sharedLoginMessage(reason));
      submit.disabled = false;
    }
  });

  document.getElementById("shared-logout").addEventListener("click", async () => {
    if (pendingWrites) {
      showToast("共有データの保存が終わるまでお待ちください");
      return;
    }
    try {
      await auth.signOut();
    } catch {
      showToast("ログアウトできませんでした。再度お試しください");
    }
  });

  auth.onAuthStateChanged(async user => {
    const session = ++sharedSession;
    stopShared?.();
    stopShared = undefined;
    sharedReady = false;
    pendingWrites = 0;
    shell.hidden = true;
    gate.hidden = false;
    applyState({});
    document.querySelectorAll(".panel").forEach(panel => panel.replaceChildren());
    submit.disabled = Boolean(user);
    if (!user) return;

    try {
      const token = await user.getIdTokenResult();
      if (session !== sharedSession) return;
      if (token.signInProvider !== "custom") {
        await auth.signOut();
        return;
      }
    } catch {
      if (session === sharedSession) {
        setError("ログインを確認できませんでした。再度お試しください。");
        await auth.signOut().catch(() => { submit.disabled = false; });
      }
      return;
    }

    const listener = sharedRef.on("value", snap => {
      if (session !== sharedSession || pendingWrites) return;
      receiveSharedState(snap.val());
      if (shell.hidden) {
        form.reset();
        setError("");
        goTab(8);
        gate.hidden = true;
        shell.hidden = false;
      }
    }, () => {
      if (session !== sharedSession) return;
      sharedReady = false;
      shell.hidden = true;
      gate.hidden = false;
      setError("この職員アカウントには共有データのアクセス権がありません。");
      auth.signOut().catch(() => { submit.disabled = false; });
    });
    stopShared = () => sharedRef.off("value", listener);
  });
}
