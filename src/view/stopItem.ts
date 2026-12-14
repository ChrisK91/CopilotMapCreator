import type { Stop } from "../model/types";

export interface StopActions {
  move(from: number, to: number): void;
  remove(id: string): void;
  edit(index: number): void;
}

let draggedStopId: string | null = null;

/** Ein Eintrag der Stoppliste inklusive Drag-and-drop. */
export function createStopItem(stop: Stop, index: number, stops: Stop[], actions: StopActions): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "stop-item";
  item.dataset.stopId = stop.id;

  const dragHandle = document.createElement("button");
  dragHandle.type = "button";
  dragHandle.className = "stop-drag";
  dragHandle.textContent = "⠿";
  dragHandle.draggable = true;
  dragHandle.setAttribute("aria-label", `Drag to reorder ${stop.name}`);
  dragHandle.title = "Drag to reorder";
  dragHandle.addEventListener("dragstart", (event) => {
    draggedStopId = stop.id;
    item.classList.add("dragging");
    event.dataTransfer!.effectAllowed = "move";
    event.dataTransfer!.setData("text/plain", stop.id);
  });
  dragHandle.addEventListener("dragend", () => {
    draggedStopId = null;
    item.classList.remove("dragging");
    item.parentElement?.querySelectorAll(".drag-over").forEach((row) => row.classList.remove("drag-over"));
  });
  item.addEventListener("dragover", (event) => {
    if (!draggedStopId || draggedStopId === stop.id) return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = "move";
    item.classList.add("drag-over");
  });
  item.addEventListener("dragleave", (event) => {
    if (!item.contains(event.relatedTarget as Node | null)) item.classList.remove("drag-over");
  });
  item.addEventListener("drop", (event) => {
    event.preventDefault();
    item.classList.remove("drag-over");
    const sourceId = event.dataTransfer!.getData("text/plain") || draggedStopId;
    const sourceIndex = stops.findIndex((entry) => entry.id === sourceId);
    const targetIndex = stops.findIndex((entry) => entry.id === stop.id);
    if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex) return;
    const rowBounds = item.getBoundingClientRect();
    const insertAfter = event.clientY > rowBounds.top + rowBounds.height / 2;
    let insertionIndex = targetIndex + (insertAfter ? 1 : 0);
    if (sourceIndex < insertionIndex) insertionIndex -= 1;
    actions.move(sourceIndex, insertionIndex);
  });

  const marker = document.createElement("span");
  marker.className = "stop-marker";
  marker.textContent = stop.icon;
  marker.setAttribute("aria-hidden", "true");
  marker.style.backgroundColor = stop.color || "#a9ecce";

  const description = document.createElement("div");
  const name = document.createElement("div");
  name.className = "stop-name";
  name.textContent = `${String(index + 1).padStart(2, "0")}  ${stop.name}`;
  const coordinates = document.createElement("div");
  coordinates.className = "stop-coordinates";
  coordinates.textContent = stop.label
    ? `${stop.label} · ${stop.lat.toFixed(3)}, ${stop.lng.toFixed(3)}`
    : `${stop.lat.toFixed(3)}, ${stop.lng.toFixed(3)}`;
  description.append(name, coordinates);

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "remove-stop";
  remove.textContent = "×";
  remove.setAttribute("aria-label", `Remove ${stop.name}`);
  remove.addEventListener("click", () => actions.remove(stop.id));

  const edit = document.createElement("details");
  edit.className = "stop-edit";
  const editSummary = document.createElement("summary");
  editSummary.textContent = index < stops.length - 1 ? "Waypoint & section settings" : "Waypoint details";
  const editFields = document.createElement("form");
  editFields.className = "stop-edit-fields";
  const labelInput = document.createElement("input");
  labelInput.type = "text";
  labelInput.maxLength = 40;
  labelInput.value = stop.label;
  labelInput.placeholder = "Label";
  labelInput.setAttribute("aria-label", `Label for ${stop.name}`);
  const iconInput = document.createElement("input");
  iconInput.type = "text";
  iconInput.maxLength = 8;
  iconInput.value = stop.icon;
  iconInput.setAttribute("aria-label", `Marker icon for ${stop.name}`);
  const colorInput = document.createElement("input");
  colorInput.type = "color";
  colorInput.value = stop.color || "#a9ecce";
  colorInput.setAttribute("aria-label", `Marker color for ${stop.name}`);
  const save = document.createElement("button");
  save.type = "submit";
  save.textContent = "Save";
  editFields.append(labelInput, iconInput, colorInput, save);
  editFields.addEventListener("submit", (event) => {
    event.preventDefault();
    stop.label = labelInput.value.trim();
    stop.icon = iconInput.value.trim() || "📍";
    stop.color = colorInput.value;
    actions.edit(index);
  });
  const reorder = document.createElement("div");
  reorder.className = "stop-reorder";
  const moveUp = document.createElement("button");
  moveUp.type = "button";
  moveUp.textContent = "Move up";
  moveUp.setAttribute("aria-label", `Move ${stop.name} up`);
  moveUp.disabled = index === 0;
  moveUp.addEventListener("click", () => actions.move(index, index - 1));
  const moveDown = document.createElement("button");
  moveDown.type = "button";
  moveDown.textContent = "Move down";
  moveDown.setAttribute("aria-label", `Move ${stop.name} down`);
  moveDown.disabled = index === stops.length - 1;
  moveDown.addEventListener("click", () => actions.move(index, index + 1));
  reorder.append(moveUp, moveDown);

  const cameraSettings = document.createElement("div");
  cameraSettings.className = "stop-camera";
  edit.append(editSummary, editFields, cameraSettings);
  item.append(dragHandle, marker, description, remove, edit, reorder);
  return item;
}
