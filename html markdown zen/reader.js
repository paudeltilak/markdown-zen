(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const article = byId("document-content");
  const reader = byId("reader");
  const picker = byId("file-picker");
  const settings = byId("reading-settings");
  const overlay = byId("drop-overlay");
  const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
  const markdownName = /\.(?:md|markdown|mdown|mkd|mkdn|mdwn|mdtxt|mdtext|txt)$/i;
  const imageName = /\.(?:apng|avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i;
  let currentDocument;
  let openSequence = 0;
  let noticeTimer;

  function isMarkdown(file) {
    return markdownName.test(file.name) || ["text/markdown", "text/x-markdown", "text/plain"].includes(file.type);
  }

  function isImage(file) {
    return file && (file.type.startsWith("image/") || imageName.test(file.name));
  }

  // Files and object URLs belong to the current selection and its linked documents.
  class LocalFiles {
    constructor(files = []) {
      this.byPath = new Map();
      this.urls = new Map();
      for (const file of files) this.add(file);
    }

    add(file, path = file.webkitRelativePath || file.name) {
      this.byPath.set(path, file);
    }

    find(path) {
      if (this.byPath.has(path)) return this.byPath.get(path);
      // A multi-file drop supplies basenames even when the Markdown uses subdirectories.
      const basename = path.split("/").pop();
      let match;
      for (const file of this.byPath.values()) {
        if (file.name !== basename) continue;
        if (match && match !== file) return undefined;
        match = file;
      }
      return match;
    }

    url(file) {
      if (!this.urls.has(file)) this.urls.set(file, URL.createObjectURL(file));
      return this.urls.get(file);
    }

    imageUrl(path) {
      const file = this.find(path);
      return isImage(file) ? this.url(file) : null;
    }

    release() {
      for (const url of this.urls.values()) URL.revokeObjectURL(url);
      this.urls.clear();
    }
  }

  function notify(message) {
    clearTimeout(noticeTimer);
    byId("notice").textContent = message;
    noticeTimer = setTimeout(() => { byId("notice").textContent = ""; }, 6500);
  }

  function showDocument(source, info, anchor = "") {
    const fragment = MarkdownDocument.render(source, {
      path: info.path,
      example: info.example,
      imageUrl(path) {
        if (info.example && path === "assets/north-shore.webp") return path;
        return info.files.imageUrl(path);
      }
    });
    if (article.classList.contains("markdown-body")) MarkdownDocument.formatForGitHub(fragment, true);

    let words = 0;
    for (const word of wordSegmenter.segment(fragment.textContent)) {
      if (word.isWordLike) words++;
    }
    const title = fragment.querySelector("h1")?.textContent.trim() || info.name;
    if (!fragment.textContent.trim() && !fragment.querySelector("img, hr, input, table")) {
      const empty = document.createElement("p");
      empty.className = "empty-document";
      empty.textContent = "This document is empty.";
      fragment.replaceChildren(empty);
    }

    const previous = currentDocument;
    article.replaceChildren(fragment);
    currentDocument = info;
    if (previous && previous.files !== info.files) previous.files.release();
    byId("file-name").textContent = info.name;
    byId("file-name").title = info.name;
    byId("read-time").textContent = words ? Math.ceil(words / 225) + " min read" : "";
    document.title = title + " · Folio";
    byId("notice").textContent = "";
    if (info.example) return;

    settings.hidePopover();
    byId("announcement").textContent = "Opened " + info.name;
    reader.focus({ preventScroll: true });
    const target = anchor && document.getElementById("md-" + anchor);
    if (target) target.scrollIntoView({ block: "start" });
    else window.scrollTo(0, 0);
    if (location.hash) history.replaceState(null, "", location.href.split("#")[0]);
  }

  async function readFile(file, files, path = file.name, anchor = "") {
    const sequence = ++openSequence;
    if (!isMarkdown(file)) {
      notify("Choose a Markdown or plain text file.");
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (sequence !== openSequence) return;
      let encoding = "utf-8";
      if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
      if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
      showDocument(new TextDecoder(encoding).decode(bytes), { name: file.name, path, files }, anchor);
    } catch {
      if (sequence === openSequence) notify("This file couldn’t be opened. Try selecting it again.");
    } finally {
      if (currentDocument?.files !== files) files.release();
    }
  }

  function chooseDocument() {
    settings.hidePopover();
    picker.value = "";
    picker.click();
  }

  byId("open-file").addEventListener("click", chooseDocument);
  picker.addEventListener("change", () => {
    const file = picker.files[0];
    if (file) readFile(file, new LocalFiles([file]));
  });
  const platform = navigator.userAgentData?.platform || navigator.platform;
  byId("open-shortcut").textContent = /Mac|iPad|iPhone/i.test(platform) ? "⌘ O" : "Ctrl O";
  document.addEventListener("keydown", event => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "o") {
      event.preventDefault();
      if (!event.repeat) chooseDocument();
    }
  });

  function chooseAttachment(accept, onSelect) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => {
      if (input.files[0]) onSelect(input.files[0]);
    }, { once: true });
    input.click();
  }

  function fillImagePlaceholders() {
    let count = 0;
    for (const placeholder of article.querySelectorAll(".image-fallback")) {
      const url = currentDocument.files.imageUrl(placeholder.dataset.imagePath);
      if (!url) continue;
      const image = document.createElement("img");
      image.alt = placeholder.dataset.alt;
      if (placeholder.title) image.title = placeholder.title;
      image.src = url;
      placeholder.replaceWith(image);
      count++;
    }
    return count;
  }

  function openAttachment(file, files) {
    const link = document.createElement("a");
    link.href = files.url(file);
    if (/^(?:application\/pdf|image\/(?:png|jpeg|gif|webp|avif|bmp))$/.test(file.type)) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    } else {
      link.download = file.name;
    }
    link.click();
  }

  article.addEventListener("click", event => {
    const info = currentDocument;
    const placeholder = event.target.closest(".image-fallback button")?.parentElement;
    if (placeholder) {
      chooseAttachment("image/*", file => {
        if (currentDocument !== info) return;
        if (!isImage(file)) return notify("Choose an image file.");
        info.files.add(file, placeholder.dataset.imagePath);
        fillImagePlaceholders();
      });
      return;
    }
    const link = event.target.closest("a[data-file-path]");
    if (!link) return;
    event.preventDefault();
    const path = link.dataset.filePath;
    const open = file => {
      if (currentDocument !== info) return;
      info.files.add(file, path);
      if (isMarkdown(file)) readFile(file, info.files, path, link.dataset.fragment);
      else openAttachment(file, info.files);
    };
    const attached = info.files.find(path);
    if (attached) open(attached);
    else {
      const name = path.split("/").pop();
      notify("Choose " + (name || "the linked file") + " to follow this local link.");
      chooseAttachment(name.match(/\.[a-z0-9]+$/i)?.[0] || "", open);
    }
  });

  let dragDepth = 0;
  const draggingFiles = event => event.dataTransfer?.types.includes("Files");
  function hideDropTarget() {
    dragDepth = 0;
    overlay.hidden = true;
  }

  document.addEventListener("dragenter", event => {
    if (!draggingFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    overlay.hidden = false;
  });
  document.addEventListener("dragover", event => {
    if (!draggingFiles(event)) return;
    event.preventDefault();
    overlay.hidden = false;
    event.dataTransfer.dropEffect = "copy";
  });
  document.addEventListener("dragleave", event => {
    if (!draggingFiles(event)) return;
    if (--dragDepth <= 0) hideDropTarget();
  });
  document.addEventListener("drop", event => {
    if (!draggingFiles(event)) return;
    event.preventDefault();
    hideDropTarget();
    const dropped = Array.from(event.dataTransfer.files);
    const documentFile = dropped.find(isMarkdown);
    if (documentFile) {
      readFile(documentFile, new LocalFiles(dropped));
      return;
    }
    const images = dropped.filter(isImage);
    if (images.length && currentDocument) {
      for (const image of images) currentDocument.files.add(image);
      if (fillImagePlaceholders()) return;
    }
    notify("Drop a Markdown or plain text file to read it.");
  });
  window.addEventListener("dragend", hideDropTarget);
  window.addEventListener("blur", hideDropTarget);

  const scales = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5];
  const choices = { theme: ["paper", "night", "auto"], documentTheme: ["folio", "github"] };
  const storageKey = "folio.reading.v1";
  const appearance = { size: 2, theme: "paper", documentTheme: "folio" };
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Number.isInteger(saved?.size) && saved.size >= 0 && saved.size < scales.length) appearance.size = saved.size;
    for (const [name, values] of Object.entries(choices)) {
      if (values.includes(saved?.[name])) appearance[name] = saved[name];
    }
  } catch { /* The reader also works when browser storage is unavailable. */ }

  function applyAppearance() {
    const scale = scales[appearance.size];
    const systemTheme = systemDark.matches ? "night" : "paper";
    const root = document.documentElement;
    root.dataset.theme = appearance.theme === "auto" ? systemTheme : appearance.theme;
    const github = appearance.documentTheme === "github";
    if (root.dataset.documentTheme !== appearance.documentTheme) {
      root.dataset.documentTheme = appearance.documentTheme;
      article.classList.toggle("markdown-body", github);
      article.classList.toggle("prose", !github);
      MarkdownDocument.formatForGitHub(article, github);
    }
    root.style.setProperty("--reading-size", ((github ? 1 : 1.3125) * scale) + "rem");
    byId("size-value").textContent = Math.round(scale * 100) + "%";
    byId("smaller").disabled = appearance.size === 0;
    byId("larger").disabled = appearance.size === scales.length - 1;
    for (const radio of settings.querySelectorAll('input[type="radio"]')) radio.checked = radio.value === appearance[radio.name];
  }

  function saveAppearance() {
    applyAppearance();
    try { localStorage.setItem(storageKey, JSON.stringify(appearance)); }
    catch { /* Keep the selected appearance for this session. */ }
  }

  byId("smaller").addEventListener("click", () => { appearance.size--; saveAppearance(); });
  byId("larger").addEventListener("click", () => { appearance.size++; saveAppearance(); });
  settings.addEventListener("change", event => {
    const { name, value } = event.target;
    if (choices[name]?.includes(value)) {
      appearance[name] = value;
      saveAppearance();
    }
  });
  systemDark.addEventListener("change", applyAppearance);
  applyAppearance();
  showDocument(byId("starting-document").textContent.trim(), {
    name: "field-notes.md",
    path: "field-notes.md",
    example: true,
    files: new LocalFiles()
  });
})();
