/**
 * Allowlist HTML sanitizer for CMS-authored rich text (product descriptions, blog posts).
 * Uses browser DOMParser when available and falls back safely in non-DOM environments.
 */

const STRIP_WITH_CONTENT_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "SVG",
  "MATH",
  "NOSCRIPT",
  "TEMPLATE",
  "FORM",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "BUTTON",
  "LINK",
  "META",
  "BASE",
]);

const ALLOWED_TAGS = new Set([
  "P",
  "BR",
  "HR",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "STRONG",
  "B",
  "EM",
  "I",
  "U",
  "S",
  "DEL",
  "SUB",
  "SUP",
  "BLOCKQUOTE",
  "UL",
  "OL",
  "LI",
  "A",
  "IMG",
  "TABLE",
  "THEAD",
  "TBODY",
  "TFOOT",
  "TR",
  "TH",
  "TD",
  "CODE",
  "PRE",
  "SPAN",
  "DIV",
  "FIGURE",
  "FIGCAPTION",
]);

function isSafeUrl(url: string, allowDataImage = false): boolean {
  const trimmed = Array.from(url.trim())
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code > 0x1f && code !== 0x7f && !(code >= 0x80 && code <= 0x9f) && !/\s/.test(ch);
    })
    .join("");
  if (!trimmed) return false;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return true;
  if (/^https?:/i.test(trimmed)) return true;
  if (/^(mailto|tel):/i.test(trimmed)) return true;
  if (allowDataImage && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
    return true;
  }
  return false;
}

function sanitizeDomNode(node: Node, doc: Document): Node | null {
  if (node.nodeType === 3 /* TEXT_NODE */) {
    return doc.createTextNode(node.textContent || "");
  }
  if (node.nodeType !== 1 /* ELEMENT_NODE */) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toUpperCase();

  if (STRIP_WITH_CONTENT_TAGS.has(tag)) {
    return null;
  }

  const sanitizeChildrenInto = (target: Node) => {
    for (const child of Array.from(el.childNodes)) {
      const cleanChild = sanitizeDomNode(child, doc);
      if (cleanChild) target.appendChild(cleanChild);
    }
  };

  if (!ALLOWED_TAGS.has(tag)) {
    const frag = doc.createDocumentFragment();
    sanitizeChildrenInto(frag);
    return frag;
  }

  const cleanEl = doc.createElement(tag.toLowerCase());
  const classAttr = el.getAttribute("class");
  if (classAttr) {
    cleanEl.setAttribute("class", classAttr);
  }

  if (tag === "A") {
    const href = el.getAttribute("href") || "";
    if (isSafeUrl(href, false)) {
      cleanEl.setAttribute("href", href.trim());
    }
    const title = el.getAttribute("title");
    if (title) cleanEl.setAttribute("title", title);
    const target = el.getAttribute("target");
    if (target === "_blank") {
      cleanEl.setAttribute("target", "_blank");
      cleanEl.setAttribute("rel", "noopener noreferrer");
    }
  } else if (tag === "IMG") {
    const src = el.getAttribute("src") || "";
    if (!isSafeUrl(src, true)) {
      return null;
    }
    cleanEl.setAttribute("src", src.trim());
    const alt = el.getAttribute("alt");
    cleanEl.setAttribute("alt", alt ?? "");
    const title = el.getAttribute("title");
    if (title) cleanEl.setAttribute("title", title);
    const loading = el.getAttribute("loading");
    if (loading === "lazy" || loading === "eager") {
      cleanEl.setAttribute("loading", loading);
    }
  } else if (tag === "TD" || tag === "TH") {
    const colspan = el.getAttribute("colspan");
    const rowspan = el.getAttribute("rowspan");
    if (colspan && /^\d+$/.test(colspan)) cleanEl.setAttribute("colspan", colspan);
    if (rowspan && /^\d+$/.test(rowspan)) cleanEl.setAttribute("rowspan", rowspan);
  }

  sanitizeChildrenInto(cleanEl);
  return cleanEl;
}

export function sanitizeHtml(dirty: string | null | undefined): string {
  if (!dirty) return "";

  if (typeof DOMParser !== "undefined" && typeof document !== "undefined") {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(dirty, "text/html");
    const container = document.createElement("div");

    for (const child of Array.from(parsed.body.childNodes)) {
      const cleanChild = sanitizeDomNode(child, document);
      if (cleanChild) container.appendChild(cleanChild);
    }
    return container.innerHTML;
  }

  // Fallback for non-DOM environments (Node/SSR tests)
  return dirty
    .replace(/<(script|style|iframe|object|embed|svg|math|noscript|form)[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|style|iframe|object|embed|svg|math|noscript|form|input|meta|link|base)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data:text\/html|data:image\/svg\+xml)[^"']*\2/gi, '$1="#"');
}
