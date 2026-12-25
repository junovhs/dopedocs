import { mountRailFilter } from "./rail-filter.js";
import { mountCopy } from "./copy.js";
import { mountTabs } from "./tabs.js";
import { createSearchIndex, renderSearch, mountSearch } from "./search.js";
/**
 * The in-app documentation panel.
 *
 * Three behaviours matter here, and each replaces something that was wrong in
 * the hand-built version this is extracted from:
 *
 * - **Groups** are native `<details>`/`<summary>`, so disclosure semantics,
 *   keyboard handling and assistive-technology support come from the platform.
 * - **Scrollspy resolves from scroll position, not intersection.** An
 *   `IntersectionObserver` with a read band near the top of the viewport can
 *   never activate a final section shorter than the remaining scroll, because
 *   that section's top never reaches the band and there is nothing left to
 *   scroll. Position plus an explicit end clamp can say "at the bottom, the
 *   last section is what you are reading", which an observer cannot express.
 * - **The URL is part of the document** (DEC-04). Opening pushes the docs path,
 *   scrolling replaces the section path, and Back returns where the reader came
 *   from — so a section read inside the app has the same address a crawler
 *   indexed.
 */

import { structuralClasses, structuralKeywords } from "./structure.js";
import { icon } from "./icons.js";
import { escapeHtml, renderBody, renderCover, renderLead } from "./render.js";
import { isGroup, pagesOf, type DocPage, type DocSection, type DocSet } from "./schema.js";

export interface PanelOptions {
    /** Path the docs live at. Defaults to the document's own, else `/docs`. */
    basePath?: string;
    /** Keep the address bar in step with the panel. Default true. */
    syncUrl?: boolean;
    /** Heading above the rail. Default "Contents". */
    navLabel?: string;
    /** Enable local full-text manual search. Default true. */
    search?: boolean;
    /** Filter rail titles; true uses the `/` focus shortcut. Default false. */
    railFilter?: boolean | { shortcut?: string };
    /**
     * Show one page at a time, starting with a front page of chapters, and
     * reopen where the reader left off. Default false: one long document.
     */
    paged?: boolean;
    /** Offer a copy action for each resolved section. Default false. */
    copyPage?: boolean;
    /** Label on the close control. Default "Back". */
    backLabel?: string;
    /** Called after the panel opens or closes. */
    onToggle?: (open: boolean) => void;
}

export interface PanelHandle {
    /** Opens the panel, optionally scrolled to a section. */
    open(sectionId?: string): void;
    close(): void;
    /** Removes the panel and every listener it registered. */
    destroy(): void;
    readonly isOpen: boolean;
    /** The section currently being read, or null while closed. */
    readonly activeId: string | null;
}

/** Fraction of the viewport height at which a section counts as being read. */
const READ_LINE = 0.25;

/** Slack in pixels when deciding the scroll container is at its end. */
const END_SLACK = 2;

let panelSequence = 0;

const trimSlashes = (s: string) => s.replace(/^\/+|\/+$/g, "");

/** Every page in reading order, including chapter landings. */
function flatten(sections: DocSection[]): DocPage[] {
    return pagesOf(sections).map(({ page }) => page);
}

/**
 * Resolves which section is being read from scroll position.
 *
 * The end clamp is the whole point. Without it a short final section is
 * unreachable: its top never crosses the read line because the container runs
 * out of scroll first, so the last rail item can never light up. At the bottom
 * of the document the last section is what you are reading, by definition.
 */
export function activeSectionId(
    container: HTMLElement,
    sections: HTMLElement[],
): string | null {
    if (sections.length === 0) return null;

    const atEnd =
        container.scrollTop + container.clientHeight >=
        container.scrollHeight - END_SLACK;
    if (atEnd) return pageOf(sections[sections.length - 1]!);

    // Measured against the container's own viewport rather than via offsetTop.
    // A section's offsetParent is the positioned shell, not the scrolling
    // element, so offsetTop carries the height of everything above the scroll
    // container — the bar — and comparing it to scrollTop is silently wrong by
    // that much, which reads as the rail lagging one section behind.
    const line = container.getBoundingClientRect().top + container.clientHeight * READ_LINE;
    let id = pageOf(sections[0]!);
    for (const section of sections) {
        if (section.getBoundingClientRect().top <= line) id = pageOf(section);
    }
    return id;
}

/** The page a section shows. Its own id is prefixed inside a panel, see `ownIds`. */
const pageOf = (section: HTMLElement): string => section.dataset.ddPage ?? section.id;

/**
 * Prefixes the ids of the panel's pages and headings.
 *
 * A panel lives in its host's document, where a page called `welcome` would
 * share its id with the host's own `#welcome`: styles and scripts meant for one
 * find both. Headings such as "Options" also repeat from page to page.
 */
function ownIds(sections: HTMLElement[], prefix: string, urlFor: (id: string) => string): void {
    for (const section of sections) {
        const page = section.id;
        section.dataset.ddPage = page;
        section.id = `${prefix}-${page}`;
        for (const heading of section.querySelectorAll<HTMLElement>(".dd-heading[id]")) {
            const name = heading.id;
            heading.dataset.ddHeading = name;
            heading.id = `${section.id}--${name}`;
            // The address that works for anyone it is shared with.
            heading.querySelector(".dd-heading-link")?.setAttribute("href", `${urlFor(page)}#${name}`);
        }
    }
}

/** A section's top in its scroll container's coordinates. */
function offsetWithin(container: HTMLElement, el: HTMLElement): number {
    return (
        el.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop
    );
}

/** Mounts the panel into `target` and returns a handle for controlling it. */
export function mountPanel(
    target: HTMLElement,
    docs: DocSet,
    options: PanelOptions = {},
): PanelHandle {
    const {
        syncUrl = true,
        navLabel = "Contents",
        backLabel = "Back",
        onToggle,
    } = options;

    const trimmedBase = trimSlashes(options.basePath ?? docs.basePath ?? "docs");
    /** Empty at the site root, so `${basePath}/${id}/` stays single-slashed. */
    const basePath = trimmedBase ? `/${trimmedBase}` : "";
    const ordered = flatten(docs.sections);
    const knownIds = new Set(ordered.map((s) => s.id));
    const paged = options.paged === true;
    const content = paged
        ? `<div class="dd-front">${renderLead(docs)}${renderCover(docs)}</div>${renderBody(docs)}<nav class="dd-pager" aria-label="Continue reading"></nav>`
        : renderLead(docs) + renderBody(docs);
    let contentId: string;
    do { contentId = `dd-content-${++panelSequence}`; }
    while (content.includes(`id="${contentId}"`) || document.getElementById(contentId));

    let open = false;
    let activeId: string | null = null;
    /** Paged only: the page on screen, kept while the panel is closed. Null is the front page. */
    let shown: string | null = null;
    /** The group we last auto-expanded, so a manual collapse is not fought. */
    const collapsedGroups = new Set<string>();
    /**
     * A section the reader explicitly asked for, held active until they scroll.
     *
     * Near the end of the document the end clamp is right about what is on
     * screen but wrong about what was asked for: a section in the last
     * viewport cannot be scrolled to the read line, so following a deep link to
     * one would light up the final section instead of the requested one. The
     * pin is released by a real scroll gesture, not by the programmatic scroll
     * that navigation itself causes.
     */
    let pinned: string | null = null;
    let opener: HTMLElement | null = null;
    /** The URL the reader was on before the panel opened. */
    let entryUrl = "";
    let previousOverflow = "";
    let ticking = false;

    /* --- markup ---------------------------------------------------------- */

    /** One rail entry pointing at a section's canonical path. */
    const link = (s: DocPage) =>
        `<a class="dd-nav-link" href="${escapeHtml(basePath)}/${escapeHtml(
            s.id,
        )}/" data-dd-link="${escapeHtml(s.id)}">${escapeHtml(s.title)}</a>`;

    /** A folding chapter; its optional landing is linked from the label. */
    const railItem = (s: DocSection): string => {
        if (!isGroup(s)) return `<li>${link(s)}</li>`;
        return (
            `<li><details class="dd-nav-group" data-dd-group="${escapeHtml(s.id)}">` +
            `<summary>${icon("chevron-right")}${s.landing ? link({ ...s.landing, title: s.title }) : escapeHtml(s.title)}</summary>` +
            `<ul class="dd-nav-list">${s.children.map(railItem).join("")}</ul>` +
            `</details></li>`
        );
    };

    const root = document.createElement("dialog");
    root.className = paged ? "dd-overlay dd-paged" : "dd-overlay";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", docs.title);
    root.innerHTML =
        `<div class="dd-shell">` +
        `<a class="dd-skip" href="#${contentId}">Skip to content</a>` +
        `<div class="dd-bar">` +
        `<button type="button" class="dd-back" data-dd-close>${icon("arrow-left")}${escapeHtml(backLabel)}</button>` +
        (paged ? `<button type="button" class="dd-bar-page" data-dd-front>${escapeHtml(docs.title)}</button>` : `<span class="dd-bar-page">${escapeHtml(docs.title)}</span>`) +
        `<span class="dd-esc">Esc</span>` +
        `</div>` +
        `<div class="dd-body">` +
        `<nav class="dd-nav" aria-label="${escapeHtml(navLabel)}">` +
        `<p class="dd-nav-label">${escapeHtml(navLabel)}</p>` +
        (options.search === false ? "" : renderSearch(createSearchIndex(docs, (id) => `${basePath}/${id}/`))) +
        (paged ? "" : `<p class="dd-reading-context" aria-live="polite"></p><progress class="dd-progress" max="${ordered.length || 1}" value="0" aria-label="Manual reading progress"></progress>` +
        `<nav class="dd-panel-pager" aria-label="Continue reading"></nav>`) +
        `<ul class="dd-nav-list">${docs.sections.map(railItem).join("")}</ul>` +
        `</nav>` +
        `<main class="dd-main" id="${contentId}" tabindex="-1">${content}</main>` +
        `</div></div>`;
    target.appendChild(root);
    const themeStyle = getComputedStyle(root);
    root.classList.add(...structuralClasses(Object.fromEntries(Object.keys(structuralKeywords).map(token => [token, themeStyle.getPropertyValue(token)]))));
    /** The path a section is read at. */
    const urlFor = (id?: string) => (id ? `${basePath}/${id}/` : `${basePath}/`);
    const sectionEls = [...root.querySelectorAll<HTMLElement>(".dd-section[id]")];
    ownIds(sectionEls, contentId, urlFor);
    const destroyFilter = options.railFilter ? mountRailFilter(root.querySelector(".dd-nav")!, typeof options.railFilter === "object" ? options.railFilter.shortcut : undefined) : () => {};
    const destroySearch = mountSearch(root);
    const destroyTabs = mountTabs(root);
    const destroyCopy = options.copyPage === true
        ? mountCopy(root, id => `${docs.entity.url.replace(/\/+$/, "")}${basePath}/${id}/`)
        : () => {};

    const body = root.querySelector<HTMLElement>(".dd-body")!;
    const skip = root.querySelector<HTMLAnchorElement>(".dd-skip")!;
    const main = root.querySelector<HTMLElement>(".dd-main")!;
    const navLinks = [...root.querySelectorAll<HTMLElement>("[data-dd-link]")];
    const groups = [...root.querySelectorAll<HTMLDetailsElement>("[data-dd-group]")];

    /* --- url ------------------------------------------------------------- */

    /** Moves the address to a section without adding a history entry. */
    const replaceUrl = (id: string) => {
        if (!syncUrl) return;
        history.replaceState({ dopedocs: id }, "", urlFor(id));
    };

    /** The section named by a path, or undefined when the path is not ours. */
    function sectionFromPath(pathname: string): string | undefined | null {
        const base = trimSlashes(basePath);
        const parts = trimSlashes(pathname).split("/");
        const baseParts = base ? base.split("/") : [];
        if (baseParts.some((p, i) => parts[i] !== p)) return undefined;
        const id = parts[baseParts.length];
        return id && knownIds.has(id) ? id : null;
    }

    /* --- rail state ------------------------------------------------------ */

    /** Marks a section as the one being read, updating rail, folders and URL. */
    function setActive(id: string | null): void {
        if (id === activeId) return;
        activeId = id;
        for (const el of navLinks) {
            el.classList.toggle("is-active", el.dataset.ddLink === id);
            if (el.classList.contains("dd-nav-link")) {
                if (el.dataset.ddLink === id) el.setAttribute("aria-current", "location");
                else el.removeAttribute("aria-current");
            }
        }
        // Expand the folder containing the newly active section. Keyed on the
        // group rather than fired every tick, so a reader who collapses a group
        // is not fought until they navigate into it again.
        for (const group of groups) {
            const holds = [...group.querySelectorAll("[data-dd-link]")].some(
                (el) => (el as HTMLElement).dataset.ddLink === id,
            );
            if (paged) group.open = holds;
            else if (holds && !group.open && !collapsedGroups.has(group.dataset.ddGroup!)) group.open = true;
        }
        if (paged) {
            if (id) replaceUrl(id);
            return;
        }
        const index = ordered.findIndex((page) => page.id === id);
        const entry = pagesOf(docs.sections)[index];
        root.querySelector(".dd-reading-context")!.textContent = entry
            ? [...entry.ancestors.map((group) => group.title), `Page ${index + 1} of ${ordered.length}`].join(" / ") : "";
        (root.querySelector(".dd-progress") as HTMLProgressElement).value = index + 1;
        root.querySelector(".dd-panel-pager")!.innerHTML = [
            { page: ordered[index - 1], label: "Previous" },
            { page: ordered[index + 1], label: "Next" },
        ].filter(({ page }) => page).map(({ page, label }) =>
            `<a href="${escapeHtml(urlFor(page!.id))}" data-dd-link="${escapeHtml(page!.id)}">${label}: ${escapeHtml(page!.title)}</a>`,
        ).join(" ");
        if (id) replaceUrl(id);
    }

    /** Recomputes the active section from scroll position, unless pinned. */
    function syncActive(): void {
        if (pinned || paged) return;
        setActive(activeSectionId(body, sectionEls));
    }

    /** A real scroll gesture releases the pin; a programmatic scroll does not. */
    const onUserScroll = () => {
        pinned = null;
    };

    /** Throttles scroll to one active-section resolution per frame. */
    const onScroll = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
            ticking = false;
            syncActive();
        });
    };

    /** Puts one page, or the front page, on screen from its top. */
    function show(id: string | null): void {
        shown = id;
        root.querySelector(".dd-front")!.classList.toggle("is-shown", !id);
        for (const el of sectionEls) el.classList.toggle("is-shown", pageOf(el) === id);
        const index = ordered.findIndex((page) => page.id === id);
        const step = (page: DocPage | undefined, rel: string, label: string) => page
            ? `<a rel="${rel}" href="${escapeHtml(urlFor(page.id))}" data-dd-link="${escapeHtml(page.id)}"><span class="dd-pager-label">${label}</span><span class="dd-pager-title">${escapeHtml(page.title)}</span></a>`
            : "";
        root.querySelector(".dd-pager")!.innerHTML = step(id ? ordered[index - 1] : undefined, "prev", "Previous") +
            step(ordered[index + 1], "next", id ? "Next" : "Start reading");
        body.scrollTop = 0;
        setActive(id);
    }

    /** Scrolls a section into view and holds it active. */
    function scrollTo(id: string, smooth = false): void {
        if (paged) return show(id);
        const el = sectionEls.find((section) => pageOf(section) === id);
        if (!el) return;
        moveTo(el, smooth);
        pinned = id;
        setActive(id);
    }

    /** Scrolls the panel, and only the panel, to an element in it. */
    function moveTo(el: HTMLElement, smooth: boolean): void {
        const motion = getComputedStyle(root).getPropertyValue('--dd-motion').trim();
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        body.scrollTo({
            top: offsetWithin(body, el) - 20,
            behavior: smooth && motion !== 'none' && !root.classList.contains('dd-motion-none') && !reduced ? "smooth" : "auto",
        });
    }

    /** Shows a heading of the page being read, and puts it in the address. */
    function toHeading(name: string, smooth = false): void {
        const el = [...root.querySelectorAll<HTMLElement>("[data-dd-heading]")]
            .find((heading) => heading.dataset.ddHeading === name && pageOf(heading.closest(".dd-section")!) === activeId);
        if (!el) return;
        moveTo(el, smooth);
        if (syncUrl) history.replaceState({ dopedocs: activeId }, "", `${urlFor(activeId!)}#${name}`);
    }

    /* --- open / close ---------------------------------------------------- */

    /** Opens the panel, optionally at a section, optionally pushing history. */
    function doOpen(sectionId?: string, push = true): void {
        if (open) {
            if (sectionId) scrollTo(sectionId, true);
            return;
        }
        open = true;
        opener = document.activeElement as HTMLElement | null;
        entryUrl = location.pathname + location.search + location.hash;
        root.classList.add("is-open");
        root.showModal();
        previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";

        if (syncUrl && push) {
            history.pushState({ dopedocs: sectionId ?? null }, "", urlFor(sectionId));
        }

        if (sectionId) scrollTo(sectionId);
        else if (paged) show(shown);
        else {
            pinned = null;
            body.scrollTop = 0;
            syncActive();
        }
        // The overlay is visibility:hidden until `is-open` is applied, and
        // focus() on a still-hidden element is silently ignored.
        //
        // Adding the class is not enough, and neither is forcing layout or one
        // animation frame: the visibility change rides a transition, so the
        // computed value stays `hidden` until a frame has actually committed.
        // Measured in Chromium — synchronous, a forced reflow, one rAF and a
        // zero timeout all still see `hidden`; two frames see `visible`. So the
        // focus move waits for the second frame, guarded in case the reader
        // closed the panel in between.
        requestAnimationFrame(() =>
            requestAnimationFrame(() => {
                // Native autofocus may already have worked. Do not steal a
                // reader's focus if they have started tabbing through chrome.
                if (open && document.activeElement === root) skip.focus();
            }),
        );
        onToggle?.(true);
    }

    /** Closes the panel and returns focus to whatever opened it. */
    function doClose(pop = true): void {
        if (!open) return;
        open = false;
        activeId = null;
        root.classList.remove("is-open");
        root.close();
        document.body.style.overflow = previousOverflow;
        // Focus returns to whatever opened the panel, so a keyboard reader lands
        // where they were rather than at the top of the document.
        opener?.focus?.();
        if (syncUrl && pop && location.pathname !== entryUrl) history.back();
        onToggle?.(false);
    }

    /* --- listeners ------------------------------------------------------- */

    /** Handles the close control, a scrim click, and rail navigation. */
    const onClick = (event: MouseEvent) => {
        const el = event.target as HTMLElement;
        if (el.closest(".dd-skip")) {
            event.preventDefault();
            // Preserve the section being read and its canonical URL: focusing
            // the start of main must not scroll and trigger scrollspy.
            main.focus({ preventScroll: true });
            return;
        }
        if (el.closest("[data-dd-close]")) {
            event.preventDefault();
            doClose();
            return;
        }
        if (event.target === root) {
            doClose();
            return;
        }
        if (el.closest("[data-dd-front]")) return show(null);
        const heading = el.closest(".dd-heading-link")?.closest<HTMLElement>("[data-dd-heading]");
        if (heading) {
            event.preventDefault();
            const page = pageOf(heading.closest(".dd-section")!);
            pinned = page;
            setActive(page);
            toHeading(heading.dataset.ddHeading!, true);
            return;
        }
        const anchor = el.closest<HTMLElement>("a[data-dd-link]");
        if (anchor) {
            event.preventDefault();
            scrollTo(anchor.dataset.ddLink!, true);
        }
    };

    /**
     * Remembers a group the reader folded away while reading inside it, so
     * scrolling on through its pages does not keep springing it open again.
     */
    const onToggleGroup = (event: Event) => {
        const group = event.target as HTMLDetailsElement;
        const id = group.dataset.ddGroup;
        if (id) {
            if (!group.open) collapsedGroups.add(id);
            else collapsedGroups.delete(id);
        }
    };

    /** Escape closes the panel. */
    const onKeydown = (event: KeyboardEvent) => {
        if (event.key === "Escape" && open) {
            event.preventDefault();
            doClose();
        }
    };

    /** Native modal inertness blocks background focus; wrap Tab at the edges
     * rather than allowing the browser's chrome to become the next stop. */
    const onTab = (event: KeyboardEvent) => {
        if (!open || event.key !== "Tab") return;
        const candidates = [...root.querySelectorAll<HTMLElement>(
            'a[href], button, input, select, textarea, summary, [tabindex]',
        )].filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") &&
            !el.closest("[inert]") && el.getClientRects().length > 0 &&
            getComputedStyle(el).visibility !== "hidden");
        const first = candidates[0];
        const last = candidates[candidates.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === root)) {
            event.preventDefault();
            first.focus();
        }
    };

    /** Keep native cancellation in the same close/history lifecycle. */
    const onCancel = (event: Event) => {
        event.preventDefault();
        doClose();
    };

    /** Follows browser history into, within, and out of the documentation. */
    const onPopState = () => {
        if (!syncUrl) return;
        const id = sectionFromPath(location.pathname);
        if (id === undefined) doClose(false);
        else if (!open) doOpen(id ?? undefined, false);
        else if (id) scrollTo(id);
    };

    root.addEventListener("click", onClick);
    root.addEventListener("cancel", onCancel);
    root.addEventListener("keydown", onTab);
    body.addEventListener("scroll", onScroll, { passive: true });
    body.addEventListener("wheel", onUserScroll, { passive: true });
    body.addEventListener("pointerdown", onUserScroll, { passive: true });
    body.addEventListener("touchmove", onUserScroll, { passive: true });
    body.addEventListener("keydown", onUserScroll);
    document.addEventListener("keydown", onKeydown);
    window.addEventListener("popstate", onPopState);
    for (const group of groups) group.addEventListener("toggle", onToggleGroup);

    // Arriving directly at a section URL opens the panel there, with no push —
    // the reader is already at the address, so adding a history entry would make
    // Back a no-op.
    if (syncUrl) {
        const id = sectionFromPath(location.pathname);
        const name = location.hash.slice(1);
        if (id !== undefined) doOpen(id ?? undefined, false);
        if (id && name) toHeading(name);
    }

    return {
        open: (sectionId?: string) => doOpen(sectionId),
        close: () => doClose(),
        destroy() {
            doClose(false);
            root.removeEventListener("click", onClick);
            root.removeEventListener("cancel", onCancel);
            root.removeEventListener("keydown", onTab);
            body.removeEventListener("scroll", onScroll);
            body.removeEventListener("wheel", onUserScroll);
            body.removeEventListener("pointerdown", onUserScroll);
            body.removeEventListener("touchmove", onUserScroll);
            body.removeEventListener("keydown", onUserScroll);
            document.removeEventListener("keydown", onKeydown);
            window.removeEventListener("popstate", onPopState);
            for (const group of groups) group.removeEventListener("toggle", onToggleGroup);
            destroyFilter();
            destroySearch();
            destroyTabs();
            destroyCopy();
            root.remove();
        },
        get isOpen() {
            return open;
        },
        get activeId() {
            return activeId;
        },
    };
}
