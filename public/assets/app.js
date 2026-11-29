const byId = (id) => document.getElementById(id);
const pathname = location.pathname.replace(/\/+$/, "");
const view = pathname === "/admin" ? "admin" : pathname === "/gecmis" ? "history" : "room";
const adminView = view === "admin";
const historyView = view === "history";
const endpoint = historyView ? "/api/room?history=1" : "/api/room";
const focusForm = byId("focus-form");
const nameInput = byId("name");
const focusInput = byId("focus");
const loginForm = byId("login-form");
const passwordInput = byId("password");
const timerForm = byId("timer-form");
const minutesInput = byId("minutes");
const durationOptions = document.querySelectorAll("[data-minutes]");
const sessionStatus = byId("session-status");
const dial = byId("dial");
const timerText = byId("timer-value");

const phases = {
  waiting: { label: "Hazırlık", caption: "ODAK SÜRESİ", note: "Başlamaya hazır" },
  running: { label: "Sürüyor", caption: "KALAN SÜRE", note: "Odak zamanı" },
  paused: { label: "Duraklatıldı", caption: "KALAN SÜRE", note: "Devam etmeyi bekliyor" },
  finished: { label: "Tamamlandı", caption: "OTURUM SONU", note: "Sonuçlar hazır" },
};

const adminActions = {
  waiting: { action: "start", icon: "play_arrow", label: "Oturumu başlat", note: "Süreyi belirle ve ortak sayacı başlat." },
  running: { action: "pause", icon: "pause", label: "Duraklat", note: "Sayaç bütün katılımcılar için çalışıyor." },
  paused: { action: "resume", icon: "play_arrow", label: "Devam et", note: "Sayaç kaldığı süreden devam edebilir." },
  finished: { action: "new", icon: "refresh", label: "Yeni oturum aç", note: "Sonuçlar yayımlandı. Bir sonraki oturumu açabilirsin." },
};

let snapshot = null;
let receivedAt = 0;
let readRequest = null;
let pendingWrite = false;
let pollTimeout;
let toastTimeout;
let offline = false;
let lastPeople = "";
let lastHistory = "";

if (view !== "room") {
  byId("page-title").textContent = adminView ? "Yönetim paneli" : "Oturum geçmişi";
  byId("page-description").textContent = adminView
    ? "Ortak sayacı ve odak oturumlarını yönet."
    : "Geçmiş oturumları ve birlikte neler yaptığımızı gör.";
  document.title = byId("page-title").textContent + " · Mini Pomodoro";
  document.querySelector("[aria-current='page']").removeAttribute("aria-current");
  document.querySelector("[data-nav='" + view + "']").setAttribute("aria-current", "page");
  byId("room-grid").hidden = historyView;
  byId("focus-panel").hidden = true;
  byId("admin-panel").hidden = !adminView;
  byId("people-panel").hidden = true;
  byId("history-panel").hidden = !historyView;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name, className = "") {
  const node = element("span", "icon " + className, name);
  node.setAttribute("aria-hidden", "true");
  return node;
}

function feedback(id, message, error = false) {
  const node = byId(id);
  node.textContent = message;
  node.hidden = !message;
  node.dataset.error = String(error);
}

function toast(message) {
  clearTimeout(toastTimeout);
  byId("toast-message").textContent = message;
  byId("toast").hidden = false;
  toastTimeout = setTimeout(() => { byId("toast").hidden = true; }, 3500);
}

function setConnectionError(message = "") {
  offline = Boolean(message);
  byId("connection-error").hidden = !offline;
  byId("connection-message").textContent = message;
  refreshControls();
}

async function requestRoom(body, signal) {
  const options = body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : { signal, cache: "no-store" };
  const response = await fetch(endpoint, options).catch(() => {
    throw new Error("Odaya ulaşılamıyor. Lütfen yeniden dene.");
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = new Error(data?.error || "Odaya ulaşılamıyor. Lütfen yeniden dene.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function scheduleRefresh() {
  clearTimeout(pollTimeout);
  if (document.hidden) return;
  const active = snapshot?.round.status === "running";
  pollTimeout = setTimeout(refresh, offline ? 9000 : active ? 5000 : 8000);
}

async function refresh() {
  if (pendingWrite || readRequest) return;
  const request = new AbortController();
  readRequest = request;
  try {
    const data = await requestRoom(null, request.signal);
    if (readRequest === request) updateView(data);
  } catch (error) {
    if (readRequest === request) setConnectionError(error.message);
  } finally {
    if (readRequest === request) {
      readRequest = null;
      scheduleRefresh();
    }
  }
}

async function mutate(body, feedbackId, success = "") {
  if (pendingWrite) return;
  pendingWrite = true;
  readRequest?.abort();
  readRequest = null;
  clearTimeout(pollTimeout);
  feedback(feedbackId, "");
  refreshControls();

  try {
    const data = await requestRoom(body);
    if (data.round) {
      updateView(data);
    } else if (body.intent === "admin.logout") {
      snapshot.admin = false;
      renderAdmin();
    }
    if (success) feedback(feedbackId, success);
    return data;
  } catch (error) {
    feedback(feedbackId, error.message, true);
    if (error.status === 401 && body.intent === "admin.timer") {
      snapshot.admin = false;
      renderAdmin();
    }
  } finally {
    pendingWrite = false;
    refreshControls();
    void refresh();
  }
}

function refreshControls() {
  const phase = snapshot?.round.status;
  const locked = !snapshot || offline || pendingWrite;
  nameInput.disabled = locked;
  focusInput.disabled = locked;
  byId("save-focus").disabled = locked;
  byId("login-button").disabled = locked;
  byId("timer-action").disabled = locked;
  byId("finish-round").disabled = locked;
  byId("logout").disabled = pendingWrite;
  minutesInput.disabled = locked || phase !== "waiting";
  for (const option of durationOptions) option.disabled = locked;
}

function updateCharacterCount() {
  byId("character-count").textContent = focusInput.value.length + " / 160";
}

function updateView(data) {
  const changedRound = snapshot?.round.id !== data.round.id;
  snapshot = data;
  receivedAt = performance.now();
  setConnectionError();
  if (historyView) {
    renderHistory(data.history);
    return;
  }

  renderPhase();
  tick();
  if (adminView) {
    if (changedRound) setMinutes(data.round.durationMinutes);
    renderAdmin();
    return;
  }

  if (changedRound) {
    nameInput.value = data.ownEntry?.name || data.profile?.name || "";
    focusInput.value = data.ownEntry?.focus || "";
    feedback("focus-feedback", "");
    updateCharacterCount();
  }
  renderRoom();
}

function renderPhase() {
  const { status, durationMinutes, participants } = snapshot.round;
  const phase = phases[status];
  sessionStatus.dataset.status = status;
  dial.dataset.status = status;
  byId("status-label").textContent = phase.label;
  byId("dial-caption").textContent = phase.caption;
  byId("dial-note").textContent = phase.note;
  byId("duration-label").textContent = durationMinutes + " dk odak";
  byId("timer-people").textContent = participants.length + " katılımcı";
}

function tick() {
  if (!snapshot || historyView) return;
  const { status, endsAt, pausedMs, durationMinutes } = snapshot.round;
  const totalMs = durationMinutes * 60_000;
  const serverTime = snapshot.serverNow + (performance.now() - receivedAt);
  let remaining = totalMs;
  if (status === "running") remaining = Math.max(0, endsAt - serverTime);
  if (status === "paused") remaining = pausedMs;
  if (status === "finished") remaining = 0;

  const seconds = Math.ceil(remaining / 1000);
  const minutes = String(Math.floor(seconds / 60)).padStart(2, "0");
  const time = minutes + ":" + String(seconds % 60).padStart(2, "0");
  if (timerText.textContent !== time) {
    timerText.textContent = time;
    timerText.classList.toggle("long-time", minutes.length > 2);
  }
  dial.style.setProperty("--progress", Math.min(100, 100 * remaining / totalMs) + "%");

  if (status === "running" && remaining === 0 && !offline && !document.hidden) void refresh();
}

function personCard(person) {
  const item = element("li", "person");
  const initial = Array.from(person.name)[0].toLocaleUpperCase("tr-TR");
  const avatar = element("span", "person-avatar", initial);
  avatar.setAttribute("aria-hidden", "true");
  const details = element("div", "person-details");
  const name = element("div", "person-name", person.name);
  if (person.isYou) name.append(element("span", "person-you", "Sen"));
  details.append(name);
  if (person.focus) details.append(element("p", "person-focus", person.focus));
  item.append(avatar, details);
  return item;
}

function renderRoom() {
  const { status, participants } = snapshot.round;
  const finished = status === "finished";
  focusForm.hidden = finished;
  byId("finished-note").hidden = !finished;
  byId("focus-heading").textContent = finished ? "Oturum tamamlandı" : "Odak hedefin";
  byId("focus-description").hidden = finished;
  byId("save-icon").textContent = snapshot.ownEntry ? "check" : "add";
  byId("save-label").textContent = snapshot.ownEntry ? "Hedefi güncelle" : "Odaya katıl";

  const signature = JSON.stringify([finished, participants]);
  if (signature === lastPeople) return;
  lastPeople = signature;
  byId("people-heading").textContent = finished ? "Oturum sonuçları" : "Katılımcılar";
  byId("people-description").textContent = finished
    ? "Bu oturumda herkesin çalıştığı konular."
    : "Bu oturumda seninle birlikte odaklananlar.";
  byId("people-count").textContent = participants.length + " kişi";
  byId("people-empty").hidden = participants.length > 0;
  byId("people-empty-title").textContent = finished ? "Katılım kaydı yok" : "Henüz katılan yok";
  byId("people-empty-copy").textContent = finished
    ? "Bir sonraki oturumda hedefini yazarak katılabilirsin."
    : "Hedefini yazıp odaya katıl ya da bağlantıyı ekibinle paylaş.";
  const list = byId("people-list");
  list.replaceChildren(...participants.map(personCard));
  list.hidden = !participants.length;
}

function renderAdmin() {
  const { admin, round } = snapshot;
  const action = adminActions[round.status];
  byId("admin-loading").hidden = true;
  byId("admin-heading").textContent = admin ? "Oturum kontrolleri" : "Yönetici girişi";
  byId("admin-description").textContent = admin ? action.note : "Oturumu başlatmak ve sayacı yönetmek için giriş yap.";
  byId("logout").hidden = !admin;
  loginForm.hidden = admin;
  timerForm.hidden = !admin;
  byId("duration-controls").hidden = round.status !== "waiting";
  byId("finish-round").hidden = !["running", "paused"].includes(round.status);
  const primary = byId("timer-action");
  primary.querySelector(".icon").textContent = action.icon;
  primary.querySelector("span:last-child").textContent = action.label;
}

const dateFormat = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Istanbul",
});

function historyCard(round, expanded) {
  const item = element("details", "history-item");
  item.dataset.roundId = round.id;
  item.open = expanded;
  const line = element("summary");
  const details = element("div", "history-summary");
  details.append(
    element("strong", "", dateFormat.format(round.endedAt)),
    element("p", "", round.durationMinutes + " dk planlanan süre · " + round.participants.length + " katılımcı"),
  );
  line.append(icon("schedule"), details, icon("expand_more", "expand"));
  const people = element("div", "history-people");
  if (round.participants.length) {
    const list = element("ul", "people-list");
    list.append(...round.participants.map(personCard));
    people.append(list);
  } else {
    people.append(element("p", "", "Bu oturumda katılım kaydı yok."));
  }
  item.append(line, people);
  return item;
}

function renderHistory(rounds) {
  const signature = JSON.stringify(rounds);
  if (signature === lastHistory) return;
  lastHistory = signature;
  const list = byId("history-list");
  const expanded = new Set(Array.from(list.querySelectorAll("details[open]"), (node) => node.dataset.roundId));
  byId("history-count").textContent = rounds.length + " oturum";
  byId("history-empty").hidden = rounds.length > 0;
  byId("history-empty-title").textContent = "Henüz tamamlanan oturum yok";
  byId("history-empty-copy").textContent = "Bir oturum bittiğinde odak konuları burada görünecek.";
  list.replaceChildren(...rounds.map((round) => historyCard(round, expanded.has(round.id))));
}

focusInput.addEventListener("input", updateCharacterCount);
focusForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const result = await mutate({
    intent: "participant.save",
    roundId: snapshot.round.id,
    name: nameInput.value,
    focus: focusInput.value,
  }, "focus-feedback", snapshot.ownEntry ? "Odak hedefin güncellendi." : "Odaya katıldın.");
  if (result?.ownEntry) {
    nameInput.value = result.ownEntry.name;
    focusInput.value = result.ownEntry.focus;
    updateCharacterCount();
  }
});

byId("toggle-password").addEventListener("click", (event) => {
  const button = event.currentTarget;
  const reveal = passwordInput.type === "password";
  passwordInput.type = reveal ? "text" : "password";
  button.setAttribute("aria-label", reveal ? "Parolayı gizle" : "Parolayı göster");
  button.querySelector(".icon").textContent = reveal ? "visibility_off" : "visibility";
});
loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const login = mutate({ intent: "admin.login", password: passwordInput.value }, "admin-feedback");
  passwordInput.value = "";
  if (await login) toast("Yönetici oturumu açıldı.");
});
byId("logout").addEventListener("click", async () => {
  if (await mutate({ intent: "admin.logout" }, "admin-feedback")) toast("Çıkış yaptın.");
});

function setMinutes(minutes) {
  minutesInput.value = minutes;
  for (const option of durationOptions) {
    option.setAttribute("aria-pressed", String(Number(option.dataset.minutes) === Number(minutes)));
  }
}

for (const option of durationOptions) option.addEventListener("click", () => setMinutes(option.dataset.minutes));
minutesInput.addEventListener("input", () => setMinutes(minutesInput.value));
timerForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const { status, id } = snapshot.round;
  return mutate({
    intent: "admin.timer",
    action: adminActions[status].action,
    roundId: id,
    minutes: Number(minutesInput.value),
  }, "admin-feedback");
});
byId("finish-round").addEventListener("click", () => mutate({
  intent: "admin.timer", action: "finish", roundId: snapshot.round.id,
}, "admin-feedback"));

byId("share-room").addEventListener("click", async () => {
  const link = new URL("/", location.origin).href;
  try {
    await navigator.clipboard.writeText(link);
    toast("Oda bağlantısı kopyalandı.");
  } catch {
    window.prompt("Oda bağlantısını kopyala", link);
  }
});
byId("retry").addEventListener("click", refresh);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(pollTimeout);
  else void refresh();
});

void refresh();
setInterval(tick, 250);
