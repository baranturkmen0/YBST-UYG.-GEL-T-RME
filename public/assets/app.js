import { resolveRoom, roomPage, studyRooms } from "./study-rooms.js";
import { paintPhase, paintTime } from "./timer-display.js";
import { createChat } from "./chat.js";
import { fillSubjectOptions } from "./subject-options.js";
import { durationLabel } from "./study-data.js";
import { watchRoomActivity } from "./room-activity.js";
import { forgetRoomClock, navigateInPlatform, ownRoomClock, watchSharedTimers } from "./shared-timer.js";

const byId = (id) => document.getElementById(id);
const pathname = location.pathname.replace(/\/+$/, "") || "/";
const views = new Map([["/admin", "admin"], ["/gecmis", "history"], ["/bireysel", "solo"], ["/program", "planner"]]);
const view = views.get(pathname) ?? "room";
const adminView = view === "admin";
const historyView = view === "history";
const soloView = view === "solo";
const plannerView = view === "planner";
const chatView = view === "room" || adminView;
const requestedRoom = new URLSearchParams(location.search).get("room");
const routeRoom = Object.keys(studyRooms).find((key) => studyRooms[key].path === pathname);
const roomKey = plannerView
  ? (resolveRoom(requestedRoom)?.groups ? requestedRoom : "yks")
  : routeRoom ?? (resolveRoom(requestedRoom) ? requestedRoom : "ybst");
const room = studyRooms[roomKey];
const roomTitle = room.shortName + " odası";
const focusForm = byId("focus-form");
const nameInput = byId("name");
const focusInput = byId("focus");
const subjectInput = byId("subject");
const loginForm = byId("login-form");
const passwordInput = byId("password");
const timerForm = byId("timer-form");
const minutesInput = byId("minutes");
const saveDuration = byId("save-duration");
const targetForm = byId("target-form");
const targetInput = byId("target-minutes");
const durationOptions = document.querySelectorAll("[data-minutes]");
const moderationSelect = byId("moderation-select");
const moderationList = byId("moderation-list");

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
let lastModeration = "";
let selectedSession = "current";
const chatPanel = chatView ? createChat(mutate) : null;
const roomActivity = view === "room" ? watchRoomActivity(roomKey) : null;

const headings = {
  room: { title: room.title, description: room.description },
  admin: { title: "Yönetim paneli", description: roomTitle + " için sayacı ve katılım kayıtlarını yönet." },
  history: { title: "Oturum geçmişi", description: roomTitle + " için tamamlanan oturumları incele." },
  solo: { title: "Bireysel çalışma", description: "Kendi sayacını başlat, odaklan ve molanı planla." },
  planner: { title: room.shortName + " çalışma programı", description: "Derslerini günlere ve saatlere yerleştir." },
};

function setupNavigation() {
  const navigation = document.querySelector(".navigation");
  navigation.querySelector("[aria-current='page']").removeAttribute("aria-current");

  const activeNav = view === "room" || plannerView ? roomKey : view;
  const current = plannerView
    ? navigation.querySelector("[data-program-for='" + roomKey + "']")
    : navigation.querySelector("[data-nav='" + activeNav + "']");
  current.setAttribute("aria-current", "page");

  for (const group of navigation.querySelectorAll("[data-room-menu]")) {
    const toggle = group.querySelector(".nav-room-toggle");
    const submenu = byId(toggle.getAttribute("aria-controls"));
    const active = group.dataset.roomMenu === activeNav;

    function expand(open) {
      submenu.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
    }

    group.classList.toggle("is-current", active);
    expand(active);
    toggle.addEventListener("click", () => expand(submenu.hidden));

    if (active && view === "room") {
      group.querySelector(".nav-link").addEventListener("click", (event) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        expand(true);
      });
    }
  }
}

function setupPage() {
  document.body.dataset.room = roomKey;
  const { title, description } = headings[view];
  byId("page-title").textContent = title;
  byId("page-description").textContent = description;
  document.title = title + " · Mini Pomodoro";
  setupNavigation();
  for (const item of document.querySelectorAll("[data-room-link]")) item.href = roomPage(item.dataset.roomLink, roomKey);
  for (const [path, page] of views) {
    const link = document.querySelector("[data-nav='" + page + "']");
    if (link) link.href = roomPage(path, roomKey);
  }
  byId("room-grid").hidden = historyView || plannerView;
  byId("focus-panel").hidden = view !== "room";
  byId("admin-panel").hidden = !adminView;
  byId("people-panel").hidden = view !== "room";
  byId("history-panel").hidden = !historyView;
  byId("solo-panel").hidden = !soloView;
  byId("solo-progress").hidden = !soloView;
  byId("share-room").hidden = soloView || plannerView;
  byId("room-study").hidden = view !== "room" || !room.groups;
  byId("planner-panel").hidden = !plannerView;
  byId("chat-room").textContent = room.shortName;
  chatPanel?.render(null, view === "room", true);

  if (adminView || historyView || plannerView) {
    const select = byId("room-select");
    for (const [key, config] of Object.entries(studyRooms)) {
      if (!plannerView || config.groups) select.add(new Option(config.shortName + " odası", key));
    }
    select.value = roomKey;
    select.addEventListener("change", () => navigateInPlatform(roomPage(pathname, select.value)));
    byId("room-switch").hidden = false;
  }

  if (view === "room" && room.groups) {
    byId("name-label").textContent = "Takma adın";
    nameInput.placeholder = "Örn. Gezgin";
    byId("focus-label").textContent = "Odak hedefin (isteğe bağlı)";
    focusInput.placeholder = room.example;
    focusInput.required = false;
    byId("focus-description").textContent = "Dersin ve hedefin oturum sonunda oda ziyaretçilerine görünür.";
    byId("subject-field").hidden = false;
    subjectInput.required = true;
    fillSubjectOptions(subjectInput, room);
  }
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
  if (offline) roomActivity?.disconnect();
  byId("connection-error").hidden = !offline;
  byId("connection-message").textContent = message;
  refreshControls();
}

async function requestRoom(body, signal) {
  const options = body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : { signal, cache: "no-store" };
  const query = new URLSearchParams({ room: roomKey });
  if (historyView) query.set("history", "1");
  if (chatView) query.set("chat", "1");
  if (adminView) query.set("manage", selectedSession);
  const response = await fetch("/api/room?" + query, options).catch(() => {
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
  const chatOpen = view === "room" || (adminView && snapshot?.admin);
  pollTimeout = setTimeout(refresh, offline ? 9000 : chatOpen ? 4000 : active ? 5000 : 8000);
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
      chatPanel?.render(null, false, true);
    }
    if (success) feedback(feedbackId, success);
    return data;
  } catch (error) {
    feedback(feedbackId, error.message, true);
    if (error.status === 401 && ["admin.timer", "admin.entry", "admin.membership", "admin.chat"].includes(body.intent)) {
      snapshot.admin = false;
      renderAdmin();
      chatPanel?.render(null, false, true);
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
  subjectInput.disabled = locked || !room.groups;
  byId("save-focus").disabled = locked;
  byId("login-button").disabled = locked;
  byId("timer-action").disabled = locked;
  byId("finish-round").disabled = locked;
  byId("logout").disabled = pendingWrite;
  const durationLocked = locked || phase !== "waiting";
  minutesInput.disabled = durationLocked;
  saveDuration.disabled = durationLocked;
  targetInput.disabled = durationLocked;
  byId("save-target").disabled = durationLocked;
  for (const option of durationOptions) option.disabled = durationLocked;
  moderationSelect.disabled = locked;
  for (const button of moderationList.querySelectorAll("button")) button.disabled = locked;
  chatPanel?.setLocked(locked);
}

function updateCharacterCount() {
  byId("character-count").textContent = focusInput.value.length + " / 160";
}

function updateView(data) {
  const previous = snapshot?.round;
  const changedRound = previous?.id !== data.round.id;
  snapshot = data;
  receivedAt = performance.now();
  setConnectionError();
  roomActivity?.update(data);
  const removed = view === "room" && Boolean(data.ownEntry?.removed);
  byId("removed-notice").hidden = !removed;
  if (view === "room") {
    byId("room-grid").hidden = removed;
    byId("people-panel").hidden = removed;
  }
  chatPanel?.render(data.chat, !removed && (view === "room" || data.admin), pendingWrite);
  if (historyView) {
    renderHistory(data.history);
    return;
  }

  renderPhase();
  tick();
  if (adminView) {
    const savedMinutesChanged = previous?.durationMinutes !== data.round.durationMinutes;
    const showingPreviousValue = minutesInput.valueAsNumber === previous?.durationMinutes;
    if (changedRound || (savedMinutesChanged && showingPreviousValue)) {
      setMinutes(data.round.durationMinutes);
    }
    const previousTarget = previous?.targetMinutes ?? 0;
    const currentTarget = data.round.targetMinutes ?? 0;
    if (changedRound || (currentTarget !== previousTarget && targetInput.valueAsNumber === previousTarget)) {
      targetInput.value = currentTarget;
    }
    renderAdmin();
    return;
  }

  if (changedRound) {
    nameInput.value = data.ownEntry?.name || data.profile?.name || "";
    focusInput.value = data.ownEntry?.focus || "";
    if (room.groups) subjectInput.value = data.ownEntry?.subjectId ?? "";
    feedback("focus-feedback", "");
    updateCharacterCount();
  } else if (!nameInput.value && data.profile?.name) {
    nameInput.value = data.profile.name;
  }
  renderRoom();
}

function renderPhase() {
  const { status, durationMinutes, participants } = snapshot.round;
  const words = snapshot.round.pausedInBackground
    ? { ...phases[status], note: "Arka planda durdu" }
    : phases[status];
  paintPhase(status, words);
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

  paintTime(remaining, totalMs);

  if (status === "running" && remaining === 0 && !offline && !document.hidden) void refresh();
}

function personCard(person, tag = "li") {
  const item = element(tag, "person");
  const initial = Array.from(person.name)[0].toLocaleUpperCase("tr-TR");
  const avatar = element("span", "person-avatar", initial);
  avatar.setAttribute("aria-hidden", "true");
  const details = element("div", "person-details");
  const name = element("div", "person-name", person.name);
  if (person.isYou) name.append(element("span", "person-you", "Sen"));
  if (person.hidden) name.append(element("span", "person-you", "Gizli"));
  details.append(name);
  if (person.subject) details.append(element("p", "person-subject", person.subject));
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
  byId("entry-visibility").hidden = !snapshot.ownEntry?.hidden;
  const target = snapshot.round.targetMinutes;
  const personalTime = snapshot.ownEntry?.attendedMs;
  const statusNode = byId("room-target-status");
  statusNode.hidden = !target;
  statusNode.textContent = (personalTime == null ? "" : durationLabel(personalTime) + " odak · ") +
    "Hedef " + target + " dk";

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
  list.replaceChildren(...participants.map((person) => personCard(person)));
  list.hidden = !participants.length;
}

function renderAdmin() {
  const { admin, round } = snapshot;
  const action = adminActions[round.status];
  byId("admin-loading").hidden = true;
  byId("admin-heading").textContent = admin ? "Oturum kontrolleri" : "Yönetici girişi";
  const note = round.pausedInBackground ? "Yönetici sekmesi arka plana geçince sayaç durdu." : action.note;
  byId("admin-description").textContent = admin ? note : "Oturumu başlatmak ve sayacı yönetmek için giriş yap.";
  byId("logout").hidden = !admin;
  loginForm.hidden = admin;
  timerForm.hidden = !admin;
  targetForm.hidden = !admin || round.status !== "waiting";
  targetInput.max = round.durationMinutes;
  byId("duration-controls").hidden = round.status !== "waiting";
  byId("finish-round").hidden = !["running", "paused"].includes(round.status);
  const primary = byId("timer-action");
  primary.querySelector(".icon").textContent = action.icon;
  primary.querySelector("span:last-child").textContent = action.label;
  renderModeration(admin ? snapshot.moderation : null);
}

const dateFormat = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Istanbul",
});

function renderModeration(data) {
  byId("moderation-panel").hidden = !data;
  const signature = JSON.stringify(data ?? null);
  if (signature === lastModeration) return;
  lastModeration = signature;
  if (!data) {
    moderationList.replaceChildren();
    return;
  }
  if (!data.roundId) selectedSession = "current";
  const options = data.archived.map(({ id, endedAt }) => new Option(dateFormat.format(endedAt), id));
  moderationSelect.replaceChildren(new Option("Bu oturum", "current"), ...options);
  moderationSelect.value = selectedSession;
  const target = byId("moderation-target");
  target.hidden = !data.targetMinutes;
  target.textContent = "Bu oturumun hedef süresi " + data.targetMinutes + " dakika.";
  const focused = document.activeElement?.dataset;
  const entries = data.entries.map((person) => {
    const item = element("li", "moderation-entry");
    const action = element("button", "button button-quiet", person.hidden ? "Göster" : "Gizle");
    action.type = "button";
    action.dataset.entryId = person.id;
    action.dataset.hide = String(!person.hidden);
    action.setAttribute("aria-label", person.name + (person.hidden ? " kaydını göster" : " kaydını gizle"));
    action.disabled = pendingWrite || offline;
    const participant = personCard(person, "div");
    if (data.targetMinutes) {
      const time = person.attendedMs == null ? "Ölçüm bekleniyor" : durationLabel(person.attendedMs) + " odak";
      participant.querySelector(".person-details").append(element("p", "person-focus", time + (person.removed ? " · Çıkarıldı" : "")));
    }
    const actions = element("div", "moderation-actions");
    actions.append(action);
    if (person.canRemove || person.removed) {
      const membership = element("button", "button button-outline", person.removed ? "Geri al" : "Odadan çıkar");
      membership.type = "button";
      membership.dataset.entryId = person.id;
      membership.dataset.remove = String(!person.removed);
      membership.setAttribute("aria-label", person.name + (person.removed ? " kişisinin katılımını geri al" : " kişisini odadan çıkar"));
      membership.disabled = pendingWrite || offline;
      actions.append(membership);
    }
    item.append(participant, actions);
    return item;
  });
  moderationList.replaceChildren(...entries);
  if (focused?.entryId) {
    const replacement = Array.from(moderationList.querySelectorAll("button")).find(({ dataset }) =>
      dataset.entryId === focused.entryId && dataset.remove === focused.remove);
    replacement?.focus({ preventScroll: true });
  }
  moderationList.hidden = entries.length === 0;
  byId("moderation-empty").hidden = entries.length > 0;
}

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
    list.append(...round.participants.map((person) => personCard(person)));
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
    ...(room.groups ? { subject: subjectInput.value } : {}),
  }, "focus-feedback", snapshot.ownEntry ? "Odak hedefin güncellendi." : "Odaya katıldın.");
  if (result?.ownEntry) {
    nameInput.value = result.ownEntry.name;
    focusInput.value = result.ownEntry.focus;
    if (room.groups) subjectInput.value = result.ownEntry.subjectId;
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

function highlightDuration() {
  for (const option of durationOptions) {
    option.setAttribute("aria-pressed", String(Number(option.dataset.minutes) === minutesInput.valueAsNumber));
  }
}

function setMinutes(minutes) {
  minutesInput.value = minutes;
  highlightDuration();
}

for (const option of durationOptions) option.addEventListener("click", () => setMinutes(option.dataset.minutes));
minutesInput.addEventListener("input", highlightDuration);
timerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const { status, id } = snapshot.round;
  const saving = event.submitter === saveDuration;
  const action = saving ? "duration" : adminActions[status].action;
  const controller = action === "start" || action === "resume" ? crypto.randomUUID() : null;
  const result = await mutate({
    intent: "admin.timer",
    action,
    roundId: id,
    ...(status === "waiting" ? { minutes: minutesInput.valueAsNumber } : {}),
    ...(controller ? { controller } : {}),
  }, "admin-feedback", saving ? "Süre kaydedildi." : "");
  if (controller && result?.round.status === "running") ownRoomClock(roomKey, id, controller);
  if (result && action === "pause") forgetRoomClock(roomKey);
});
targetForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void mutate({
    intent: "admin.timer", action: "target", roundId: snapshot.round.id, minutes: targetInput.valueAsNumber,
  }, "target-feedback", "Hedef süre kaydedildi.");
});
byId("finish-round").addEventListener("click", async () => {
  const result = await mutate({
    intent: "admin.timer", action: "finish", roundId: snapshot.round.id,
  }, "admin-feedback");
  if (result) forgetRoomClock(roomKey);
});

moderationSelect.addEventListener("change", () => {
  selectedSession = moderationSelect.value;
  feedback("moderation-feedback", "");
  moderationList.hidden = true;
  byId("moderation-empty").hidden = true;
  lastModeration = "";
  readRequest?.abort();
  readRequest = null;
  void refresh();
});
moderationList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-entry-id]");
  if (!button || !snapshot?.moderation?.roundId) return;
  const entry = { roundId: snapshot.moderation.roundId, entryId: button.dataset.entryId };
  if (button.dataset.remove !== undefined) {
    const removed = button.dataset.remove === "true";
    void mutate({ intent: "admin.membership", ...entry, removed }, "moderation-feedback",
      removed ? "Katılımcı bu oturumdan çıkarıldı." : "Katılım geri alındı.");
    return;
  }
  const hidden = button.dataset.hide === "true";
  void mutate({ intent: "admin.entry", ...entry, hidden }, "moderation-feedback",
    hidden ? "Katılım gizlendi." : "Katılım yeniden görünür.");
});

byId("share-room").addEventListener("click", async () => {
  const link = new URL(room.path, location.origin).href;
  try {
    await navigator.clipboard.writeText(link);
    toast("Oda bağlantısı kopyalandı.");
  } catch {
    window.prompt("Oda bağlantısını kopyala", link);
  }
});
byId("retry").addEventListener("click", refresh);
const readsRoom = !soloView && !plannerView;
if (readsRoom) {
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(pollTimeout);
    else void refresh();
  });
}

setupPage();
watchSharedTimers(() => {
  if (readsRoom && !document.hidden) void refresh();
});
if (soloView) {
  const { startPersonalTimer } = await import("./solo.js");
  startPersonalTimer(roomKey, room);
} else if (plannerView) {
  const { mountPlanner } = await import("./planner.js");
  mountPlanner(roomKey, room);
} else {
  if (historyView) {
    const { mountAnalytics } = await import("./analytics.js");
    mountAnalytics(roomKey, room);
  }
  void refresh();
  if (!historyView) setInterval(tick, 250);
}
