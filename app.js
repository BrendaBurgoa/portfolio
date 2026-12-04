let decks = [];
const app = document.querySelector("#app");
const projectsUrl = new URL("./projects.json", document.currentScript.src);
const englishProjectsUrl = new URL("./projects.en.json", document.currentScript.src);
const languageToggle = document.querySelector("#language-toggle");
const languageStatus = document.querySelector("#language-status");
let language = "es";
let currentDeck = null,
  selected = null,
  about = false,
  wheelHandler = null,
  interactionCleanup = null,
  revealObserver = null,
  wheelResetTimer = null;
let deckAudioContext = null,
  lastDeckSoundAt = 0,
  deckAudioWarningShown = false;
const text = (spanish, english) => language === "en" ? english : spanish;

function playDeckSound() {
  if (performance.now() - lastDeckSoundAt < 350) return;
  try {
    deckAudioContext ||= new AudioContext();
  } catch (error) {
    if (!deckAudioWarningShown) {
      console.warn("No se pudo iniciar el sonido de los mazos:", error);
      deckAudioWarningShown = true;
    }
    return;
  }
  const playChime = () => {
    lastDeckSoundAt = performance.now();
    [784, 1046.5].forEach((frequency, index) => {
      const start = deckAudioContext.currentTime + index * 0.075;
      const oscillator = deckAudioContext.createOscillator();
      const volume = deckAudioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, start);
      volume.gain.setValueAtTime(0.0001, start);
      volume.gain.exponentialRampToValueAtTime(0.045, start + 0.025);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
      oscillator.connect(volume);
      volume.connect(deckAudioContext.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.21);
    });
  };
  if (deckAudioContext.state === "running") {
    playChime();
    return;
  }
  deckAudioContext.resume().then(playChime).catch((error) => {
    if (!deckAudioWarningShown) {
      console.warn("No se pudo reproducir el sonido de los mazos:", error);
      deckAudioWarningShown = true;
    }
  });
}

function unlockDeckAudio() {
  if (!deckAudioContext) {
    try {
      deckAudioContext = new AudioContext();
    } catch (error) {
      if (!deckAudioWarningShown) {
        console.warn("No se pudo iniciar el sonido de los mazos:", error);
        deckAudioWarningShown = true;
      }
      return;
    }
  }
  if (deckAudioContext.state !== "running") {
    deckAudioContext.resume().catch((error) => {
      if (!deckAudioWarningShown) {
        console.warn("No se pudo habilitar el sonido de los mazos:", error);
        deckAudioWarningShown = true;
      }
    });
  }
}

function updateLanguageControls() {
  document.documentElement.lang = language;
  document.querySelectorAll("[data-en]").forEach((element) => {
    element.textContent = language === "en" ? element.dataset.en : element.dataset.es;
  });
  document.querySelectorAll("[data-en-aria-label]").forEach((element) => {
    element.setAttribute(
      "aria-label",
      language === "en" ? element.dataset.enAriaLabel : element.dataset.esAriaLabel,
    );
  });
  languageToggle.textContent = language === "en" ? "ES" : "EN";
  languageToggle.setAttribute(
    "aria-label",
    language === "en" ? "Cambiar idioma a español" : "Switch language to English",
  );
}

async function loadProjects(selectedLanguage) {
  const url = selectedLanguage === "en" ? englishProjectsUrl : projectsUrl;
  const filename = selectedLanguage === "en" ? "projects.en.json" : "projects.json";
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo cargar ${filename} (${response.status}).`);
  const data = await response.json();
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
  if (
    !Array.isArray(data) ||
    data.length === 0 ||
    data.some(
      (deck) =>
        !deck.id ||
        !Array.isArray(deck.cards) ||
        deck.cards.some(
          (project) =>
            !project.caseStudy ||
            requiredCaseStudyFields.some(
              (field) => typeof project.caseStudy[field] !== "string",
            ) ||
            !Array.isArray(project.caseStudy.sections),
        ),
    )
  ) {
    throw new Error(`${filename} debe incluir los metadatos y secciones caseStudy de cada proyecto.`);
  }
  if (
    selectedLanguage === "en" &&
    data.some((deck) =>
      deck.cards.some((project) => !project.caseStudy.heroImage.trim()),
    )
  ) {
    const spanishResponse = await fetch(projectsUrl);
    if (!spanishResponse.ok) {
      throw new Error(`No se pudo cargar projects.json para completar imágenes faltantes (${spanishResponse.status}).`);
    }
    const spanishData = await spanishResponse.json();
    data.forEach((deck) => {
      const spanishDeck = spanishData.find((item) => item.id === deck.id);
      if (!spanishDeck) return;
      deck.cards.forEach((project) => {
        if (project.caseStudy.heroImage.trim()) return;
        const spanishProject = spanishDeck.cards.find((item) => item.id === project.id);
        if (!spanishProject?.caseStudy?.heroImage?.trim()) return;
        project.caseStudy.heroImage = spanishProject.caseStudy.heroImage;
        if (!project.caseStudy.heroAlt.trim()) {
          project.caseStudy.heroAlt = spanishProject.caseStudy.heroAlt || "";
        }
      });
    });
  }
  return data;
}

const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

function formatInline(value) {
  const text = String(value || "");
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part) => {
    const bold = part.match(/^\*\*([^*]+)\*\*$/);
    return bold ? `<strong>${esc(bold[1])}</strong>` : esc(part);
  }).join("");
}

function formatRichText(value) {
  const text = String(value || "");
  if (!text) return "";
  const lines = text.split(/\r?\n/);
  let html = "";
  let paragraph = [];
  let bullets = [];
  const flushParagraph = () => {
    if (paragraph.length) {
      html += `<p>${formatInline(paragraph.join(" "))}</p>`;
      paragraph = [];
    }
  };
  const flushBullets = () => {
    if (bullets.length) {
      html += `<ul>${bullets.map((item) => `<li>${formatInline(item)}</li>`).join("")}</ul>`;
      bullets = [];
    }
  };
  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      flushBullets();
      return;
    }
    const bullet = trimmed.match(/^[-•]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      bullets.push(bullet[1]);
    } else {
      flushBullets();
      paragraph.push(trimmed);
    }
  });
  flushParagraph();
  flushBullets();
  return html;
}

function caseStudyTheme(background) {
  const fallback = "#a0edff";
  const color = CSS.supports("color", background) ? background : fallback;
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (!hex) {
    return {
      background: color,
      text: "#02100c",
      muted: "#39705c",
      border: "rgba(2, 16, 12, .22)",
    };
  }
  const fullHex =
    hex.length === 3
      ? [...hex].map((digit) => `${digit}${digit}`).join("")
      : hex;
  const channels = [0, 2, 4].map((index) => {
    const channel =
      Number.parseInt(fullHex.slice(index, index + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance =
    0.2126 * channels[0] +
    0.7152 * channels[1] +
    0.0722 * channels[2];
  const darkContrast = (luminance + 0.05) / 0.05;
  const lightContrast = 1.05 / (luminance + 0.05);
  const isDark = lightContrast > darkContrast;
  return {
    background: color,
    text: isDark ? "#ffffff" : "#02100c",
    muted: isDark ? "#e1ece4" : "#39705c",
    border: isDark
      ? "rgba(255, 255, 255, .28)"
      : "rgba(2, 16, 12, .22)",
  };
}
function clearCaseStudyTheme() {
  [
    "--case-background",
    "--case-text",
    "--case-muted",
    "--case-border",
  ].forEach((property) => document.body.style.removeProperty(property));
}
function art(c, showCode = false) {
  const hasImage = Boolean(c.image);
  const label = isFilled(c.tag) ? `<span class="art-label">${esc(c.tag)}</span>` : "";
  return `<div class="card-art${hasImage ? " card-art--image" : ""}" style="--art:${esc(c.visual)};--artink:${esc(c.ink)}">${hasImage ? `<img class="card-art-image" src="${esc(c.image)}" alt="${esc(c.imageAlt || c.title)}" />` : `<span class="art-mark">${esc(c.mark)}</span>`}${label}${showCode ? `<span class="art-code">BB® / ${c.year}</span>` : ""}</div>`;
}
function home() {
  currentDeck = null;
  selected = null;
  about = false;
  document.body.classList.remove("case-study-view");
  document.body.classList.remove("deck-view");
  clearCaseStudyTheme();
  app.innerHTML = `<section class="home fade"><div class="hero"><h1>Ideas<br>made to<br><em>play.</em></h1><p class="hero-copy">${text("Soy Brenda Burgoa. Diseño experiencias digitales, juegos y universos interactivos. <br> Elegí una colección y explorá mis proyectos.", "I'm Brenda Burgoa. I design digital experiences, games, and interactive worlds. <br> Choose a collection and explore my projects.")}</p></div><div class="decks">${decks.map((d) => `<button class="deck" data-deck="${esc(d.id)}" aria-label="${esc(d.name)}"><img class="deck-image deck-image--closed" src="${esc(d.image)}" alt="" /><img class="deck-image deck-image--open" src="${esc(d.openImage)}" alt="" /></button>`).join("")}</div></section>`;
}
function openDeck(id) {
  currentDeck = decks.find((d) => d.id === id);
  selected = null;
  about = false;
  renderDeck();
}
function projectUrl(deckId, cardId) {
  const url = new URL(window.location.href);
  url.hash = `project/${encodeURIComponent(deckId)}/${encodeURIComponent(cardId)}`;
  return url.href;
}
function renderRoute() {
  const [route, deckId, cardId] = window.location.hash
    .slice(1)
    .split("/")
    .map(decodeURIComponent);
  const deck = decks.find((item) => item.id === deckId);

  if (route === "project" && deck) {
    const card = deck.cards.find((item) => item.id === cardId);
    if (card && card.publicationStatus !== "draft") {
      clearScroll();
      currentDeck = deck;
      selected = card;
      about = false;
      window.scrollTo(0, 0);
      renderDetail();
      return;
    }
  }

  if (route === "deck" && deck) {
    openDeck(deck.id);
    return;
  }

  clearScroll();
  window.scrollTo(0, 0);
  home();
}
function renderDeck() {
  clearScroll();
  const d = currentDeck;
  clearCaseStudyTheme();
  document.body.classList.remove("case-study-view");
  document.body.classList.add("deck-view");
  window.scrollTo(0, 0);
  const pileColors = [
    "#f8f7f1",
    "#ffd84f",
    "#83e7bb",
    "#dfe8ff",
    "#f4a18a",
    "#e7e6df",
    "#9c9bff",
    "#fff0bd",
  ];
  const backgroundCards = pileColors
    .map(
      (color, i) =>
        `<span class="stack-back-card" aria-hidden="true" style="--pile-color:${color};--pile-x:${[-28, 24, -18, 30, -10, 18, -24, 12][i]}px;--pile-y:${[-8, 12, 18, -15, 25, -22, 3, 10][i]}px;--pile-rot:${[-8, 6, -4, 9, -10, 3, 7, -2][i]}deg"></span>`,
    )
    .join("");
  const visibleCards = d.cards.filter((card) => card.publicationStatus !== "draft");
  const cards = visibleCards
    .map(
      (c, i) =>
        `<article class="stack-card" data-card-id="${esc(c.id)}" tabindex="-1" role="button" aria-label="${text("Abrir proyecto", "Open project")} ${esc(c.title)}"><div class="card-head"><span>BB® / PROJECT CARD</span><span>${String(i + 1).padStart(2, "0")} — ${String(visibleCards.length).padStart(2, "0")}</span></div>${art(c)}<div class="card-title"><div>${[c.kind, c.year].filter(isFilled).length ? `<small>${[c.kind, c.year].filter(isFilled).map(esc).join(" · ")}</small>` : ""}<h2>${esc(c.title)}</h2></div><span class="open-mark">↗</span></div><div class="card-foot">${isFilled(c.tag) ? `<span>${esc(c.tag)}</span>` : ""}<span>${text("CLICK PARA DESCUBRIR", "CLICK TO DISCOVER")}</span></div></article>`,
    )
    .join("");
  const visibleCount = visibleCards.length;
  app.innerHTML = `<section class="deck-screen fade"><div class="sticky-stage"><div class="deck-intro"><div><button class="back" id="back">← &nbsp; ${text("TODAS LAS COLECCIONES", "ALL COLLECTIONS")}</button><p class="eyebrow">${esc(d.subtitle || "")}</p></div><span class="stack-count"><b id="counter">${visibleCount ? "01" : "00"}</b> / ${String(visibleCount).padStart(2, "0")}</span></div><div class="card-stack" aria-label="${text("Pila de proyectos", "Project stack")}">${backgroundCards}${cards || `<p class="case-placeholder">${text("Todavía no hay proyectos publicados en esta colección.", "There are no published projects in this collection yet.")}</p>`}</div></div></section>`;
  document.querySelector("#back").onclick = () => {
    window.location.hash = "";
  };
  const els = [...document.querySelectorAll(".stack-card")];
  if (!els.length) return;
  const counter = document.querySelector("#counter");
  let activeIndex = 0;
  let isAnimating = false;
  let wheelLocked = false;
  let animationTimer = null;
  let recycleTimer = null;
  let dragFrame = null;
  let suppressClickUntil = 0;

  function layoutStack() {
    els.forEach((el, i) => {
      const depth = (i - activeIndex + els.length) % els.length;
      const offset = Math.min(depth, 4);
      const side = depth % 2 ? 1 : -1;
      el.classList.toggle("top-card", depth === 0);
      el.dataset.depth = String(depth);
      el.tabIndex = depth === 0 ? 0 : -1;
      el.style.zIndex = String(30 - depth);
      el.style.opacity = depth > 4 ? "0" : "1";
      el.style.pointerEvents = depth === 0 ? "auto" : "none";
      el.style.setProperty("--stack-x", `${depth === 0 ? 0 : side * offset * 2}px`);
      el.style.setProperty("--stack-y", `${offset * 7}px`);
      el.style.setProperty("--stack-rotation", `${depth === 0 ? 0 : side * offset * 1.3}deg`);
      el.style.setProperty("--stack-scale", String(1 - offset * 0.012));
    });
    counter.textContent = String(activeIndex + 1).padStart(2, "0");
  }

  function advance(direction, throwSide = direction) {
    if (isAnimating || els.length < 2) return;
    isAnimating = true;
    const previousIndex = activeIndex;
    activeIndex = (activeIndex + direction + els.length) % els.length;
    const movingCard = els[previousIndex];
    const incomingCard = els[activeIndex];

    if (direction > 0) {
      movingCard.style.setProperty("--throw-x", `${throwSide * 140}vw`);
      movingCard.style.setProperty("--throw-rotation", `${throwSide * 24}deg`);
      movingCard.classList.add("is-leaving");
      layoutStack();
      recycleTimer = setTimeout(() => {
        movingCard.style.transition = "none";
        movingCard.classList.remove("is-leaving");
        movingCard.style.removeProperty("--throw-x");
        movingCard.style.removeProperty("--throw-rotation");
        layoutStack();
        void movingCard.offsetWidth;
        requestAnimationFrame(() => movingCard.style.removeProperty("transition"));
      }, 800);
    } else {
      incomingCard.classList.add("is-entering");
      layoutStack();
      void incomingCard.offsetWidth;
      requestAnimationFrame(() => incomingCard.classList.remove("is-entering"));
    }

    animationTimer = setTimeout(() => {
      isAnimating = false;
      animationTimer = null;
    }, 860);
  }

  layoutStack();
  wheelHandler = (event) => {
    event.preventDefault();
    clearTimeout(wheelResetTimer);
    wheelResetTimer = setTimeout(() => {
      wheelLocked = false;
    }, 180);
    if (wheelLocked || isAnimating || Math.abs(event.deltaY) < 1) return;
    wheelLocked = true;
    advance(event.deltaY > 0 ? 1 : -1);
  };
  window.addEventListener("wheel", wheelHandler, { passive: false });

  const listeners = [];
  const listen = (element, type, handler) => {
    element.addEventListener(type, handler);
    listeners.push([element, type, handler]);
  };
  els.forEach((el) => {
    let pointer = null;
    const openProject = (event) => {
      if (performance.now() < suppressClickUntil || isAnimating) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (el.classList.contains("top-card")) {
        const card = d.cards.find((item) => item.id === el.dataset.cardId);
        if (!card) return;
        window.location.hash = `project/${d.id}/${card.id}`;
      }
    };
    const pointerDown = (event) => {
      if (!el.classList.contains("top-card") || isAnimating || event.button > 0) return;
      pointer = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        dx: 0,
        dy: 0,
        moved: false,
      };
      el.setPointerCapture(event.pointerId);
      el.classList.add("is-dragging");
    };
    const pointerMove = (event) => {
      if (!pointer || event.pointerId !== pointer.id) return;
      pointer.dx = event.clientX - pointer.x;
      pointer.dy = event.clientY - pointer.y;
      if (Math.hypot(pointer.dx, pointer.dy) > 7) pointer.moved = true;
      if (!pointer.moved) return;
      event.preventDefault();
      if (dragFrame !== null) return;
      dragFrame = requestAnimationFrame(() => {
        const tilt = Math.max(-18, Math.min(18, pointer.dx * 0.045));
        el.style.transform = `translate3d(${pointer.dx}px,${pointer.dy}px,0) rotate(${tilt}deg)`;
        dragFrame = null;
      });
    };
    const finishPointer = (event, cancelled = false) => {
      if (!pointer || event.pointerId !== pointer.id) return;
      const drag = pointer;
      pointer = null;
      if (dragFrame !== null) {
        cancelAnimationFrame(dragFrame);
        dragFrame = null;
      }
      if (cancelled) {
        el.classList.remove("is-dragging");
        el.style.removeProperty("transform");
        return;
      }

      const width = el.getBoundingClientRect().width;
      const horizontalThreshold = Math.max(80, width * 0.22);
      const verticalThreshold = 85;
      const horizontal = Math.abs(drag.dx) >= horizontalThreshold;
      const vertical = Math.abs(drag.dy) >= verticalThreshold;
      if (drag.moved) suppressClickUntil = performance.now() + 450;

      if (horizontal || vertical) {
        const direction = horizontal
          ? 1
          : drag.dy < 0 ? 1 : -1;
        const throwSide = drag.dx === 0 ? direction : Math.sign(drag.dx);
        el.classList.remove("is-dragging");
        el.style.removeProperty("transform");
        advance(direction, throwSide);
      } else {
        el.classList.remove("is-dragging");
        el.style.removeProperty("transform");
      }
    };
    const pointerUp = (event) => finishPointer(event);
    const pointerCancel = (event) => finishPointer(event, true);
    const keyDown = (event) => {
      if (!el.classList.contains("top-card")) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openProject(event);
      } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        event.preventDefault();
        advance(1);
      } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        event.preventDefault();
        advance(-1);
      }
    };
    listen(el, "click", openProject);
    listen(el, "pointerdown", pointerDown);
    listen(el, "pointermove", pointerMove);
    listen(el, "pointerup", pointerUp);
    listen(el, "pointercancel", pointerCancel);
    listen(el, "keydown", keyDown);
    listen(el, "dragstart", (event) => event.preventDefault());
  });

  interactionCleanup = () => {
    listeners.forEach(([element, type, handler]) =>
      element.removeEventListener(type, handler),
    );
    if (dragFrame !== null) cancelAnimationFrame(dragFrame);
    clearTimeout(animationTimer);
    clearTimeout(recycleTimer);
  };
}
function clearScroll() {
  if (revealObserver) {
    revealObserver.disconnect();
    revealObserver = null;
  }
  if (interactionCleanup) {
    interactionCleanup();
    interactionCleanup = null;
  }
  if (wheelHandler) {
    window.removeEventListener("wheel", wheelHandler);
    wheelHandler = null;
  }
  clearTimeout(wheelResetTimer);
  wheelResetTimer = null;
}
const isFilled = (value) =>
  typeof value === "string"
    ? value.trim().length > 0 && !/completar/i.test(value)
    : Boolean(value);

function youtubeEmbedUrl(value) {
  if (!isFilled(value)) return "";
  try {
    const url = new URL(String(value).trim());
    let videoId = "";
    if (url.hostname === "youtu.be") {
      videoId = url.pathname.slice(1).split("/")[0];
    } else if (url.hostname.includes("youtube.com") || url.hostname.includes("youtube-nocookie.com")) {
      if (url.pathname.startsWith("/embed/")) videoId = url.pathname.split("/")[2];
      else if (url.pathname.startsWith("/shorts/")) videoId = url.pathname.split("/")[2];
      else videoId = url.searchParams.get("v") || "";
    }
    videoId = videoId?.replace(/[^a-zA-Z0-9_-]/g, "");
    return videoId ? `https://www.youtube-nocookie.com/embed/${videoId}` : "";
  } catch {
    return "";
  }
}

function caseImage(image, alt, caption, className = "") {
  if (!isFilled(image)) return "";
  return `<figure class="case-figure ${className}"><img src="${esc(image)}" alt="${esc(alt || text("Imagen del proyecto", "Project image"))}" loading="lazy" />${isFilled(caption) ? `<figcaption>${esc(caption)}</figcaption>` : ""}</figure>`;
}
function caseBlock(block) {
  if (block.type === "text") {
    const title = isFilled(block.title) ? `<h3>${esc(block.title)}</h3>` : "";
    const text = isFilled(block.text) ? `<div class="case-rich-text">${formatRichText(block.text)}</div>` : "";
    return title || text ? `<div class="case-text-block">${title}${text}</div>` : "";
  }
  if (block.type === "image" || block.type === "fullWidth") {
    return caseImage(block.image, block.alt, block.caption, "case-figure--wide");
  }
  if (block.type === "gallery") {
    const images = (block.images || []).filter((image) => isFilled(image.src));
    return images.length ? `<div class="case-gallery">${images.map((image) => caseImage(image.src, image.alt, image.caption)).join("")}</div>` : "";
  }
  if (block.type === "compare") {
    const items = (block.items || []).filter((item) => isFilled(item.image));
    return items.length ? `<div class="case-compare">${items.map((item) => `<div>${isFilled(item.label) ? `<p class="case-overline">${esc(item.label)}</p>` : ""}${caseImage(item.image, item.alt, item.caption)}</div>`).join("")}</div>` : "";
  }
  if (block.type === "video") {
    const embedUrl = youtubeEmbedUrl(block.url);
    if (!embedUrl) return "";
    return `<figure class="case-video"><div class="case-video-frame"><iframe src="${esc(embedUrl)}" title="${esc(block.caption || text("Video de YouTube", "YouTube video"))}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>${isFilled(block.caption) ? `<figcaption>${esc(block.caption)}</figcaption>` : ""}</figure>`;
  }
  if (block.type === "quote") {
    if (!isFilled(block.quote)) return "";
    return `<blockquote class="case-quote"><p>“${esc(block.quote)}”</p>${isFilled(block.author) ? `<cite>${esc(block.author)}</cite>` : ""}</blockquote>`;
  }
  if (block.type === "metrics") {
    const metrics = (block.items || []).filter((item) => isFilled(item.value) || isFilled(item.label) || isFilled(item.description));
    return metrics.length
      ? `<div class="case-metrics">${metrics.map((item) => `<div>${isFilled(item.value) ? `<strong>${esc(item.value)}</strong>` : ""}${isFilled(item.label) ? `<span>${esc(item.label)}</span>` : ""}${isFilled(item.description) ? `<div class="case-rich-text">${formatRichText(item.description)}</div>` : ""}</div>`).join("")}</div>`
      : "";
  }
  if (block.type === "process") {
    const steps = (block.steps || []).filter((step) => isFilled(step.title) || isFilled(step.text) || isFilled(step.image));
    return steps.length
      ? `<ol class="case-process">${steps.map((step, i) => `<li><span>0${i + 1}</span><div>${isFilled(step.title) ? `<h3>${esc(step.title)}</h3>` : ""}${isFilled(step.text) ? `<div class="case-rich-text">${formatRichText(step.text)}</div>` : ""}${caseImage(step.image, step.alt, step.caption)}</div></li>`).join("")}</ol>`
      : "";
  }
  return "";
}
function renderCaseSection(section, index) {
  const blocks = section.blocks || [];
  const wide = blocks.some((block) => block.type === "fullWidth");
  const heading = isFilled(section.title) ? `<div class="case-section-heading"><span class="case-overline">0${index + 1}</span><h2>${esc(section.title)}</h2></div>` : "";
  const content = `${isFilled(section.intro) ? `<div class="case-section-intro case-rich-text">${formatRichText(section.intro)}</div>` : ""}${blocks.map(caseBlock).join("")}`;
  if (!heading && !content) return "";
  return `<section class="case-section${wide ? " case-section--wide" : ""}" id="case-${esc(section.id || `section-${index + 1}`)}" data-reveal>${heading}<div class="case-section-content">${content}</div></section>`;
}
function renderDetail() {
  clearScroll();
  document.body.classList.add("case-study-view");
  document.body.classList.remove("deck-view");
  const c = selected;
  const caseStudy = c.caseStudy;
  const theme = caseStudyTheme(caseStudy.backgroundColor || "#a0edff");
  document.body.style.setProperty("--case-background", theme.background);
  document.body.style.setProperty("--case-text", theme.text);
  document.body.style.setProperty("--case-muted", theme.muted);
  document.body.style.setProperty("--case-border", theme.border);
  const metadata = [
    [text("ROL", "ROLE"), caseStudy.role],
    [text("AÑO", "YEAR"), c.year || caseStudy.year],
    [text("DURACIÓN", "DURATION"), caseStudy.duration],
    [text("EQUIPO", "TEAM"), caseStudy.team],
    [text("PLATAFORMA", "PLATFORM"), caseStudy.platform],
    [text("DISCIPLINAS", "DISCIPLINES"), caseStudy.disciplines],
    [text("ESTADO", "STATUS"), caseStudy.status],
  ].filter(([, value]) => isFilled(value));
  const allProjects = decks.flatMap((deck) =>
    deck.cards
      .filter((project) => project.publicationStatus !== "draft")
      .map((project) => ({ deck, project })),
  );
  if (!allProjects.some((item) => item.project.id === c.id && item.deck.id === currentDeck.id)) {
    allProjects.push({ deck: currentDeck, project: c });
  }
  const projectIndex = allProjects.findIndex(
    (item) => item.project.id === c.id && item.deck.id === currentDeck.id,
  );
  const previous = allProjects[(projectIndex - 1 + allProjects.length) % allProjects.length];
  const next = allProjects[(projectIndex + 1) % allProjects.length];
  const sections = caseStudy.sections || [];
  const leadImage = isFilled(caseStudy.heroImage)
    ? `<img src="${esc(caseStudy.heroImage)}" alt="${esc(caseStudy.heroAlt || c.title)}" />`
    : "";

  const heroKind = isFilled(c.kind) ? `<p class="case-overline">${esc(c.kind)} / CASE STUDY</p>` : "";
  const heroDesc = isFilled(c.desc) ? `<div class="case-hero-lead case-rich-text">${formatRichText(c.desc)}</div>` : "";
  const tags = isFilled(caseStudy.disciplines)
    ? `<div class="case-tags">${caseStudy.disciplines.split("·").map((tag) => tag.trim()).filter(Boolean).map((tag) => `<span>${esc(tag)}</span>`).join("")}</div>`
    : "";
  const metadataHtml = metadata.length ? `<dl class="case-metadata">${metadata.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>` : "";
  const heroImageHtml = leadImage ? `<div class="case-hero-image">${leadImage}</div>` : "";
  app.innerHTML = `<article class="case-study fade"><header class="case-hero"><button class="back-detail" id="back-detail">← &nbsp; ${text("VOLVER A", "BACK TO")} ${esc(currentDeck.name)}</button><div class="case-hero-copy">${heroKind}<h1>${esc(c.title)}</h1>${heroDesc}${tags}</div>${heroImageHtml}${metadataHtml}</header><div class="case-body">${sections.map(renderCaseSection).join("")}</div><footer class="case-navigation"><a href="#project/${encodeURIComponent(previous.deck.id)}/${encodeURIComponent(previous.project.id)}"><span>${text("PROYECTO ANTERIOR", "PREVIOUS PROJECT")}</span><b>← ${esc(previous.project.title)}</b></a><button type="button" class="cta share-link" id="share-project">${text("COPIAR LINK DEL PROYECTO", "COPY PROJECT LINK")} ↗</button><a href="#project/${encodeURIComponent(next.deck.id)}/${encodeURIComponent(next.project.id)}"><span>${text("PROYECTO SIGUIENTE", "NEXT PROJECT")}</span><b>${esc(next.project.title)} →</b></a></footer><div class="case-contact"><a class="cta" href="mailto:hello@brendaburgoa.com?subject=${encodeURIComponent(text("Quiero saber más sobre ", "I'd like to know more about ") + c.title)}">${text("HABLEMOS DE ESTE PROYECTO", "LET'S TALK ABOUT THIS PROJECT")} ↗</a></div></article>`;
  document.querySelector("#back-detail").onclick = () => {
    window.location.hash = `deck/${currentDeck.id}`;
  };
  document.querySelector("#share-project").onclick = async (event) => {
    const button = event.currentTarget;
    const url = projectUrl(currentDeck.id, c.id);
    try {
      if (!navigator.clipboard) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(url);
      button.textContent = `${text("LINK COPIADO", "LINK COPIED")} ✓`;
    } catch {
      window.prompt(text("Copiá el link del proyecto:", "Copy the project link:"), url);
    }
  };
  const revealItems = document.querySelectorAll("[data-reveal]");
  if ("IntersectionObserver" in window) {
    revealObserver = new IntersectionObserver(
      (entries, currentObserver) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            currentObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 },
    );
    revealItems.forEach((item) => revealObserver.observe(item));
  } else {
    revealItems.forEach((item) => item.classList.add("is-visible"));
  }
}
document.querySelector("#home-link").onclick = (e) => {
  e.preventDefault();
  if (!window.location.hash || window.location.hash === "#") {
    renderRoute();
  } else {
    window.location.hash = "";
  }
};
app.addEventListener("click", (e) => {
  const b = e.target.closest("[data-deck]");
  if (b) window.location.hash = `deck/${b.dataset.deck}`;
});
app.addEventListener("pointerover", (event) => {
  if (!(event.target instanceof Element)) return;
  const deck = event.target.closest(".deck");
  if (!deck || deck.contains(event.relatedTarget)) return;
  if (event.pointerType !== "touch") playDeckSound();
});
document.addEventListener("pointerdown", unlockDeckAudio, { once: true });
document.addEventListener("keydown", unlockDeckAudio, { once: true });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!window.location.hash || window.location.hash === "#") {
      renderRoute();
    } else {
      window.location.hash = "";
    }
  }
});
window.addEventListener("hashchange", renderRoute);
const cmsPreviewMode = new URLSearchParams(window.location.search).has("cmsPreview");
window.addEventListener("message", (event) => {
  if (
    !cmsPreviewMode ||
    event.source !== window.parent ||
    event.origin !== window.location.origin ||
    ![
      "portfolio-cms-preview",
      "portfolio-cms-preview-clear",
      "portfolio-cms-preview-patch",
    ].includes(event.data?.type)
  ) {
    return;
  }
  if (event.data?.type === "portfolio-cms-preview-clear") {
    currentDeck = null;
    selected = null;
    document.body.classList.remove("case-study-view", "deck-view");
    clearCaseStudyTheme();
    app.innerHTML = `<section class="content-error"><p>${text("Seleccioná un proyecto para ver su preview.", "Select a project to preview.")}</p></section>`;
    return;
  }
  if (event.data?.type === "portfolio-cms-preview-patch") {
    const { updates, projectId } = event.data;
    if (selected?.id !== projectId || !Array.isArray(updates)) return;
    let updated = false;
    updates.forEach(({ path, value }) => {
      if (
        typeof path !== "string" ||
        typeof value !== "string"
      ) {
        return;
      }
      const parts = path.split(".");
      if (parts.some((part) => ["__proto__", "prototype", "constructor"].includes(part))) {
        return;
      }
      const last = parts.pop();
      if (!last) return;
      const target = parts.reduce((current, part) => current?.[part], selected);
      if (!target || typeof target !== "object") return;
      target[last] = value;
      if (path === "year") selected.caseStudy.year = value;
      if (path === "caseStudy.role") selected.role = value;
      if (path === "caseStudy.status") selected.status = value;
      updated = true;
    });
    if (!updated) return;
    renderDetail();
    return;
  }
  const previewDecks = event.data.decks;
  const projectId = event.data.projectId;
  const deckId = event.data.deckId;
  if (!Array.isArray(previewDecks)) return;
  const previewDeck = previewDecks.find((deck) => deck.id === deckId);
  const previewProject = previewDeck?.cards.find((project) => project.id === projectId);
  if (!previewDeck || !previewProject) return;
  decks = previewDecks;
  currentDeck = previewDeck;
  selected = previewProject;
  renderDetail();
});
languageToggle.addEventListener("click", async () => {
  const nextLanguage = language === "en" ? "es" : "en";
  languageToggle.disabled = true;
  languageStatus.hidden = true;
  try {
    const translatedDecks = await loadProjects(nextLanguage);
    decks = translatedDecks;
    language = nextLanguage;
    updateLanguageControls();
    renderRoute();
  } catch (error) {
    console.error(`No se pudo cambiar el idioma a ${nextLanguage}:`, error);
    languageStatus.textContent = error instanceof Error
      ? error.message
      : `No se pudo cargar ${nextLanguage === "en" ? "projects.en.json" : "projects.json"}.`;
    languageStatus.hidden = false;
  } finally {
    languageToggle.disabled = false;
  }
});

updateLanguageControls();
languageToggle.disabled = true;
loadProjects(language)
  .then((data) => {
    decks = data;
    languageToggle.disabled = false;
    renderRoute();
    if (cmsPreviewMode && window.parent !== window) {
      window.parent.postMessage(
        { type: "portfolio-cms-preview-ready" },
        window.location.origin,
      );
    }
  })
  .catch((error) => {
    languageToggle.disabled = false;
    console.error("Error al cargar los proyectos:", error);
    app.innerHTML =
      `<section class="content-error"><h1>${text("No se pudieron cargar los proyectos", "Could not load projects")}</h1><p>${text("Verificá que projects.json sea válido y abrí el portfolio desde un servidor local, por ejemplo Live Server.", "Make sure the project JSON is valid and open the portfolio from a local server, such as Live Server.")}</p></section>`;
  });