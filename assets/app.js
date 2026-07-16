import * as pdfjsLib from "../vendor/pdf.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "../pdf.worker.min.mjs",
  import.meta.url,
).href;

const STORAGE_PREFIX = "kewpa-online-filler:";
const { PDFDocument, StandardFonts, rgb } = window.PDFLib;

const state = {
  forms: [],
  selectedForm: null,
  pdfDoc: null,
  pageNumber: 1,
  annotations: [],
  selectedAnnotationId: "",
  tool: "text",
  fontSize: 10,
  query: "",
  renderToken: 0,
  drag: null,
};

const els = {
  formList: document.querySelector("#formList"),
  searchInput: document.querySelector("#searchInput"),
  currentCode: document.querySelector("#currentCode"),
  currentTitle: document.querySelector("#currentTitle"),
  selectTool: document.querySelector("#selectTool"),
  textTool: document.querySelector("#textTool"),
  checkTool: document.querySelector("#checkTool"),
  smallerText: document.querySelector("#smallerText"),
  biggerText: document.querySelector("#biggerText"),
  fontSizeLabel: document.querySelector("#fontSizeLabel"),
  deleteItem: document.querySelector("#deleteItem"),
  clearForm: document.querySelector("#clearForm"),
  blankPdf: document.querySelector("#blankPdf"),
  downloadPdf: document.querySelector("#downloadPdf"),
  prevPage: document.querySelector("#prevPage"),
  nextPage: document.querySelector("#nextPage"),
  pageLabel: document.querySelector("#pageLabel"),
  pageStage: document.querySelector("#pageStage"),
  pdfCanvas: document.querySelector("#pdfCanvas"),
  pdfStatus: document.querySelector("#pdfStatus"),
  annotationLayer: document.querySelector("#annotationLayer"),
};

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function makeId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `ann-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formPath(form) {
  if (!form) return "#";
  const path = form.path || `forms/${form.filename}`;
  return path.startsWith("/") ? `.${path}` : path;
}

function saveDraft() {
  if (!state.selectedForm) return;
  localStorage.setItem(
    `${STORAGE_PREFIX}${state.selectedForm.id}`,
    JSON.stringify(state.annotations),
  );
}

function loadDraft(form) {
  try {
    return JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}${form.id}`)) || [];
  } catch {
    return [];
  }
}

function safePdfText(value) {
  return String(value).replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/g, "?");
}

function setStatus(message) {
  els.pdfStatus.textContent = message;
  els.pdfStatus.hidden = !message;
}

function updateToolButtons() {
  for (const [tool, button] of [
    ["select", els.selectTool],
    ["text", els.textTool],
    ["check", els.checkTool],
  ]) {
    button.classList.toggle("active", state.tool === tool);
  }
}

function updateFormList() {
  const query = state.query.trim().toLowerCase();
  const forms = query
    ? state.forms.filter((form) =>
        `${form.code} ${form.title}`.toLowerCase().includes(query),
      )
    : state.forms;

  els.formList.innerHTML = "";
  for (const form of forms) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "form-item";
    if (form.id === state.selectedForm?.id) button.classList.add("active");
    if (form.extra) button.classList.add("extra");
    button.innerHTML = `
      <span>${form.code}</span>
      <strong>${form.title}</strong>
      <small>${form.pageCount} halaman${form.extra ? " tambahan" : ""}</small>
    `;
    button.addEventListener("click", () => selectForm(form.id));
    els.formList.appendChild(button);
  }
}

function updateHeader() {
  const form = state.selectedForm;
  if (!form) return;

  els.currentCode.textContent = form.code;
  els.currentTitle.textContent = form.title;
  els.blankPdf.href = formPath(form);
  els.blankPdf.download = form.filename;
  els.pageLabel.textContent = `Halaman ${state.pageNumber} / ${form.pageCount}`;
  els.prevPage.disabled = state.pageNumber <= 1;
  els.nextPage.disabled = state.pageNumber >= form.pageCount;
  els.deleteItem.disabled = !state.selectedAnnotationId;
  els.fontSizeLabel.textContent = `${state.fontSize} pt`;
  updateToolButtons();
  updateFormList();
}

async function selectForm(formId) {
  const form = state.forms.find((item) => item.id === formId);
  if (!form) return;

  state.selectedForm = form;
  state.pageNumber = 1;
  state.selectedAnnotationId = "";
  state.annotations = loadDraft(form);
  state.pdfDoc = null;

  updateHeader();
  renderAnnotations();
  setStatus("Memuat PDF...");

  const token = ++state.renderToken;
  try {
    const loadingTask = pdfjsLib.getDocument(formPath(form));
    const pdfDoc = await loadingTask.promise;
    if (token !== state.renderToken) return;
    state.pdfDoc = pdfDoc;
    setStatus("");
    await renderPage();
  } catch {
    setStatus("PDF borang gagal dimuat.");
  }
}

async function renderPage() {
  if (!state.pdfDoc) return;
  const token = state.renderToken;
  const page = await state.pdfDoc.getPage(state.pageNumber);
  if (token !== state.renderToken) return;

  const viewport = page.getViewport({ scale: 1.65 });
  const canvas = els.pdfCanvas;
  const context = canvas.getContext("2d");

  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  context.clearRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: context, viewport }).promise;
  renderAnnotations();
  updateHeader();
}

function pageAnnotations() {
  return state.annotations.filter(
    (annotation) =>
      annotation.formId === state.selectedForm?.id &&
      annotation.page === state.pageNumber,
  );
}

function applySelectionStyles() {
  for (const node of els.annotationLayer.querySelectorAll(".annotation")) {
    node.classList.toggle("selected", node.dataset.id === state.selectedAnnotationId);
  }
  updateHeader();
}

function renderAnnotations(focusNew = false) {
  els.annotationLayer.innerHTML = "";

  for (const annotation of pageAnnotations()) {
    const wrapper = document.createElement("div");
    wrapper.className = `annotation ${annotation.type}`;
    wrapper.dataset.id = annotation.id;
    if (annotation.id === state.selectedAnnotationId) {
      wrapper.classList.add("selected");
    }
    wrapper.style.left = `${annotation.x * 100}%`;
    wrapper.style.top = `${annotation.y * 100}%`;
    wrapper.style.fontSize = `${annotation.fontSize * 1.15}px`;

    wrapper.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      state.selectedAnnotationId = annotation.id;
      state.fontSize = annotation.fontSize;
      applySelectionStyles();
    });

    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "move-handle";
    handle.title = "Gerak item";
    handle.textContent = "gerak";
    handle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      state.selectedAnnotationId = annotation.id;
      state.fontSize = annotation.fontSize;
      applySelectionStyles();
      const rect = els.pageStage.getBoundingClientRect();
      state.drag = {
        id: annotation.id,
        offsetX: (event.clientX - rect.left) / rect.width - annotation.x,
        offsetY: (event.clientY - rect.top) / rect.height - annotation.y,
      };
    });
    wrapper.appendChild(handle);

    if (annotation.type === "check") {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "check-mark";
      button.title = "Tanda";
      button.textContent = "X";
      wrapper.appendChild(button);
    } else {
      const input = document.createElement("input");
      input.type = "text";
      input.placeholder = "Teks";
      input.value = annotation.text;
      input.style.fontSize = `${annotation.fontSize * 1.15}px`;
      input.addEventListener("focus", () => {
        state.selectedAnnotationId = annotation.id;
        state.fontSize = annotation.fontSize;
        applySelectionStyles();
      });
      input.addEventListener("input", () => {
        annotation.text = input.value;
        saveDraft();
      });
      wrapper.appendChild(input);

      if (focusNew && annotation.id === state.selectedAnnotationId) {
        requestAnimationFrame(() => input.focus());
      }
    }

    els.annotationLayer.appendChild(wrapper);
  }
}

function addAnnotation(event) {
  if (!state.selectedForm || state.tool === "select") return;
  if (event.target.closest(".annotation")) return;

  const rect = els.pageStage.getBoundingClientRect();
  const annotation = {
    id: makeId(),
    formId: state.selectedForm.id,
    page: state.pageNumber,
    type: state.tool === "check" ? "check" : "text",
    x: clamp((event.clientX - rect.left) / rect.width),
    y: clamp((event.clientY - rect.top) / rect.height),
    text: state.tool === "check" ? "X" : "",
    fontSize: state.fontSize,
  };

  state.annotations.push(annotation);
  state.selectedAnnotationId = annotation.id;
  saveDraft();
  renderAnnotations(true);
  updateHeader();
}

function changePage(nextPage) {
  if (!state.selectedForm) return;
  state.pageNumber = clamp(nextPage, 1, state.selectedForm.pageCount);
  state.selectedAnnotationId = "";
  renderPage();
}

function changeFontSize(nextSize) {
  state.fontSize = Math.max(7, Math.min(20, nextSize));
  const selected = state.annotations.find(
    (annotation) => annotation.id === state.selectedAnnotationId,
  );
  if (selected) {
    selected.fontSize = state.fontSize;
    saveDraft();
    renderAnnotations();
  }
  updateHeader();
}

function deleteSelected() {
  if (!state.selectedAnnotationId) return;
  state.annotations = state.annotations.filter(
    (annotation) => annotation.id !== state.selectedAnnotationId,
  );
  state.selectedAnnotationId = "";
  saveDraft();
  renderAnnotations();
  updateHeader();
}

function clearCurrentForm() {
  if (!state.selectedForm) return;
  state.annotations = [];
  state.selectedAnnotationId = "";
  localStorage.removeItem(`${STORAGE_PREFIX}${state.selectedForm.id}`);
  renderAnnotations();
  updateHeader();
}

async function exportPdf() {
  const form = state.selectedForm;
  if (!form) return;

  els.downloadPdf.disabled = true;
  els.downloadPdf.textContent = "Menjana...";

  try {
    const sourceBytes = await fetch(formPath(form)).then((response) =>
      response.arrayBuffer(),
    );
    const outputPdf = await PDFDocument.load(sourceBytes);
    const helvetica = await outputPdf.embedFont(StandardFonts.Helvetica);

    for (const annotation of state.annotations.filter(
      (item) => item.formId === form.id,
    )) {
      const page = outputPdf.getPage(annotation.page - 1);
      const { width, height } = page.getSize();
      const size = annotation.fontSize;
      const x = annotation.x * width;
      const y = height - annotation.y * height - size * 0.78;

      if (annotation.type === "check") {
        const markSize = size * 0.85;
        page.drawLine({
          start: { x, y: y + markSize * 0.15 },
          end: { x: x + markSize, y: y + markSize },
          thickness: 1.4,
          color: rgb(0, 0, 0),
        });
        page.drawLine({
          start: { x: x + markSize, y: y + markSize * 0.15 },
          end: { x, y: y + markSize },
          thickness: 1.4,
          color: rgb(0, 0, 0),
        });
        continue;
      }

      safePdfText(annotation.text)
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (!line) return;
          page.drawText(line, {
            x,
            y: y - index * size * 1.18,
            size,
            font: helvetica,
            color: rgb(0, 0, 0),
          });
        });
    }

    const bytes = await outputPdf.save();
    const blob = new Blob([bytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${form.id}-diisi.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } finally {
    els.downloadPdf.disabled = false;
    els.downloadPdf.textContent = "PDF diisi";
  }
}

function wireEvents() {
  els.searchInput.addEventListener("input", () => {
    state.query = els.searchInput.value;
    updateFormList();
  });
  els.selectTool.addEventListener("click", () => {
    state.tool = "select";
    updateHeader();
  });
  els.textTool.addEventListener("click", () => {
    state.tool = "text";
    updateHeader();
  });
  els.checkTool.addEventListener("click", () => {
    state.tool = "check";
    updateHeader();
  });
  els.smallerText.addEventListener("click", () =>
    changeFontSize(state.fontSize - 1),
  );
  els.biggerText.addEventListener("click", () =>
    changeFontSize(state.fontSize + 1),
  );
  els.deleteItem.addEventListener("click", deleteSelected);
  els.clearForm.addEventListener("click", clearCurrentForm);
  els.prevPage.addEventListener("click", () => changePage(state.pageNumber - 1));
  els.nextPage.addEventListener("click", () => changePage(state.pageNumber + 1));
  els.downloadPdf.addEventListener("click", exportPdf);
  els.pageStage.addEventListener("pointerdown", addAnnotation);

  window.addEventListener("pointermove", (event) => {
    if (!state.drag) return;
    const rect = els.pageStage.getBoundingClientRect();
    const annotation = state.annotations.find(
      (item) => item.id === state.drag.id,
    );
    if (!annotation) return;
    annotation.x = clamp(
      (event.clientX - rect.left) / rect.width - state.drag.offsetX,
    );
    annotation.y = clamp(
      (event.clientY - rect.top) / rect.height - state.drag.offsetY,
    );
    saveDraft();
    renderAnnotations();
  });

  window.addEventListener("pointerup", () => {
    state.drag = null;
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Delete" || event.key === "Backspace") {
      if (document.activeElement?.tagName !== "INPUT") deleteSelected();
    }
  });
}

async function init() {
  wireEvents();
  setStatus("Memuat senarai borang...");

  try {
    const response = await fetch("./forms/manifest.json");
    const data = await response.json();
    state.forms = data.forms || [];
    await selectForm(state.forms[0]?.id);
  } catch {
    setStatus("Senarai borang gagal dimuat.");
  }
}

init();
