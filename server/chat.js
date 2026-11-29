import { checkContactDetails, cleanText, RequestError } from "./room.js";

const MESSAGE_LIMIT = 60;
const MESSAGE_LENGTH = 280;
const MESSAGE_INTERVAL_MS = 2500;
const MESSAGE_ID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

function roomNickname(state, participant, roomKey) {
  if (!participant) return null;
  const entry = state.round.participants.find(({ id }) => id === participant.id);
  if (entry) return entry.name;
  return (participant.room ?? "ybst") === roomKey ? participant.name ?? null : null;
}

export function postChatMessage(state, body, participant, admin, roomKey, now) {
  if (!admin && !participant) {
    throw new RequestError(401, "Mesaj göndermek için odayı yeniden aç.");
  }
  if (typeof body.messageId !== "string" || !MESSAGE_ID.test(body.messageId)) {
    throw new RequestError(400, "Mesaj kimliği geçersiz.");
  }

  if (!admin && state.round.participants.some(({ id, removed }) => id === participant.id && removed)) {
    throw new RequestError(403, "Odaya katılımın bu oturum için sonlandırıldı.");
  }

  const authorId = admin ? "admin" : participant.id;
  const text = cleanText(body.text, MESSAGE_LENGTH, "Mesajını");
  const currentName = admin ? "Yönetici" : roomNickname(state, participant, roomKey);
  const name = currentName ?? cleanText(body.name, 32, "Takma adını");
  const contactMessage = "Sohbette telefon, e-posta veya bağlantı kullanma.";
  checkContactDetails(name, contactMessage);
  checkContactDetails(text, contactMessage);

  const messages = state.chat ?? [];
  const previous = messages.find(({ id }) => id === body.messageId);
  if (previous) {
    if (previous.authorId !== authorId || previous.text !== text) {
      throw new RequestError(409, "Mesajı yeniden yazıp gönder.");
    }
    return currentName ? null : name;
  }
  const last = messages.findLast((message) => message.authorId === authorId);
  if (last && now - last.sentAt < MESSAGE_INTERVAL_MS) {
    throw new RequestError(429, "Yeni mesaj için bir an bekle.");
  }

  state.chat = [
    ...messages.slice(1 - MESSAGE_LIMIT),
    { id: body.messageId, authorId, name, text, sentAt: now, admin },
  ];
  return currentName ? null : name;
}

export function moderateChatMessage(state, body) {
  if (typeof body.hidden !== "boolean") throw new RequestError(400, "Geçersiz sohbet işlemi.");
  const message = state.chat?.find(({ id }) => id === body.messageId);
  if (!message) throw new RequestError(404, "Mesaj bulunamadı.");
  message.hidden = body.hidden;
}

export function presentChat(state, participant, admin, roomKey, moderation) {
  const messages = (state.chat ?? []).filter(({ hidden }) => moderation || !hidden);
  return {
    needsName: !admin && !roomNickname(state, participant, roomKey),
    moderation,
    messages: messages.map(({ id, authorId, name, text, sentAt, admin: staff, hidden }) => ({
      id,
      name,
      text,
      sentAt,
      staff,
      own: admin ? authorId === "admin" : authorId === participant?.id,
      ...(moderation && hidden ? { hidden: true } : {}),
    })),
  };
}
