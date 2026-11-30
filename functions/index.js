const {createHash} = require("node:crypto");
const {initializeApp} = require("firebase-admin/app");
const {getAuth} = require("firebase-admin/auth");
const {getDatabase} = require("firebase-admin/database");
const {onRequest} = require("firebase-functions/v2/https");
const {defineString} = require("firebase-functions/params");

const ORIGIN = "https://euphryuuu.github.io";
const apiKey = defineString("STAFF_LOGIN_WEB_API_KEY");
initializeApp({databaseURL:"https://desk-movement-default-rtdb.firebaseio.com"});

async function consumeAttempt(database, address) {
  const key = createHash("sha256").update(address).digest("hex");
  const now = Date.now();
  const result = await database.ref(`staffLoginRate/${key}`).transaction(current => {
    if (!current || now - current.started >= 60_000) return {started:now, count:1};
    return current.count >= 15 ? undefined : {started:current.started, count:current.count + 1};
  });
  return result.committed;
}

exports.staffLogin = onRequest({region:"asia-northeast1", cors:[ORIGIN], invoker:"public", maxInstances:3}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const send = (status, error) => res.status(status).json({error});
  if (req.get("origin") !== ORIGIN) return send(403, "forbidden");
  if (req.method !== "POST") return send(405, "method");
  const {staffId, password} = req.body || {};
  if (typeof staffId !== "string" || !staffId || staffId.length > 128 ||
      /[.\/#$\[\]\x00-\x1f\x7f]/.test(staffId) || typeof password !== "string" || !password || password.length > 4096) {
    return send(401, "invalid");
  }
  try {
    const database = getDatabase();
    if (!await consumeAttempt(database, req.ip || "unknown")) return send(429, "rate_limit");
    const uid = (await database.ref("staffLoginIds").child(staffId).get()).val();
    if (typeof uid !== "string" || !uid) return send(401, "invalid");
    const auth = getAuth();
    let user;
    try {
      user = await auth.getUser(uid);
    } catch (error) {
      if (error.code === "auth/user-not-found") return send(401, "invalid");
      throw error;
    }
    if (!user.email || user.disabled) return send(401, "invalid");
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey.value())}`, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({email:user.email, password, returnSecureToken:true}),
      signal:AbortSignal.timeout(10_000)
    });
    if (response.status === 429) return send(429, "rate_limit");
    if (response.status >= 500) return send(503, "unavailable");
    const result = await response.json();
    if (!response.ok || !result.idToken || result.localId !== uid || result.mfaPendingCredential) {
      return send(401, "invalid");
    }
    const verified = await auth.verifyIdToken(result.idToken, true);
    if (verified.uid !== uid) return send(401, "invalid");
    if ((await database.ref("plannerMembers").child(uid).get()).val() !== true) return send(403, "forbidden");
    return res.json({token:await auth.createCustomToken(uid)});
  } catch {
    return send(503, "unavailable");
  }
});
