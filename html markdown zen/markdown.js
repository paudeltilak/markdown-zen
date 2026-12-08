/* Render into fresh DOM nodes. File contents never enter the live page as HTML. */
const MarkdownDocument = (() => {
  const htmlNamespace = "http://www.w3.org/1999/xhtml";
  const localOrigin = "https://folio.invalid";
  const allowedTags = new Set((
    "a abbr b blockquote br caption cite code dd del details div dl dt em figcaption " +
    "figure h1 h2 h3 h4 h5 h6 hr i kbd li mark ol p pre q s samp small span strong " +
    "sub summary sup table tbody td tfoot th thead time tr u ul wbr"
  ).split(" "));
  const omittedTags = new Set((
    "audio base embed head iframe link meta noscript object script style template " +
    "textarea title video"
  ).split(" "));
  const headingSelector = "h1, h2, h3, h4, h5, h6";

  function decode(value) {
    try { return decodeURIComponent(value); }
    catch { return value; }
  }

  function reference(value, base) {
    if (!value) return null;
    try { return new URL(value, base); }
    catch { return null; }
  }

  function localPath(url) {
    if (url.origin !== localOrigin && url.protocol !== "file:") return null;
    return decode(url.pathname.slice(1));
  }

  function missingImage(path, alt) {
    const placeholder = document.createElement("span");
    placeholder.className = "image-fallback";
    placeholder.dataset.imagePath = path;
    placeholder.dataset.alt = alt;
    const label = document.createElement("span");
    label.textContent = alt || path.split("/").pop();
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Locate image";
    button.setAttribute("aria-label", "Locate " + (path.split("/").pop() || "image"));
    placeholder.append(label, button);
    return placeholder;
  }

  function makeImage(original, context) {
    const alt = original.getAttribute("alt") || "";
    const url = reference(original.getAttribute("src"), context.base);
    if (!url) return document.createTextNode(alt);
    const path = localPath(url);
    let src;
    if (path !== null) {
      src = context.imageUrl(path);
    } else if (["https:", "http:"].includes(url.protocol) ||
               /^data:image\/(?:png|jpeg|gif|webp|avif|bmp|svg\+xml|x-icon)[;,]/i.test(url.href)) {
      src = url.href;
    }
    if (!src && path === null) return document.createTextNode(alt);
    const image = src ? document.createElement("img") : missingImage(path, alt);
    if (original.title) image.title = original.title;
    if (src) {
      image.alt = alt;
      image.referrerPolicy = "no-referrer";
      image.decoding = "async";
      if (context.example && path === "assets/north-shore.webp") {
        image.className = "field-illustration";
        image.width = 1800;
        image.height = 600;
      } else {
        image.loading = "lazy";
        for (const dimension of ["width", "height"]) {
          const value = original.getAttribute(dimension);
          if (value && /^\d{1,4}$/.test(value)) image.setAttribute(dimension, value);
        }
      }
      image.src = src;
    }
    return image;
  }

  function setLink(link, original, context) {
    const url = reference(original.getAttribute("href"), context.base);
    if (!url) return;
    const path = localPath(url);
    if (path !== null) {
      const fragment = decode(url.hash.slice(1));
      link.href = fragment ? "#md-" + encodeURIComponent(fragment) : "#reader";
      if (path !== context.path) {
        link.dataset.filePath = path;
        link.dataset.fragment = fragment;
      }
    } else if (["https:", "http:", "mailto:", "tel:"].includes(url.protocol)) {
      link.href = url.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  }

  function copyAttributes(original, element, context) {
    const tag = element.localName;
    const anchor = original.id || (tag === "a" && original.getAttribute("name"));
    if (anchor) element.id = "md-" + anchor;
    if (original.title) element.title = original.title;
    if (["ltr", "rtl", "auto"].includes(original.dir)) element.dir = original.dir;
    if (tag === "a") setLink(element, original, context);
    if (tag === "details") element.open = original.hasAttribute("open");
    if (tag === "pre") element.tabIndex = 0;
    if (tag === "code" && original.parentElement?.localName === "pre") {
      const language = original.className.match(/(?:^|\s)language-([\w.+#-]+)(?=\s|$)/i)?.[1];
      if (language) element.dataset.language = language;
    }
    if (tag === "ol" && original.hasAttribute("start")) element.start = original.start;
    if (tag === "li" && original.hasAttribute("value")) element.value = original.value;
    if (tag === "th" || tag === "td") {
      const alignment = original.getAttribute("align") || original.style.textAlign;
      if (["left", "center", "right"].includes(alignment)) element.setAttribute("align", alignment);
      if (original.colSpan > 1) element.colSpan = original.colSpan;
      if (original.hasAttribute("rowspan")) element.rowSpan = original.rowSpan;
      if (tag === "th" && original.scope) element.scope = original.scope;
    }
  }

  function copyChildren(original, destination, context) {
    for (const node of original.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        destination.append(document.createTextNode(node.data));
        continue;
      }
      if (node.namespaceURI !== htmlNamespace || omittedTags.has(node.localName)) continue;
      if (node.localName === "img") {
        destination.append(makeImage(node, context));
      } else if (node.localName === "input") {
        if (node.type !== "checkbox") continue;
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = node.hasAttribute("checked");
        checkbox.disabled = true;
        checkbox.setAttribute("aria-label", checkbox.checked ? "Completed" : "Incomplete");
        destination.append(checkbox);
      } else if (allowedTags.has(node.localName)) {
        const element = document.createElement(node.localName);
        copyAttributes(node, element, context);
        copyChildren(node, element, context);
        destination.append(element);
      } else {
        copyChildren(node, destination, context);
      }
    }
  }

  function prepareHeadings(fragment) {
    const ids = new Set();
    for (const element of fragment.querySelectorAll("[id], " + headingSelector)) {
      const slug = element.textContent.trim().toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "").replace(/\s+/g, "-");
      const base = element.id || "md-" + (slug || "section");
      let id = base;
      let number = 0;
      while (ids.has(id)) id = base + "-" + (++number);
      element.id = id;
      ids.add(id);
    }
  }

  function prepareFigures(fragment) {
    for (const paragraph of fragment.querySelectorAll("p")) {
      const image = paragraph.firstElementChild;
      if (paragraph.childElementCount !== 1 || !image?.matches("img, .image-fallback")) continue;
      const hasOtherText = Array.from(paragraph.childNodes)
        .some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      if (hasOtherText) continue;
      const figure = document.createElement("figure");
      figure.className = "markdown-image";
      paragraph.replaceWith(figure);
      figure.append(image);
      if (image.title) {
        const caption = document.createElement("figcaption");
        caption.textContent = image.title;
        figure.append(caption);
        image.removeAttribute("title");
      }
    }
  }

  function formatForGitHub(container, enabled) {
    for (const caption of container.querySelectorAll(".markdown-image > figcaption")) {
      const image = caption.previousElementSibling;
      if (enabled) image.title = caption.textContent;
      else image.removeAttribute("title");
    }
    if (!enabled || !window.hljs) return;
    for (const code of container.querySelectorAll("pre > code[data-language]:not([data-highlighted])")) {
      const language = code.dataset.language;
      if (code.childElementCount || !hljs.getLanguage(language)) continue;
      const tokens = document.createElement("template");
      // The highlighter escapes the source text and emits its own token spans.
      tokens.innerHTML = hljs.highlight(code.textContent, { language, ignoreIllegals: true }).value;
      code.replaceChildren(tokens.content);
      code.dataset.highlighted = "true";
    }
  }

  function render(source, documentInfo) {
    const template = document.createElement("template");
    template.innerHTML = marked.parse(source.replace(/^\uFEFF/, ""), { gfm: true, async: false });
    const path = documentInfo.path.split("/").map(encodeURIComponent).join("/");
    const context = { ...documentInfo, base: new URL("/" + path, localOrigin) };
    const fragment = document.createDocumentFragment();
    copyChildren(template.content, fragment, context);
    prepareHeadings(fragment);
    prepareFigures(fragment);
    for (const table of fragment.querySelectorAll("table")) {
      const wrapper = document.createElement("div");
      wrapper.className = "table-scroll";
      table.replaceWith(wrapper);
      wrapper.append(table);
    }
    return fragment;
  }

  return { render, formatForGitHub };
})();
