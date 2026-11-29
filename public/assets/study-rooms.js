const groups = {
  yks: [
    {
      label: "TYT",
      subjects: [
        ["tyt-turkce", "Türkçe"],
        ["tyt-matematik", "Temel Matematik"],
        ["tyt-sosyal", "Sosyal Bilimler"],
        ["tyt-fen", "Fen Bilimleri"],
      ],
    },
    {
      label: "AYT",
      subjects: [
        ["ayt-matematik", "Matematik"],
        ["ayt-edebiyat", "Türk Dili ve Edebiyatı"],
        ["ayt-tarih", "Tarih"],
        ["ayt-cografya", "Coğrafya"],
        ["ayt-felsefe", "Felsefe Grubu"],
        ["ayt-din", "Din Kültürü ve Ahlak Bilgisi"],
        ["ayt-fizik", "Fizik"],
        ["ayt-kimya", "Kimya"],
        ["ayt-biyoloji", "Biyoloji"],
      ],
    },
    {
      label: "YDT",
      subjects: [
        ["ydt-almanca", "Almanca"],
        ["ydt-arapca", "Arapça"],
        ["ydt-fransizca", "Fransızca"],
        ["ydt-ingilizce", "İngilizce"],
        ["ydt-rusca", "Rusça"],
      ],
    },
  ],
  lgs: [
    {
      label: "Sözel",
      subjects: [
        ["lgs-turkce", "Türkçe"],
        ["lgs-inkilap", "T.C. İnkılap Tarihi ve Atatürkçülük"],
        ["lgs-din", "Din Kültürü ve Ahlak Bilgisi"],
        ["lgs-yabanci-dil", "Yabancı Dil"],
      ],
    },
    {
      label: "Sayısal",
      subjects: [
        ["lgs-matematik", "Matematik"],
        ["lgs-fen", "Fen Bilimleri"],
      ],
    },
  ],
};

export const studyRooms = {
  ybst: {
    title: "Odak odası",
    shortName: "YBST",
    path: "/",
    description: "Hedefini yaz, YBST ile aynı anda odaklan.",
  },
  yks: {
    title: "YKS odası",
    shortName: "YKS",
    path: "/yks",
    description: "TYT, AYT veya YDT dersini seç ve ortak sayaçla çalış.",
    example: "Örn. Problemlerden 20 soru çözmek",
    groups: groups.yks,
  },
  lgs: {
    title: "LGS odası",
    shortName: "LGS",
    path: "/lgs",
    description: "Dersini seç, bir hedef belirle ve birlikte odaklan.",
    example: "Örn. Çarpanlar ve katlardan 15 soru çözmek",
    groups: groups.lgs,
  },
};

export function resolveRoom(key) {
  return Object.hasOwn(studyRooms, key) ? studyRooms[key] : null;
}

export function subjectLabel(room, subjectId) {
  for (const group of room.groups ?? []) {
    const subject = group.subjects.find(([id]) => id === subjectId);
    if (subject) return room === studyRooms.yks ? group.label + " · " + subject[1] : subject[1];
  }
  return null;
}

export function roomPage(path, roomKey) {
  const room = studyRooms[roomKey];
  return path + (room.path === "/" ? "" : "?room=" + roomKey);
}
