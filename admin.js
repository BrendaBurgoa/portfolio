const STORAGE_KEY = "brenda-portfolio-cms-draft-v1";
const DRAFT_DATABASE = "brenda-portfolio-cms";
const DRAFT_STORE = "drafts";
const DRAFT_KEY = "latest";
const PROJECTS_URL = new URL("./projects.json", window.location.href);
const workspace = document.querySelector("#workspace");
const notice = document.querySelector("#notice");
const saveState = document.querySelector("#save-state");
const previewFrame = document.querySelector("#preview-frame");
const previewFrameWrap = document.querySelector("#preview-frame-wrap");
const BLOCK_TYPES = [
  ["text", "Text"],
  ["image", "Image"],
  ["fullWidth", "Full width image"],
  ["gallery", "Gallery"],
  ["compare", "Compare"],
  ["video", "YouTube video"],
  ["quote", "Quote"],
  ["metrics", "Metrics"],
  ["process", "Process"],
];
const SECTION_TITLES = [
  ["overview", "Overview"],
  ["challenge", "The challenge"],
  ["research", "Research & discovery"],
  ["solution", "The solution"],
  ["design-process", "Design process"],
  ["final-design", "Final design"],
  ["results", "Results & impact"],
  ["reflection", "Reflection"],
];

let data = [];
let selectedDeckId = "";
let selectedProjectId = "";
let view = "dashboard";
let previewReady = false;
let saveTimer = null;
let previewTimer = null;
let previewPatchTimer = null;
let pendingPreviewProjectId = "";
let pendingPreviewPatches = new Map();
let noticeTimer = null;

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (character) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character],
  );

function getProject(deckId = selectedDeckId, projectId = selectedProjectId) {
  const deck = data.find((item) => item.id === deckId);
  return {
    deck,
    project: deck?.cards.find((item) => item.id === projectId),
  };
}

function selectedProject() {
  return getProject().project;
}

function getPublished(project) {
  return project.publicationStatus !== "draft";
}

function noticeUser(message, isError = false) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.classList.toggle("is-error", isError);
  notice.hidden = false;
  noticeTimer = setTimeout(() => {
    notice.hidden = true;
  }, isError ? 9000 : 5500);
}

function setSaveState(message, isError = false) {
  saveState.textContent = message;
  saveState.classList.toggle("is-error", isError);
}

function openDraftDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DRAFT_DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DRAFT_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("No se pudo abrir la base de borradores."));
  });
}

async function readDraft() {
  const database = await openDraftDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(DRAFT_STORE, "readonly");
    const request = transaction.objectStore(DRAFT_STORE).get(DRAFT_KEY);
    let draft = null;
    request.onsuccess = () => {
      draft = request.result || null;
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(draft);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error("No se pudo leer el borrador local."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error("Se canceló la lectura del borrador local."));
    };
  });
}

async function persistDraft(draft) {
  const database = await openDraftDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(DRAFT_STORE, "readwrite");
    transaction.objectStore(DRAFT_STORE).put(draft, DRAFT_KEY);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error("No se pudo guardar el borrador local."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error("Se canceló el guardado del borrador local."));
    };
  });
}

function isValidData(value) {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (deck) =>
        deck &&
        typeof deck.id === "string" &&
        typeof deck.name === "string" &&
        Array.isArray(deck.cards) &&
        deck.cards.every(
          (project) => {
            const requiredCaseStudyFields = [
              "role",
              "year",
              "status",
              "duration",
              "team",
              "platform",
              "disciplines",
              "heroImage",
              "heroAlt",
            ];
            return (
              project &&
              typeof project.id === "string" &&
              typeof project.title === "string" &&
              project.caseStudy &&
              requiredCaseStudyFields.every(
                (key) => typeof project.caseStudy[key] === "string",
              ) &&
              Array.isArray(project.caseStudy.sections) &&
              project.caseStudy.sections.every(
                (section) =>
                  typeof section.id === "string" &&
                  typeof section.title === "string" &&
                  typeof section.intro === "string" &&
                  Array.isArray(section.blocks),
              )
            );
          },
        ),
    )
  );
}

function saveDraft() {
  clearTimeout(saveTimer);
  setSaveState("Guardando borrador…");
  saveTimer = setTimeout(async () => {
    try {
      await persistDraft({ savedAt: new Date().toISOString(), data });
      setSaveState("Borrador guardado en este navegador");
    } catch (error) {
      console.error("No se pudo guardar el borrador local:", error);
      setSaveState("No se pudo guardar el borrador", true);
      noticeUser(
        "El navegador no pudo guardar el borrador local. Exportá el JSON para conservar los cambios.",
        true,
      );
    }
  }, 350);
}

function requestPreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(sendPreview, 130);
}

function sendPreview() {
  if (!previewReady || !previewFrame.contentWindow) return;
  clearTimeout(previewPatchTimer);
  pendingPreviewProjectId = "";
  pendingPreviewPatches.clear();
  const { deck, project } = getProject();
  if (!deck || !project) {
    previewFrame.contentWindow.postMessage(
      { type: "portfolio-cms-preview-clear" },
      window.location.origin,
    );
    return;
  }
  const previewDecks = data.map((item) => ({
    id: item.id,
    name: item.name,
    cards: item.cards.map((card) =>
      item.id === deck.id && card.id === project.id
        ? card
        : {
            id: card.id,
            title: card.title,
            publicationStatus: card.publicationStatus,
          },
    ),
  }));
  previewFrame.contentWindow.postMessage(
    {
      type: "portfolio-cms-preview",
      decks: previewDecks,
      deckId: deck.id,
      projectId: project.id,
    },
    window.location.origin,
  );
}

function sendPreviewPatch(path, value) {
  if (!previewReady || !previewFrame.contentWindow) return;
  if (pendingPreviewProjectId !== selectedProjectId) {
    pendingPreviewProjectId = selectedProjectId;
    pendingPreviewPatches.clear();
  }
  pendingPreviewPatches.set(path, value);
  clearTimeout(previewPatchTimer);
  previewPatchTimer = setTimeout(() => {
    const updates = [...pendingPreviewPatches].map(([updatePath, updateValue]) => ({
      path: updatePath,
      value: updateValue,
    }));
    const projectId = pendingPreviewProjectId;
    pendingPreviewProjectId = "";
    pendingPreviewPatches.clear();
    previewFrame.contentWindow?.postMessage(
      { type: "portfolio-cms-preview-patch", projectId, updates },
      window.location.origin,
    );
  }, 130);
}

function persistAndPreview() {
  saveDraft();
  requestPreview();
}

function field(path, label, value, options = {}) {
  const hint = options.hint
    ? `<small class="cms-field-hint">${escapeHtml(options.hint)}</small>`
    : "";
  const input = options.multiline
    ? `<div class="cms-textarea-wrap"><div class="cms-textarea-toolbar"><button class="cms-textarea-tool" type="button" data-action="toggle-bold" title="Negrita (Ctrl o Cmd + B)"><strong>B</strong></button><button class="cms-textarea-tool" type="button" data-action="toggle-bullets" title="Agregar o quitar viñetas">• Lista</button></div><textarea class="cms-textarea" data-path="${escapeHtml(path)}" placeholder="${escapeHtml(options.placeholder || "")}">${escapeHtml(value)}</textarea></div>`
    : `<input class="cms-input" data-path="${escapeHtml(path)}" value="${escapeHtml(value)}" placeholder="${escapeHtml(options.placeholder || "")}"${options.type ? ` type="${escapeHtml(options.type)}"` : ""}${options.slug ? ' data-project-slug="true"' : ""} />`;
  return `<div class="cms-field${options.className ? ` ${options.className}` : ""}"><span>${escapeHtml(label)}</span>${input}${hint}</div>`;
}

function selectField(path, label, value, options) {
  return `<label class="cms-field"><span>${escapeHtml(label)}</span><select class="cms-select" data-path="${escapeHtml(path)}">${options
    .map(
      ([optionValue, optionLabel]) =>
        `<option value="${escapeHtml(optionValue)}"${value === optionValue ? " selected" : ""}>${escapeHtml(optionLabel)}</option>`,
    )
    .join("")}</select></label>`;
}

function imageField(path, label, value, options = {}) {
  const image = value
    ? `<img class="cms-image-preview" src="${escapeHtml(value)}" alt="" loading="lazy" />`
    : "";
  return `<div class="cms-field${options.className ? ` ${options.className}` : ""}"><span>${escapeHtml(label)}</span><div class="cms-image-editor"><input class="cms-input" data-path="${escapeHtml(path)}" value="${escapeHtml(value)}" placeholder="images/projects/imagen.png o una URL" /><label class="cms-upload-label">Elegir imagen<input class="cms-visually-hidden" type="file" accept="image/*" data-image-path="${escapeHtml(path)}" /></label>${image}<button class="cms-button cms-button--quiet cms-button--small" type="button" data-action="clear-image" data-path="${escapeHtml(path)}">Quitar imagen</button></div><small class="cms-field-hint">Las imágenes elegidas se guardan como datos embebidos en el JSON exportado. Para mantener la carpeta assets, podés copiar el archivo a images/ y pegar su ruta aquí.</small></div>`;
}

function projectCard(deck, project, index) {
  const published = getPublished(project);
  const cover = project.image || project.caseStudy?.heroImage || "";
  return `<article class="cms-project-card" draggable="true" data-project-card="true" data-deck-id="${escapeHtml(deck.id)}" data-project-id="${escapeHtml(project.id)}">
    <div class="cms-project-thumb">${cover ? `<img src="${escapeHtml(cover)}" alt="" loading="lazy" />` : ""}</div>
    <div class="cms-project-info"><h3>${escapeHtml(project.title || "Untitled project")}</h3><p>${escapeHtml(deck.name)} · ${escapeHtml(project.year || project.caseStudy?.year || "Año pendiente")} · Orden ${index + 1}</p></div>
    <div class="cms-project-side"><span class="cms-badge${published ? "" : " is-draft"}">${published ? "Published" : "Draft"}</span><div class="cms-row-actions">
      <button class="cms-icon-button" type="button" title="Editar" aria-label="Editar ${escapeHtml(project.title)}" data-action="edit-project" data-deck-id="${escapeHtml(deck.id)}" data-project-id="${escapeHtml(project.id)}">↗</button>
      <button class="cms-icon-button" type="button" title="Duplicar" aria-label="Duplicar ${escapeHtml(project.title)}" data-action="duplicate-project" data-deck-id="${escapeHtml(deck.id)}" data-project-id="${escapeHtml(project.id)}">＋</button>
      <button class="cms-icon-button" type="button" title="Mover arriba" aria-label="Mover arriba ${escapeHtml(project.title)}" data-action="move-project" data-direction="-1" data-deck-id="${escapeHtml(deck.id)}" data-project-id="${escapeHtml(project.id)}">↑</button>
      <button class="cms-icon-button" type="button" title="Mover abajo" aria-label="Mover abajo ${escapeHtml(project.title)}" data-action="move-project" data-direction="1" data-deck-id="${escapeHtml(deck.id)}" data-project-id="${escapeHtml(project.id)}">↓</button>
    </div></div></article>`;
}

function renderDashboard() {
  const projectCount = data.reduce((count, deck) => count + deck.cards.length, 0);
  workspace.innerHTML = `<div class="cms-page-heading"><div><p class="cms-overline">CONTENT LIBRARY · ${projectCount} PROYECTOS</p><h2>Todos tus proyectos</h2><p>Administrá proyectos y colecciones. Arrastrá una fila para cambiar el orden dentro de su mazo.</p></div></div>
    <div class="cms-project-tools">
      <input class="cms-input" id="project-search" type="search" placeholder="Buscar por nombre…" aria-label="Buscar proyectos" />
      <select class="cms-select" id="deck-filter" aria-label="Filtrar por colección"><option value="">Todas las colecciones</option>${data.map((deck) => `<option value="${escapeHtml(deck.id)}">${escapeHtml(deck.name)}</option>`).join("")}</select>
    </div>
    ${data
      .map(
        (deck) =>
          `<section class="cms-project-group" data-deck-group="${escapeHtml(deck.id)}"><div class="cms-panel-heading"><h3>${escapeHtml(deck.name)}</h3><span class="cms-overline">${deck.cards.length} PROJECTS</span></div><div class="cms-project-grid">${deck.cards.map((project, index) => projectCard(deck, project, index)).join("") || '<div class="cms-empty">No hay proyectos en este mazo.</div>'}</div></section>`,
      )
      .join("")}`;
  document.querySelector("#page-title").textContent = "Projects";
  document.querySelector("#new-project").hidden = false;
}

function blockTemplate(type) {
  const templates = {
    text: { type, title: "", text: "" },
    image: { type, image: "", alt: "", caption: "" },
    fullWidth: { type, image: "", alt: "", caption: "" },
    gallery: { type, images: [] },
    compare: { type, items: [{ label: "Antes", image: "", alt: "", caption: "" }, { label: "Después", image: "", alt: "", caption: "" }] },
    video: { type, url: "", caption: "" },
    quote: { type, quote: "", author: "" },
    metrics: { type, items: [{ value: "", label: "", description: "" }] },
    process: { type, steps: [{ title: "", text: "", image: "", alt: "", caption: "" }] },
  };
  return JSON.parse(JSON.stringify(templates[type]));
}

function renderImageItems(items, path, itemType) {
  return items
    .map((item, index) => {
      const base = `${path}.${index}`;
      const label = itemType === "compare" ? "Comparación" : `Imagen ${index + 1}`;
      return `<div class="cms-image-row"><div class="cms-form-grid">
        ${itemType === "compare" ? field(`${base}.label`, `${label} · etiqueta`, item.label || "") : ""}
        ${imageField(`${base}.${itemType === "gallery" ? "src" : "image"}`, "Imagen", itemType === "gallery" ? item.src : item.image)}
        ${field(`${base}.alt`, "Texto alternativo", item.alt || "")}
        ${field(`${base}.caption`, "Caption", item.caption || "")}
      </div><div class="cms-item-order"><button class="cms-icon-button" type="button" aria-label="Mover hacia arriba" data-action="move-item" data-direction="-1" data-section-index="${path.split(".")[2]}" data-block-index="${path.split(".")[4]}" data-item-index="${index}" data-item-type="${itemType}">↑</button><button class="cms-icon-button" type="button" aria-label="Mover hacia abajo" data-action="move-item" data-direction="1" data-section-index="${path.split(".")[2]}" data-block-index="${path.split(".")[4]}" data-item-index="${index}" data-item-type="${itemType}">↓</button><button class="cms-icon-button" type="button" aria-label="Eliminar imagen" title="Eliminar imagen" data-action="remove-item" data-section-index="${path.split(".")[2]}" data-block-index="${path.split(".")[4]}" data-item-index="${index}" data-item-type="${itemType}">×</button></div></div>`;
    })
    .join("");
}

function renderMetricItems(items, sectionIndex, blockIndex) {
  return items
    .map(
      (item, index) =>
        `<div class="cms-repeater-row"><div class="cms-form-grid">
          ${field(`caseStudy.sections.${sectionIndex}.blocks.${blockIndex}.items.${index}.value`, "Valor", item.value || "")}
          ${field(`caseStudy.sections.${sectionIndex}.blocks.${blockIndex}.items.${index}.label`, "Etiqueta", item.label || "")}
          ${field(`caseStudy.sections.${sectionIndex}.blocks.${blockIndex}.items.${index}.description`, "Descripción", item.description || "", { multiline: true, className: "cms-span-2" })}
        </div><div class="cms-item-order"><button class="cms-icon-button" type="button" aria-label="Mover métrica arriba" data-action="move-item" data-direction="-1" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" data-item-index="${index}" data-item-type="metrics">↑</button><button class="cms-icon-button" type="button" aria-label="Mover métrica abajo" data-action="move-item" data-direction="1" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" data-item-index="${index}" data-item-type="metrics">↓</button><button class="cms-icon-button" type="button" aria-label="Eliminar métrica" title="Eliminar métrica" data-action="remove-item" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" data-item-index="${index}" data-item-type="metrics">×</button></div></div>`,
    )
    .join("");
}

function renderProcessSteps(steps, sectionIndex, blockIndex) {
  return steps
    .map(
      (step, index) =>
        `<div class="cms-repeater-row"><div class="cms-form-grid">
          ${field(`caseStudy.sections.${sectionIndex}.blocks.${blockIndex}.steps.${index}.title`, `Paso ${index + 1} · título`, step.title || "")}
          ${field(`caseStudy.sections.${sectionIndex}.blocks.${blockIndex}.steps.${index}.text`, "Descripción", step.text || "", { multiline: true, className: "cms-span-2" })}
          ${imageField(`caseStudy.sections.${sectionIndex}.blocks.${blockIndex}.steps.${index}.image`, "Imagen del paso", step.image || "", { className: "cms-span-2" })}
          ${field(`caseStudy.sections.${sectionIndex}.blocks.${blockIndex}.steps.${index}.alt`, "Texto alternativo", step.alt || "")}
          ${field(`caseStudy.sections.${sectionIndex}.blocks.${blockIndex}.steps.${index}.caption`, "Caption", step.caption || "")}
        </div><div class="cms-item-order"><button class="cms-icon-button" type="button" aria-label="Mover paso arriba" data-action="move-item" data-direction="-1" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" data-item-index="${index}" data-item-type="process">↑</button><button class="cms-icon-button" type="button" aria-label="Mover paso abajo" data-action="move-item" data-direction="1" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" data-item-index="${index}" data-item-type="process">↓</button><button class="cms-icon-button" type="button" aria-label="Eliminar paso" title="Eliminar paso" data-action="remove-item" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" data-item-index="${index}" data-item-type="process">×</button></div></div>`,
    )
    .join("");
}

function blockFields(block, sectionIndex, blockIndex) {
  const path = `caseStudy.sections.${sectionIndex}.blocks.${blockIndex}`;
  if (block.type === "text") {
    return `<div class="cms-form-grid">${field(`${path}.title`, "Título", block.title || "")}${field(`${path}.text`, "Contenido", block.text || "", { multiline: true, className: "cms-span-2" })}</div>`;
  }
  if (block.type === "image" || block.type === "fullWidth") {
    return `<div class="cms-form-grid">${imageField(`${path}.image`, "Imagen", block.image || "", { className: "cms-span-2" })}${field(`${path}.alt`, "Texto alternativo", block.alt || "")}${field(`${path}.caption`, "Caption", block.caption || "")}</div>`;
  }
  if (block.type === "gallery" || block.type === "compare") {
    const key = block.type === "gallery" ? "images" : "items";
    const items = block[key] || [];
    return `${items.length ? renderImageItems(items, `${path}.${key}`, block.type) : '<div class="cms-empty">Todavía no hay imágenes. Agregá una para completar este bloque.</div>'}<div class="cms-add-row"><button class="cms-button cms-button--quiet cms-button--small" type="button" data-action="add-item" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" data-item-type="${block.type}">+ Add image</button></div>`;
  }
  if (block.type === "video") {
    return `<div class="cms-form-grid">${field(`${path}.url`, "Link de YouTube", block.url || "", { placeholder: "https://youtu.be/... o https://youtube.com/watch?v=...", className: "cms-span-2", hint: "Acepta enlaces normales de YouTube, youtu.be y enlaces embed." })}${field(`${path}.caption`, "Caption", block.caption || "", { className: "cms-span-2" })}</div>`;
  }
  if (block.type === "quote") {
    return `<div class="cms-form-grid">${field(`${path}.quote`, "Cita", block.quote || "", { multiline: true, className: "cms-span-2" })}${field(`${path}.author`, "Autor / fuente", block.author || "")}</div>`;
  }
  if (block.type === "metrics") {
    const items = block.items || [];
    return `${items.length ? renderMetricItems(items, sectionIndex, blockIndex) : '<div class="cms-empty">Agregá una métrica solo si existe un dato verificable.</div>'}<div class="cms-add-row"><button class="cms-button cms-button--quiet cms-button--small" type="button" data-action="add-item" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" data-item-type="metrics">+ Add metric</button></div>`;
  }
  if (block.type === "process") {
    const steps = block.steps || [];
    return `${steps.length ? renderProcessSteps(steps, sectionIndex, blockIndex) : '<div class="cms-empty">Agregá las etapas reales del proceso.</div>'}<div class="cms-add-row"><button class="cms-button cms-button--quiet cms-button--small" type="button" data-action="add-item" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" data-item-type="process">+ Add step</button></div>`;
  }
  return `<p class="cms-field-hint">Tipo de bloque no reconocido: ${escapeHtml(block.type)}</p>`;
}

function renderBlock(block, sectionIndex, blockIndex) {
  const typeLabel = BLOCK_TYPES.find(([type]) => type === block.type)?.[1] || block.type;
  return `<article class="cms-block-card" data-drop-kind="block" data-section-index="${sectionIndex}" data-block-index="${blockIndex}">
    <div class="cms-block-heading"><h4>${escapeHtml(typeLabel)} · ${String(blockIndex + 1).padStart(2, "0")}</h4><div class="cms-heading-actions">
      <button class="cms-drag-handle" type="button" draggable="true" data-drag-kind="block" data-section-index="${sectionIndex}" data-block-index="${blockIndex}" aria-label="Arrastrar bloque para reordenar">⠿ Drag</button>
      <button class="cms-icon-button" type="button" aria-label="Mover bloque arriba" data-action="move-block" data-direction="-1" data-section-index="${sectionIndex}" data-block-index="${blockIndex}">↑</button>
      <button class="cms-icon-button" type="button" aria-label="Mover bloque abajo" data-action="move-block" data-direction="1" data-section-index="${sectionIndex}" data-block-index="${blockIndex}">↓</button>
      <button class="cms-icon-button" type="button" aria-label="Duplicar bloque" data-action="duplicate-block" data-section-index="${sectionIndex}" data-block-index="${blockIndex}">＋</button>
      <button class="cms-icon-button" type="button" aria-label="Eliminar bloque" data-action="remove-block" data-section-index="${sectionIndex}" data-block-index="${blockIndex}">×</button>
    </div></div>${blockFields(block, sectionIndex, blockIndex)}</article>`;
}

const collapsedSectionIds = new Set((() => {
  try {
    return JSON.parse(localStorage.getItem("portfolio-cms-collapsed-sections") || "[]");
  } catch {
    return [];
  }
})());

function saveCollapsedSections() {
  localStorage.setItem("portfolio-cms-collapsed-sections", JSON.stringify([...collapsedSectionIds]));
}

function renderSection(section, sectionIndex) {
  const sectionKey = section.id || `section-${sectionIndex}`;
  return `<details class="cms-section-card cms-section-tone-${sectionIndex % 5}" data-drop-kind="section" data-section-index="${sectionIndex}" data-section-key="${escapeHtml(sectionKey)}"${collapsedSectionIds.has(sectionKey) ? "" : " open"}>
    <summary class="cms-section-heading"><h3><span class="cms-section-chevron" aria-hidden="true">›</span>${String(sectionIndex + 1).padStart(2, "0")} · ${escapeHtml(section.title || "Untitled section")}</h3><div class="cms-heading-actions">
      <button class="cms-drag-handle" type="button" draggable="true" data-drag-kind="section" data-section-index="${sectionIndex}" aria-label="Arrastrar sección para reordenar">⠿ Drag</button>
      <button class="cms-icon-button" type="button" aria-label="Mover sección arriba" data-action="move-section" data-direction="-1" data-section-index="${sectionIndex}">↑</button>
      <button class="cms-icon-button" type="button" aria-label="Mover sección abajo" data-action="move-section" data-direction="1" data-section-index="${sectionIndex}">↓</button>
      <button class="cms-icon-button" type="button" aria-label="Eliminar sección" data-action="remove-section" data-section-index="${sectionIndex}">×</button>
    </div></summary>
    <div class="cms-section-body">
      <div class="cms-form-grid">${field(`caseStudy.sections.${sectionIndex}.id`, "Section ID", section.id || "")}${field(`caseStudy.sections.${sectionIndex}.title`, "Title", section.title || "")}${field(`caseStudy.sections.${sectionIndex}.intro`, "Intro", section.intro || "", { multiline: true, className: "cms-span-2" })}</div>
      <div class="cms-block-list">${(section.blocks || []).map((block, blockIndex) => renderBlock(block, sectionIndex, blockIndex)).join("") || '<div class="cms-empty">Esta sección todavía no tiene bloques.</div>'}</div>
      <div class="cms-add-row"><select class="cms-select" aria-label="Tipo de bloque">${BLOCK_TYPES.map(([type, label]) => `<option value="${escapeHtml(type)}">${escapeHtml(label)}</option>`).join("")}</select><button class="cms-button cms-button--quiet cms-button--small" type="button" data-action="add-block" data-section-index="${sectionIndex}">+ Add block</button></div>
    </div>
  </details>`;
}

function renderEditor() {
  const { deck, project } = getProject();
  if (!deck || !project) {
    view = "dashboard";
    renderDashboard();
    return;
  }
  const caseStudy = project.caseStudy;
  const isPublished = getPublished(project);
  const deckOptions = data.map((item) => [item.id, item.name]);
  const sectionList = caseStudy.sections || [];
  workspace.innerHTML = `<div class="cms-editor-title"><div><p class="cms-overline">PROJECT EDITOR · ${escapeHtml(deck.name)}</p><h2>${escapeHtml(project.title || "New project")}</h2></div><div class="cms-editor-actions"><button class="cms-button cms-button--quiet cms-button--small" type="button" data-action="duplicate-project" data-deck-id="${escapeHtml(deck.id)}" data-project-id="${escapeHtml(project.id)}">Duplicate</button><button class="cms-button cms-button--danger cms-button--small" type="button" data-action="delete-project" data-deck-id="${escapeHtml(deck.id)}" data-project-id="${escapeHtml(project.id)}">Delete</button><button class="cms-button cms-button--quiet cms-button--small" type="button" data-action="dashboard">← Projects</button></div></div>
    <div class="cms-publish-bar"><p>${isPublished ? "Este proyecto está visible en el portfolio público." : "Este proyecto es un borrador y no aparece en el portfolio público."}</p><button class="cms-button ${isPublished ? "cms-button--quiet" : "cms-button--primary"} cms-button--small" type="button" data-action="toggle-publish" data-publish="${isPublished ? "draft" : "published"}">${isPublished ? "Unpublish" : "Publish"}</button></div>
    <section class="cms-panel"><div class="cms-panel-heading"><div><h3>Project information</h3><p>Datos de la carta y de la landing del proyecto.</p></div></div><div class="cms-form-grid">
      ${field("title", "Project name", project.title, { className: "cms-span-2" })}
      ${field("id", "Slug / URL", project.id, { slug: true, hint: `URL pública: #project/${deck.id}/${project.id}` })}
      ${field("desc", "Short description", project.desc || "", { multiline: true })}
      ${selectField("deckId", "Category / deck", deck.id, deckOptions)}
      ${field("year", "Year", project.year || caseStudy.year || "")}
      ${field("kind", "Project type", project.kind || "")}
      ${field("tag", "Tags / discipline", project.tag || "")}
      ${field("caseStudy.role", "My role", caseStudy.role || "")}
      ${field("caseStudy.duration", "Duration", caseStudy.duration || "")}
      ${field("caseStudy.team", "Team", caseStudy.team || "")}
      ${field("caseStudy.platform", "Platform", caseStudy.platform || "")}
      ${field("caseStudy.disciplines", "Disciplines", caseStudy.disciplines || "")}
      ${field("caseStudy.status", "Project status / outcome", caseStudy.status || "")}
      ${field("caseStudy.backgroundColor", "Case study background color", caseStudy.backgroundColor || "#a0edff", { type: "color", hint: "El texto se adapta automáticamente al contraste del fondo." })}
      ${imageField("image", "Project thumbnail", project.image || "", { className: "cms-span-2" })}
      ${field("imageAlt", "Thumbnail alt text", project.imageAlt || "")}
      ${imageField("caseStudy.heroImage", "Hero image", caseStudy.heroImage || "", { className: "cms-span-2" })}
      ${field("caseStudy.heroAlt", "Hero alt text", caseStudy.heroAlt || "")}
      ${field("visual", "Card background (CSS)", project.visual || "", { hint: "Conservá un color o gradiente CSS válido." })}
      ${field("ink", "Card accent color", project.ink || "")}
      ${field("mark", "Card mark", project.mark || "")}
    </div></section>
    <section class="cms-panel"><div class="cms-panel-heading"><div><h3>Case study sections</h3><p>Arrastrá las secciones o usá las flechas para cambiar su orden.</p></div><button class="cms-button cms-button--quiet cms-button--small" type="button" data-action="add-section">+ Add section</button></div>
      <div class="cms-section-list">${sectionList.map(renderSection).join("") || '<div class="cms-empty">Agregá la primera sección del case study.</div>'}</div>
    </section>`;
  document.querySelector("#page-title").textContent = "Edit project";
  document.querySelector("#new-project").hidden = true;
}

function renderWorkspace() {
  if (view === "editor") renderEditor();
  else renderDashboard();
}

function setPath(object, path, value) {
  const parts = path.split(".");
  const last = parts.pop();
  const target = parts.reduce((current, part) => current[part], object);
  target[last] = value;
}

function slugify(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function uniqueSlug(base, deck, ignoredId = "") {
  const initial = slugify(base) || "new-project";
  let candidate = initial;
  let suffix = 2;
  while (deck.cards.some((project) => project.id === candidate && candidate !== ignoredId)) {
    candidate = `${initial}-${suffix++}`;
  }
  return candidate;
}

function newProjectTemplate() {
  return {
    id: "",
    title: "New project",
    kind: "",
    year: "",
    tag: "",
    desc: "",
    visual: "#e8eee8",
    ink: "#173d31",
    mark: "✳",
    image: "",
    imageAlt: "",
    detail: "",
    role: "",
    status: "",
    publicationStatus: "draft",
    caseStudy: {
      role: "",
      year: "",
      status: "",
      duration: "",
      team: "",
      platform: "",
      disciplines: "",
      heroImage: "",
      heroAlt: "",
      sections: SECTION_TITLES.map(([id, title]) => ({
        id,
        title,
        intro: "",
        blocks: [],
      })),
    },
  };
}

function updateProjectPath(path, value) {
  if (path === "deckId") {
    moveProjectToDeck(value);
    return;
  }
  const project = selectedProject();
  if (!project) return;
  if (path === "year") {
    project.year = value;
    project.caseStudy.year = value;
  } else {
    setPath(project, path, value);
  }
  if (path === "caseStudy.role") project.role = value;
  if (path === "caseStudy.status") project.status = value;
  saveDraft();
  sendPreviewPatch(path, value);
}

function moveProjectToDeck(destinationId) {
  if (destinationId === selectedDeckId) return;
  const destination = data.find((deck) => deck.id === destinationId);
  const current = getProject();
  if (!destination || !current.deck || !current.project) return;
  current.deck.cards.splice(current.deck.cards.indexOf(current.project), 1);
  current.project.id = uniqueSlug(current.project.id, destination);
  destination.cards.push(current.project);
  selectedDeckId = destination.id;
  selectedProjectId = current.project.id;
  persistAndPreview();
  renderWorkspace();
  noticeUser(`Proyecto movido a ${destination.name}. Su URL cambió a #project/${destination.id}/${current.project.id}.`);
}

function defaultSection() {
  const sections = selectedProject()?.caseStudy.sections || [];
  let id = "new-section";
  let suffix = 2;
  while (sections.some((section) => section.id === id)) {
    id = `new-section-${suffix++}`;
  }
  return { id, title: "New section", intro: "", blocks: [] };
}

function addProject() {
  const deck = data.find((item) => item.id === selectedDeckId) || data[0];
  if (!deck) return;
  const project = newProjectTemplate();
  project.id = uniqueSlug("new-project", deck);
  deck.cards.push(project);
  selectedDeckId = deck.id;
  selectedProjectId = project.id;
  view = "editor";
  persistAndPreview();
  renderWorkspace();
}

function duplicateProject(deckId, projectId) {
  const { deck, project } = getProject(deckId, projectId);
  if (!deck || !project) return;
  const copy = structuredClone(project);
  copy.id = uniqueSlug(`${project.id}-copy`, deck);
  copy.title = `${project.title} (copy)`;
  copy.publicationStatus = "draft";
  deck.cards.splice(deck.cards.indexOf(project) + 1, 0, copy);
  selectedDeckId = deck.id;
  selectedProjectId = copy.id;
  view = "editor";
  persistAndPreview();
  renderWorkspace();
  noticeUser("Se creó una copia en borrador. Cambiá su nombre y slug antes de publicarla.");
}

function deleteProject(deckId, projectId) {
  const { deck, project } = getProject(deckId, projectId);
  if (!deck || !project) return;
  if (!window.confirm(`¿Eliminar "${project.title}"? Esta acción se guardará en el borrador local.`)) return;
  deck.cards.splice(deck.cards.indexOf(project), 1);
  if (selectedDeckId === deckId && selectedProjectId === projectId) {
    const remainingDeck = deck.cards.length
      ? deck
      : data.find((item) => item.cards.length);
    selectedDeckId = remainingDeck?.id || "";
    selectedProjectId = remainingDeck?.cards[0]?.id || "";
    view = "dashboard";
  }
  persistAndPreview();
  renderWorkspace();
  requestPreview();
}

function moveInList(list, fromIndex, toIndex) {
  if (
    !Array.isArray(list) ||
    toIndex < 0 ||
    fromIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length
  ) {
    return false;
  }
  const [item] = list.splice(fromIndex, 1);
  list.splice(toIndex, 0, item);
  return true;
}

function togglePublish(targetStatus) {
  const project = selectedProject();
  if (!project) return;
  project.publicationStatus = targetStatus;
  persistAndPreview();
  renderWorkspace();
  noticeUser(targetStatus === "published" ? "Proyecto marcado como Published. Exportá el JSON para actualizar el portfolio público." : "Proyecto marcado como Draft y oculto del portfolio público.");
}

function downloadJson(filename, value) {
  const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  setTimeout(() => link.remove(), 1000);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return url;
}

async function exportJson() {
  if (window.showSaveFilePicker) {
    try {
      const fileHandle = await window.showSaveFilePicker({
        suggestedName: "projects.json",
        types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
      });
      const writable = await fileHandle.createWritable();
      await writable.write(`${JSON.stringify(data, null, 2)}\n`);
      await writable.close();
      setSaveState("Export completed.");
      noticeUser("projects.json se guardó en la ubicación elegida. Reemplazá el archivo del portfolio y desplegá los cambios si el sitio está online. El contenido en inglés se mantiene aparte en projects.en.json.");
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      console.error("No se pudo exportar el JSON:", error);
      noticeUser("No se pudo guardar projects.json. Revisá los permisos del navegador e intentá nuevamente.", true);
      return;
    }
  }

  try {
    downloadJson("projects.json", structuredClone(data));
    setSaveState("Export requested.");
    noticeUser("Se inició la descarga de projects.json. Si no aparece, revisá las descargas y los permisos del navegador. Reemplazá el archivo del portfolio y desplegá los cambios si el sitio está online. El contenido en inglés se mantiene aparte en projects.en.json.");
  } catch (error) {
    console.error("No se pudo exportar el JSON:", error);
    noticeUser("No se pudo descargar projects.json. Revisá los permisos del navegador e intentá nuevamente.", true);
  }
}

async function importJson(file) {
  try {
    const imported = JSON.parse(await file.text());
    if (!isValidData(imported)) {
      throw new Error("El archivo no coincide con la estructura de mazos y proyectos requerida.");
    }
    if (!window.confirm("Importar reemplazará los datos abiertos en el editor. ¿Continuar?")) return;
    data = imported;
    selectedDeckId = data[0].id;
    selectedProjectId = data[0].cards[0]?.id || "";
    view = "dashboard";
    persistAndPreview();
    renderWorkspace();
    noticeUser("JSON importado y guardado como borrador local.");
  } catch (error) {
    console.error("No se pudo importar el JSON:", error);
    noticeUser(`No se pudo importar el archivo: ${error.message}`, true);
  }
}

function updateFromPath(target, value) {
  const path = target.dataset.path;
  if (!path) return;
  if (path === "id" && target.dataset.projectSlug === "true") return;
  updateProjectPath(path, value);
}

function addBlock(sectionIndex) {
  const section = selectedProject()?.caseStudy.sections[sectionIndex];
  if (!section) return;
  const select = workspace.querySelector(`[data-action="add-block"][data-section-index="${sectionIndex}"]`)?.previousElementSibling;
  const type = select?.value || "text";
  section.blocks ||= [];
  section.blocks.push(blockTemplate(type));
  persistAndPreview();
  renderWorkspace();
}

function addItem(sectionIndex, blockIndex, itemType) {
  const block = selectedProject()?.caseStudy.sections[sectionIndex]?.blocks[blockIndex];
  if (!block) return;
  if (itemType === "gallery") {
    block.images ||= [];
    block.images.push({ src: "", alt: "", caption: "" });
  } else if (itemType === "compare") {
    block.items ||= [];
    block.items.push({ label: `Imagen ${block.items.length + 1}`, image: "", alt: "", caption: "" });
  } else if (itemType === "metrics") {
    block.items ||= [];
    block.items.push({ value: "", label: "", description: "" });
  } else if (itemType === "process") {
    block.steps ||= [];
    block.steps.push({ title: "", text: "", image: "", alt: "", caption: "" });
  }
  persistAndPreview();
  renderWorkspace();
}

function imageArrayFor(block, type) {
  if (type === "gallery") return (block.images ||= []);
  if (type === "compare" || type === "metrics") return (block.items ||= []);
  if (type === "process") return (block.steps ||= []);
  return null;
}

function toggleTextareaBold(textarea) {
  if (!textarea) return;
  const storedStart = Number(textarea.dataset.selectionStart ?? textarea.selectionStart);
  const storedEnd = Number(textarea.dataset.selectionEnd ?? textarea.selectionEnd);
  const start = Number.isFinite(storedStart) ? storedStart : textarea.selectionStart;
  const end = Number.isFinite(storedEnd) ? storedEnd : textarea.selectionEnd;

  if (start === end) {
    const label = "texto en negrita";
    textarea.setRangeText(`**${label}**`, start, end, "select");
    textarea.setSelectionRange(start + 2, start + 2 + label.length);
  } else {
    const selected = textarea.value.slice(start, end);
    const alreadyBold = textarea.value.slice(Math.max(0, start - 2), start) === "**" && textarea.value.slice(end, end + 2) === "**";

    if (alreadyBold) {
      textarea.setRangeText(selected, start - 2, end + 2, "select");
      textarea.setSelectionRange(start - 2, start - 2 + selected.length);
    } else {
      textarea.setRangeText(`**${selected}**`, start, end, "select");
      textarea.setSelectionRange(start + 2, start + 2 + selected.length);
    }
  }

  textarea.dataset.selectionStart = String(textarea.selectionStart);
  textarea.dataset.selectionEnd = String(textarea.selectionEnd);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.focus();
}

function toggleTextareaBullets(textarea) {
  if (!textarea) return;
  const value = textarea.value;
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const lastBreak = value.indexOf("\n", end);
  const lineEnd = lastBreak === -1 ? value.length : lastBreak;
  const selected = value.slice(lineStart, lineEnd);
  const lines = selected.split("\n");
  const remove = lines.length > 0 && lines.every((line) => /^[-•]\s/.test(line));
  const changed = lines.map((line) => remove
    ? line.replace(/^[-•]\s+/, "")
    : /^[-•]\s/.test(line) ? line : `- ${line}`
  ).join("\n");
  textarea.setRangeText(changed, lineStart, lineEnd, "end");
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.focus();
}

function handleAction(button) {
  const action = button.dataset.action;
  const sectionIndex = Number(button.dataset.sectionIndex);
  const blockIndex = Number(button.dataset.blockIndex);
  const project = selectedProject();
  if (action === "toggle-bold") {
    toggleTextareaBold(button.closest(".cms-textarea-wrap")?.querySelector("textarea"));
  } else if (action === "toggle-bullets") {
    toggleTextareaBullets(button.closest(".cms-textarea-wrap")?.querySelector("textarea"));
  } else if (action === "dashboard") {
    view = "dashboard";
    renderWorkspace();
  } else if (action === "edit-project") {
    selectedDeckId = button.dataset.deckId;
    selectedProjectId = button.dataset.projectId;
    view = "editor";
    renderWorkspace();
    requestPreview();
  } else if (action === "duplicate-project") {
    duplicateProject(button.dataset.deckId, button.dataset.projectId);
  } else if (action === "delete-project") {
    deleteProject(button.dataset.deckId, button.dataset.projectId);
  } else if (action === "move-project") {
    const deck = data.find((item) => item.id === button.dataset.deckId);
    if (!deck) return;
    const index = deck.cards.findIndex((item) => item.id === button.dataset.projectId);
    if (moveInList(deck.cards, index, index + Number(button.dataset.direction))) {
      persistAndPreview();
      renderWorkspace();
    }
  } else if (action === "toggle-publish") {
    togglePublish(button.dataset.publish);
  } else if (action === "add-section") {
    project.caseStudy.sections.push(defaultSection());
    persistAndPreview();
    renderWorkspace();
  } else if (action === "remove-section") {
    if (window.confirm("¿Eliminar esta sección y todos sus bloques?")) {
      project.caseStudy.sections.splice(sectionIndex, 1);
      persistAndPreview();
      renderWorkspace();
    }
  } else if (action === "move-section") {
    if (moveInList(project.caseStudy.sections, sectionIndex, sectionIndex + Number(button.dataset.direction))) {
      persistAndPreview();
      renderWorkspace();
    }
  } else if (action === "add-block") {
    addBlock(sectionIndex);
  } else if (action === "remove-block") {
    project.caseStudy.sections[sectionIndex].blocks.splice(blockIndex, 1);
    persistAndPreview();
    renderWorkspace();
  } else if (action === "duplicate-block") {
    const blocks = project.caseStudy.sections[sectionIndex].blocks;
    blocks.splice(blockIndex + 1, 0, structuredClone(blocks[blockIndex]));
    persistAndPreview();
    renderWorkspace();
  } else if (action === "move-block") {
    const blocks = project.caseStudy.sections[sectionIndex].blocks;
    if (moveInList(blocks, blockIndex, blockIndex + Number(button.dataset.direction))) {
      persistAndPreview();
      renderWorkspace();
    }
  } else if (action === "add-item") {
    addItem(sectionIndex, blockIndex, button.dataset.itemType);
  } else if (action === "remove-item") {
    const block = project.caseStudy.sections[sectionIndex].blocks[blockIndex];
    imageArrayFor(block, button.dataset.itemType).splice(Number(button.dataset.itemIndex), 1);
    persistAndPreview();
    renderWorkspace();
  } else if (action === "move-item") {
    const block = project.caseStudy.sections[sectionIndex].blocks[blockIndex];
    const items = imageArrayFor(block, button.dataset.itemType);
    if (moveInList(items, Number(button.dataset.itemIndex), Number(button.dataset.itemIndex) + Number(button.dataset.direction))) {
      persistAndPreview();
      renderWorkspace();
    }
  } else if (action === "clear-image") {
    setPath(project, button.dataset.path, "");
    persistAndPreview();
    renderWorkspace();
  }
}

workspace.addEventListener("input", (event) => {
  const target = event.target.closest("[data-path]");
  if (!target) {
    if (event.target.id === "project-search") filterDashboard();
    return;
  }
  updateFromPath(target, target.value);
});

workspace.addEventListener("select", (event) => {
  if (!event.target.matches("textarea.cms-textarea")) return;
  event.target.dataset.selectionStart = String(event.target.selectionStart);
  event.target.dataset.selectionEnd = String(event.target.selectionEnd);
});

workspace.addEventListener("keyup", (event) => {
  if (!event.target.matches("textarea.cms-textarea")) return;
  event.target.dataset.selectionStart = String(event.target.selectionStart);
  event.target.dataset.selectionEnd = String(event.target.selectionEnd);
});

workspace.addEventListener("mousedown", (event) => {
  if (event.target.closest(".cms-textarea-toolbar")) event.preventDefault();
});

workspace.addEventListener("keydown", (event) => {
  if (event.target.matches("textarea.cms-textarea") && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
    event.preventDefault();
    toggleTextareaBold(event.target);
    return;
  }
  if (event.key !== "Enter" || !event.target.matches("textarea.cms-textarea")) return;
  const textarea = event.target;
  const start = textarea.selectionStart;
  const lineStart = textarea.value.lastIndexOf("\n", start - 1) + 1;
  const currentLine = textarea.value.slice(lineStart, start);
  const match = currentLine.match(/^[-•]\s?(.*)$/);
  if (!match) return;
  event.preventDefault();
  if (match[1].trim()) {
    textarea.setRangeText("\n- ", start, textarea.selectionEnd, "end");
  } else {
    textarea.setRangeText("", lineStart, start, "end");
    textarea.setRangeText("\n", textarea.selectionStart, textarea.selectionEnd, "end");
  }
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
});

workspace.addEventListener("change", (event) => {
  const target = event.target;
  if (target.matches('[data-project-slug="true"]')) {
    const project = selectedProject();
    const deck = data.find((item) => item.id === selectedDeckId);
    const nextId = uniqueSlug(target.value, deck, project.id);
    project.id = nextId;
    selectedProjectId = nextId;
    target.value = nextId;
    persistAndPreview();
    renderWorkspace();
    return;
  }
  if (target.dataset.path) {
    updateFromPath(target, target.value);
    return;
  }
  if (target.dataset.imagePath && target.files?.[0]) {
    const file = target.files[0];
    const imagePath = target.dataset.imagePath;
    const projectAtSelection = selectedProject();
    if (!file.type.startsWith("image/")) {
      noticeUser("Elegí un archivo de imagen compatible.", true);
      target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (!projectAtSelection) return;
      setPath(projectAtSelection, imagePath, String(reader.result));
      persistAndPreview();
      renderWorkspace();
      noticeUser(`${file.name} agregado al borrador. La imagen se incluirá en el JSON exportado.`);
    };
    reader.onerror = () => {
      console.error("No se pudo leer la imagen seleccionada:", reader.error);
      noticeUser("No se pudo leer la imagen seleccionada.", true);
    };
    reader.readAsDataURL(file);
    return;
  }
  if (target.id === "deck-filter" || target.id === "project-search") {
    filterDashboard();
  }
});

function filterDashboard() {
  const search = (document.querySelector("#project-search")?.value || "").trim().toLowerCase();
  const deckId = document.querySelector("#deck-filter")?.value || "";
  document.querySelectorAll(".cms-project-group").forEach((group) => {
    const matchesDeck = !deckId || group.dataset.deckGroup === deckId;
    const cards = [...group.querySelectorAll(".cms-project-card")];
    let hasMatch = false;
    cards.forEach((card) => {
      const matchesSearch = card.textContent.toLowerCase().includes(search);
      card.hidden = !matchesSearch;
      if (matchesSearch) hasMatch = true;
    });
    group.hidden = !matchesDeck || !hasMatch;
  });
}

workspace.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (button?.closest("summary.cms-section-heading")) event.preventDefault();
  if (button) handleAction(button);
  const card = event.target.closest("[data-project-card]");
  if (card && !event.target.closest("[data-action]")) {
    selectedDeckId = card.dataset.deckId;
    selectedProjectId = card.dataset.projectId;
    view = "editor";
    renderWorkspace();
    requestPreview();
  }
});

workspace.addEventListener("toggle", (event) => {
  const details = event.target.closest("details[data-section-key]");
  if (!details) return;
  const key = details.dataset.sectionKey;
  if (details.open) collapsedSectionIds.delete(key);
  else collapsedSectionIds.add(key);
  saveCollapsedSections();
}, true);

document.querySelector("#new-project").addEventListener("click", addProject);
document.querySelector("#export-json").addEventListener("click", exportJson);
document.querySelector("#import-file").addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  if (file) importJson(file);
  event.target.value = "";
});

document.querySelectorAll("[data-preview-size]").forEach((button) => {
  button.addEventListener("click", () => {
    const mobile = button.dataset.previewSize === "mobile";
    previewFrameWrap.classList.toggle("is-mobile", mobile);
    document.querySelectorAll("[data-preview-size]").forEach((option) => {
      const active = option === button;
      option.classList.toggle("is-active", active);
      option.setAttribute("aria-pressed", String(active));
    });
  });
});

window.addEventListener("message", (event) => {
  if (
    event.source !== previewFrame.contentWindow ||
    event.origin !== window.location.origin ||
    event.data?.type !== "portfolio-cms-preview-ready"
  ) {
    return;
  }
  previewReady = true;
  sendPreview();
});

let dragSource = null;
workspace.addEventListener("dragstart", (event) => {
  const handle = event.target.closest("[data-drag-kind]");
  const projectCard = event.target.closest("[data-project-card]");
  if (!handle && !projectCard) {
    event.preventDefault();
    return;
  }
  dragSource = handle
    ? {
        kind: handle.dataset.dragKind,
        sectionIndex: Number(handle.dataset.sectionIndex),
        blockIndex: Number(handle.dataset.blockIndex),
        deckId: handle.dataset.deckId,
        projectId: handle.dataset.projectId,
      }
    : {
        kind: "project",
        deckId: projectCard.dataset.deckId,
        projectId: projectCard.dataset.projectId,
      };
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", JSON.stringify(dragSource));
  (handle || projectCard)
    .closest(".cms-section-card, .cms-block-card, .cms-project-card")
    ?.classList.add("is-dragging");
});

workspace.addEventListener("dragover", (event) => {
  const destination = event.target.closest("[data-drop-kind], [data-project-card]");
  if (!destination || !dragSource) return;
  const kind = destination.dataset.dropKind || "project";
  if (kind !== dragSource.kind) return;
  event.preventDefault();
  destination.classList.add("is-drop-target");
});

workspace.addEventListener("dragleave", (event) => {
  event.target.closest("[data-drop-kind], [data-project-card]")?.classList.remove("is-drop-target");
});

workspace.addEventListener("drop", (event) => {
  const destination = event.target.closest("[data-drop-kind], [data-project-card]");
  if (!destination || !dragSource) return;
  const kind = destination.dataset.dropKind || "project";
  if (kind !== dragSource.kind) return;
  event.preventDefault();
  if (kind === "section") {
    const sections = selectedProject()?.caseStudy.sections;
    if (moveInList(sections, dragSource.sectionIndex, Number(destination.dataset.sectionIndex))) {
      persistAndPreview();
      renderWorkspace();
    }
  } else if (kind === "block") {
    if (dragSource.sectionIndex !== Number(destination.dataset.sectionIndex)) return;
    const blocks = selectedProject()?.caseStudy.sections[dragSource.sectionIndex]?.blocks;
    if (moveInList(blocks, dragSource.blockIndex, Number(destination.dataset.blockIndex))) {
      persistAndPreview();
      renderWorkspace();
    }
  } else if (kind === "project" && dragSource.deckId === destination.dataset.deckId) {
    const deck = data.find((item) => item.id === dragSource.deckId);
    const from = deck.cards.findIndex((item) => item.id === dragSource.projectId);
    const to = deck.cards.findIndex((item) => item.id === destination.dataset.projectId);
    if (moveInList(deck.cards, from, to)) {
      persistAndPreview();
      renderWorkspace();
    }
  }
  dragSource = null;
});

workspace.addEventListener("dragend", () => {
  dragSource = null;
  workspace.querySelectorAll(".is-dragging, .is-drop-target").forEach((element) => {
    element.classList.remove("is-dragging", "is-drop-target");
  });
});

window.addEventListener("pagehide", () => {
  clearTimeout(saveTimer);
  persistDraft({ savedAt: new Date().toISOString(), data }).catch((error) => {
    console.error("No se pudo persistir el borrador al cerrar la página:", error);
  });
});

async function initialize() {
  try {
    const response = await fetch(PROJECTS_URL);
    if (!response.ok) throw new Error(`No se pudo cargar projects.json (${response.status}).`);
    const sourceData = await response.json();
    if (!isValidData(sourceData)) {
      throw new Error("projects.json no tiene la estructura de mazos y proyectos esperada.");
    }
    data = sourceData;
    try {
      let draft = await readDraft();
      if (!draft) {
        const legacyDraft = localStorage.getItem(STORAGE_KEY);
        if (legacyDraft) {
          draft = JSON.parse(legacyDraft);
          if (isValidData(draft.data)) {
            await persistDraft(draft);
            localStorage.removeItem(STORAGE_KEY);
          }
        }
      }
      if (draft && isValidData(draft.data)) {
        data = draft.data;
        noticeUser(`Se recuperó el último borrador local${draft.savedAt ? ` (${new Date(draft.savedAt).toLocaleString()})` : ""}.`);
        setSaveState("Borrador local recuperado");
      } else if (draft) {
        noticeUser("Se encontró un borrador local con estructura inválida; se abrió projects.json sin reemplazar ese borrador.", true);
      }
    } catch (error) {
      console.error("No se pudo recuperar el borrador local:", error);
      noticeUser("No se pudo recuperar el borrador local. Se cargó projects.json; exportá los cambios importantes para conservarlos.", true);
    }
    const firstProjectDeck = data.find((deck) => deck.cards.length);
    selectedDeckId = firstProjectDeck?.id || data[0].id;
    selectedProjectId = firstProjectDeck?.cards[0]?.id || "";
    renderWorkspace();
    if (selectedProjectId) requestPreview();
    if (saveState.textContent === "Cargando proyectos…") setSaveState("Sin cambios locales");
  } catch (error) {
    console.error("No se pudo iniciar el CMS:", error);
    workspace.innerHTML = `<div class="cms-empty"><strong>No se pudieron cargar los proyectos.</strong><br>${escapeHtml(error.message)}<br><br>Abrí admin.html desde un servidor local como Live Server; fetch no funciona desde file://.</div>`;
    setSaveState("Error de carga", true);
  }
}

initialize();
