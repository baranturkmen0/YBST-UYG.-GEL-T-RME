export function fillSubjectOptions(select, room, { first = "Ders seç", allowEmpty = false, group = null } = {}) {
  const initial = new Option(first, "", true, true);
  initial.disabled = !allowEmpty;
  select.replaceChildren(initial);
  for (const category of room.groups ?? []) {
    if (group && category.label !== group) continue;
    const choices = document.createElement("optgroup");
    choices.label = category.label;
    for (const [id, label] of category.subjects) choices.append(new Option(label, id));
    select.append(choices);
  }
}
