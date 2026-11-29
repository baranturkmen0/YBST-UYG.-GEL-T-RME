const timeFormat = new Intl.DateTimeFormat("tr-TR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Istanbul",
});

function chatMessage(message, moderation) {
  const item = document.createElement("li");
  item.className = "chat-message";
  item.dataset.own = String(message.own);
  item.dataset.hidden = String(Boolean(message.hidden));

  const header = document.createElement("div");
  header.className = "chat-byline";
  const author = document.createElement("strong");
  author.className = "chat-author";
  author.textContent = message.name + (message.own ? " · Sen" : "");
  if (message.staff) {
    const badge = document.createElement("span");
    badge.className = "icon chat-staff";
    badge.textContent = "admin_panel_settings";
    badge.setAttribute("aria-label", "Yönetici rozeti");
    badge.setAttribute("role", "img");
    author.append(badge);
  }
  const time = document.createElement("time");
  time.dateTime = new Date(message.sentAt).toISOString();
  time.textContent = timeFormat.format(message.sentAt);
  header.append(author, time);

  const text = document.createElement("p");
  text.className = "chat-body";
  text.textContent = message.text;
  item.append(header, text);

  if (moderation) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "plain-button chat-action";
    button.dataset.messageId = message.id;
    button.dataset.hide = String(!message.hidden);
    button.textContent = message.hidden ? "Gizli · Göster" : "Mesajı gizle";
    button.setAttribute("aria-label", message.name + (message.hidden ? " mesajını göster" : " mesajını gizle"));
    item.append(button);
  }
  return item;
}

export function createChat(send) {
  const byId = (id) => document.getElementById(id);
  const form = byId("chat-form");
  const name = byId("chat-name");
  const text = byId("chat-text");
  const submit = byId("chat-send");
  const scroller = byId("chat-scroll");
  const list = byId("chat-messages");
  let canSend = false;
  let needsName = false;
  let draftId;
  let rendered = new Map();

  function updateCount() {
    byId("chat-count").textContent = text.value.length + " / 280";
  }

  function configure(locked) {
    name.disabled = locked || !needsName;
    text.disabled = locked || !canSend;
    submit.disabled = locked || !canSend;
    for (const button of list.querySelectorAll("button")) button.disabled = locked;
  }

  for (const field of [name, text]) {
    field.addEventListener("input", () => {
      draftId = undefined;
      updateCount();
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!canSend || submit.disabled) return;
    draftId ??= crypto.randomUUID();
    const result = await send({
      intent: "chat.send", messageId: draftId, text: text.value,
      ...(needsName ? { name: name.value } : {}),
    }, "chat-feedback");
    if (result) {
      draftId = undefined;
      text.value = "";
      updateCount();
      scroller.scrollTop = scroller.scrollHeight;
    }
  });

  list.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-message-id]");
    if (!button) return;
    const hidden = button.dataset.hide === "true";
    void send({ intent: "admin.chat", messageId: button.dataset.messageId, hidden }, "chat-feedback",
      hidden ? "Mesaj gizlendi." : "Mesaj yeniden görünür.");
  });

  return {
    render(chat, visible, locked) {
      byId("chat-panel").hidden = !visible;
      byId("chat-jump").hidden = !visible;
      byId("workspace-layout").classList.toggle("with-chat", visible);
      if (!visible) return;

      canSend = Boolean(chat);
      needsName = chat?.needsName ?? false;
      byId("chat-name-field").hidden = !needsName;
      name.required = needsName;
      const messages = chat?.messages ?? [];
      const atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 45;
      const next = new Map();
      for (const message of messages) {
        const signature = JSON.stringify([message, chat.moderation]);
        const matched = rendered.get(message.id);
        next.set(message.id, matched?.signature === signature
          ? matched
          : { signature, node: chatMessage(message, chat.moderation) });
      }
      for (const [id, previous] of rendered) {
        if (next.get(id)?.node !== previous.node) previous.node.remove();
      }
      let previous = null;
      for (const { node } of next.values()) {
        const sibling = previous ? previous.nextSibling : list.firstChild;
        if (sibling !== node) list.insertBefore(node, sibling);
        previous = node;
      }
      rendered = next;
      byId("chat-empty").hidden = messages.length > 0;
      byId("chat-empty-copy").textContent = chat ? "Henüz mesaj yok. İlk mesajı yazabilirsin." : "Sohbet yükleniyor…";
      list.hidden = messages.length === 0;
      configure(locked);
      if (atEnd) scroller.scrollTop = scroller.scrollHeight;
    },
    setLocked: configure,
  };
}
