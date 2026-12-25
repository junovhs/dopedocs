/**
 * Blocks to HTML.
 *
 * Pure string production with no DOM dependency, so the same code runs in the
 * browser panel and in the static build — one renderer means the page a crawler
 * reads and the page a person reads cannot disagree about anything.
 *
 * Class names are prefixed `dd-` and are public API: a consumer
 * overrides any rule with ordinary CSS, so renaming one is a breaking change.
 */

import { icon } from "./icons.js";
import type { FactMap } from "./facts.js";
import { linkTarget, stripLinks } from "./links.js";
import { anchorHref, escapeHtml, headingId, inline, type SectionHref } from "./inline.js";
export { UnknownFactError, escapeHtml, inline, type SectionHref } from "./inline.js";
import { CODE_TONES, isGroup, type DocBlock, type DocIdentity, type DocImage, type DocPage, type DocSection, type DocSet } from "./schema.js";

/** Reports a block kind that the union gained and this module never learned. */
function assertNever(value: never): never {
    throw new Error(`Unhandled block kind: ${JSON.stringify(value)}`);
}

/**
 * Renders one block.
 *
 * The switch is exhaustive over `DocBlock` and its `default` arm narrows to
 * `never`, so a new member of the union is a compile error here rather than a
 * block that silently renders as nothing.
 *
 * DEC-05: every class emitted is a stable `dd-` name and public API; renaming
 * one is a breaking change.
 */
export function renderBlock(
    block: DocBlock,
    facts: FactMap,
    where: string,
    sectionHref: SectionHref = anchorHref,
): string {
    /** Renders one authored string of this block, bound to its registry and origin. */
    const text = (raw: string) => inline(raw, facts, where, sectionHref);

    const children = (blocks: DocBlock[]) => blocks.map(child => renderBlock(child, facts, where, sectionHref)).join("");
    switch (block.kind) {
        case "tabs":
            return `<div class="dd-tabs" data-dd-tabs${block.group ? ` data-dd-tab-group="${escapeHtml(block.group)}"` : ""}>` +
                `<p class="dd-tabs-label">${text(block.label)}</p>` +
                block.panes.map(pane => `<div class="dd-tab-pane" data-dd-pane="${escapeHtml(pane.key)}">` +
                    `<p class="dd-tab-label">${text(pane.label)}</p>${children(pane.blocks)}</div>`).join("") + `</div>`;
        case "disclosure":
            return `<details class="dd-disclosure"${block.open ? " open" : ""}>` +
                `<summary>${text(block.summary)}</summary><div class="dd-disclosure-body">${children(block.blocks)}</div></details>`;

        case "code": {
            // Prepared metadata may be stale; it must never replace the source.
            const valid = block.tokens?.map((token) => token.text).join("") === block.code;
            const code = valid ? block.tokens!.map((token) => {
                const escaped = escapeHtml(token.text);
                return token.tone && CODE_TONES.includes(token.tone)
                    ? `<span class="dd-code-token--${token.tone}">${escaped}</span>`
                    : escaped;
            }).join("") : escapeHtml(block.code);
            return figure(
                `<div class="dd-code-language">${escapeHtml(block.language ?? "Code")}</div>` +
                `<pre class="dd-code" tabindex="0"><code>${code}</code></pre>`,
                block.caption, text, "dd-code-block",
            );
        }
        case "math": {
            const display = block.display !== false;
            const valid = block.prepared?.tex === block.tex && block.prepared.display === display;
            // Like inline SVG marks, prepared MathML is trusted build output.
            const equation = valid ? block.prepared!.mathml : escapeHtml(block.tex);
            const label = block.label ? ` role="math" aria-label="${escapeHtml(block.label)}"` : "";
            const tag = display || block.where?.length ? "div" : "span";
            const definitions = block.where?.length
                ? `<dl class="dd-math-where">${block.where.map(({ symbol, text: body }) =>
                    `<dt>${escapeHtml(symbol)}</dt><dd>${text(body)}</dd>`).join("")}</dl>` : "";
            return `<${tag} class="dd-math${display ? " dd-math--display" : ""}">` +
                `<span class="dd-math-equation"${label}>${equation}</span>${definitions}</${tag}>`;
        }
        case "p":
            return `<p class="dd-p">${text(block.text)}</p>`;

        case "heading":
        {
            // The trailing "#" is the heading's own link, for sharing a place in a long page.
            const id = escapeHtml(headingId(block));
            return `<h2 class="dd-heading" id="${id}">${text(block.text)}<a class="dd-heading-link" href="#${id}" aria-label="Link to this section">#</a></h2>`;
        }

        case "list": {
            const tag = block.ordered ? "ol" : "ul";
            const items = block.items.map((i) => `<li>${text(i)}</li>`).join("");
            return `<${tag} class="dd-list">${items}</${tag}>`;
        }

        case "callout":
            return `<div class="dd-callout dd-callout--${block.tone ?? "note"}">${icon(block.tone === "warn" ? "triangle-alert" : "info")}<p><span class="dd-callout-label">${block.tone === "warn" ? "Warning" : "Note"}</span>${text(
                block.text,
            )}</p></div>`;

        case "steps":
            return `<ol class="dd-steps">${block.items
                .map(
                    ({ title, text: body }) =>
                        `<li class="dd-step"><div class="dd-step-body">` +
                        `<p class="dd-step-title">${text(title)}</p>` +
                        `<p class="dd-step-text">${text(body)}</p></div></li>`,
                )
                .join("")}</ol>`;

        case "checklist":
            return `<ul class="dd-checklist">${block.items
                .map(({ text: item, checked = false }) => {
                    const state = checked ? "Complete" : "Not complete";
                    return (
                        `<li class="dd-check${checked ? " is-checked" : ""}">` +
                        `<span class="dd-check-icon" aria-hidden="true">${checked ? icon("check") : ""}</span>` +
                        `<span><span class="dd-visually-hidden">${state}: </span>${text(item)}</span></li>`
                    );
                })
                .join("")}</ul>`;

        case "details": {
            // Closed native details content is not exposed to print by older
            // engines. A plain-text attribute lets the stylesheet provide a
            // print-only fallback without duplicating content on screen.
            // Every tag here is one of ours, so stripping them all is exact.
            const printable = text(block.text).replace(/<[^>]+>/g, "");
            return (
                `<details class="dd-details" data-dd-print="${printable}"${block.open ? " open" : ""}>` +
                `<summary>${text(block.summary)}</summary>` +
                `<div class="dd-details-body"><p>${text(block.text)}</p></div></details>`
            );
        }

        case "cards":
            return `<div class="dd-cards">${block.items
                .map(({ title, text: body, href, label }) => {
                    const tag = href ? "a" : "article";
                    const link = href ? linkTarget(href) : undefined;
                    const url = link?.kind === "section" ? sectionHref(link.id) : href;
                    const target = url ? ` href="${escapeHtml(url)}"` : "";
                    const action = label
                        ? `<span class="dd-card-label">${text(label)}${href ? '<span aria-hidden="true"> &rarr;</span>' : ""}</span>`
                        : "";
                    return (
                        `<${tag} class="dd-card"${target}>` +
                        `<span class="dd-card-title">${text(title)}</span>` +
                        `<span class="dd-card-text">${text(body)}</span>${action}</${tag}>`
                    );
                })
                .join("")}</div>`;

        case "quote":
            return (
                `<figure class="dd-quote"><blockquote${
                    block.cite ? ` cite="${escapeHtml(block.cite)}"` : ""
                }><p>${text(block.text)}</p></blockquote>` +
                (block.attribution
                    ? `<figcaption>${text(block.attribution)}</figcaption>`
                    : "") +
                `</figure>`
            );

        case "metrics":
            return `<dl class="dd-metrics">${block.items
                .map(
                    ({ value, label, detail }) =>
                        `<div class="dd-metric"><dt>${text(label)}</dt>` +
                        `<dd><span class="dd-metric-value">${text(value)}</span>` +
                        (detail ? `<span class="dd-metric-detail">${text(detail)}</span>` : "") +
                        `</dd></div>`,
                )
                .join("")}</dl>`;

        case "compare":
            return `<div class="dd-compare">${(
                [
                    ["before", block.before],
                    ["after", block.after],
                ] as const
            )
                .map(
                    ([side, item]) =>
                        `<article class="dd-compare-item dd-compare-item--${side}">` +
                        `<p class="dd-compare-title">${text(item.title)}</p>` +
                        `<p class="dd-compare-text">${text(item.text)}</p></article>`,
                )
                .join("")}</div>`;

        case "keys":
            return `<div class="dd-keys">${block.rows
                .map(([keys, does]) => (Array.isArray(keys)
                    ? `<kbd class="dd-chord">${keys.map((key) => `<kbd>${text(key)}</kbd>`).join("")}</kbd>`
                    : `<kbd>${text(keys)}</kbd>`) + `<span>${text(does)}</span>`)
                .join("")}</div>`;

        case "table":
            return `<div class="dd-table-scroll"><table class="dd-table"><thead><tr>${block.head
                .map((h) => `<th>${text(h)}</th>`)
                .join("")}</tr></thead><tbody>${block.rows
                .map((row) => `<tr>${row.map((cell) => `<td>${text(cell)}</td>`).join("")}</tr>`)
                .join("")}</tbody></table></div>`;

        case "facts": {
            const title = block.title
                ? `<p class="dd-facts-title">${text(block.title)}</p>`
                : "";
            // A card with a mark or a link gets a head to lay them out side by
            // side; one with neither emits exactly what it always has.
            const mark = block.mark ? renderMark(block.mark, "dd-facts-mark") : "";
            const external = /^https?:\/\//i.test(block.href ?? "");
            const head = block.href
                ? `<a class="dd-facts-head dd-facts-link" href="${escapeHtml(block.href)}"` +
                  (external ? ` target="_blank" rel="noopener"` : "") +
                  `>${mark}${title}<span class="dd-facts-url">${escapeHtml(
                      block.href.replace(/^https?:\/\//i, "").replace(/\/$/, ""),
                  )}${external ? '<span aria-hidden="true"> ↗</span>' : ""}</span></a>`
                : block.mark
                  ? `<div class="dd-facts-head">${mark}${title}</div>`
                  : title;
            const rows = block.rows
                .map(([label, value]) => `<dt>${text(label)}</dt><dd>${text(value)}</dd>`)
                .join("");
            return `<div class="dd-facts">${head}<dl class="dd-facts-rows">${rows}</dl></div>`;
        }

        case "image":
            return imageFigure(block, text, block.wide ? "dd-figure dd-figure--wide" : undefined);

        case "gallery":
            return (
                `<div class="dd-gallery dd-gallery--${block.columns ?? 2}"${
                    block.label
                        ? ` role="group" aria-label="${escapeHtml(block.label)}"`
                        : ""
                }>` +
                block.images
                    .map((image) => imageFigure(image, text, "dd-gallery-item"))
                    .join("") +
                `</div>`
            );

        case "tour":
            // The marks repeat the numbers of the list below them, so they are hidden from assistive technology.
            return `<div class="dd-tour"><div class="dd-tour-picture">` +
                imageFigure({ ...block.image, caption: undefined, href: undefined }, text) +
                block.points.map(({ x, y }, i) =>
                    `<span class="dd-tour-mark" style="left:${x}%;top:${y}%" aria-hidden="true">${i + 1}</span>`).join("") +
                `</div>` +
                (block.image.caption ? `<p class="dd-figcaption">${text(block.image.caption)}</p>` : "") +
                `<ol class="dd-tour-points">${block.points.map(({ title, text: body }) =>
                    `<li><p class="dd-tour-title">${text(title)}</p><p class="dd-tour-text">${text(body)}</p></li>`).join("")}</ol></div>`;

        case "video":
            // `controls` and nothing else: no autoplay, no script, no embed.
            // `preload="metadata"` fetches the duration, not the video.
            return figure(
                `<video class="dd-media" src="${escapeHtml(block.src)}"${
                    block.poster ? ` poster="${escapeHtml(block.poster)}"` : ""
                } controls preload="metadata"></video>`,
                block.caption,
                text,
            );

        default:
            // Reached only if `DocBlock` gains a member this switch does not
            // handle — and then `block` is no longer `never`, so this line
            // fails to compile rather than rendering the block as nothing.
            return assertNever(block);
    }
}

/** How a section is drawn; every field has a working default. */
export interface SectionRenderOptions {
    /**
     * Heading level for this page. A static page passes 1, because there the
     * section is the page. Pages inside a group keep this level: the group is
     * a label above them, not a heading they sit under.
     */
    headingLevel?: 1 | 2 | 3 | 4;
    /**
     * Renders the section's `answer` as a lead paragraph. On by default: it is
     * the sentence a machine quotes, and a claim shown to machines but hidden
     * from people is the drift this project exists to prevent.
     */
    showAnswer?: boolean;
    /**
     * Where a section reference in prose points. Defaults to the section's
     * anchor, `#id`, which is right for the panel; a static build passes each
     * section's own page.
     */
    sectionHref?: SectionHref;
}

/** Renders one page: its heading, its answer and its blocks. */
export function renderPage(
    page: DocPage,
    facts: FactMap,
    options: SectionRenderOptions = {},
): string {
    const { headingLevel = 2, showAnswer = true, sectionHref = anchorHref } = options;
    const where = `section "${page.id}"`;
    const h = `h${headingLevel}`;

    const answer = showAnswer
        ? `<p class="dd-answer">${inline(page.answer, facts, where, sectionHref)}</p>`
        : "";

    const body = page.blocks
        .map((block) => renderBlock(block, facts, where, sectionHref))
        .join("");

    return (
        `<section class="dd-section" id="${escapeHtml(page.id)}">` +
        `<${h} class="dd-section-title">${escapeHtml(page.title)}</${h}>` +
        answer +
        body +
        `</section>`
    );
}

/** Renders a page, or a chapter with its optional overview before its children. */
export function renderSection(
    section: DocSection,
    facts: FactMap,
    options: SectionRenderOptions = {},
): string {
    if (!isGroup(section)) return renderPage(section, facts, options);
    return (
        `<div class="dd-group" data-dd-group-label="${escapeHtml(section.id)}">` +
        `<p class="dd-group-label">${escapeHtml(section.title)}</p>` +
        (section.landing ? renderPage(section.landing, facts, options) : "") +
        section.children.map((child) => renderSection(child, facts, options)).join("") +
        `</div>`
    );
}

/** Renders every section of a document in reading order. */
export function renderBody(docs: DocSet, options: SectionRenderOptions = {}): string {
    return docs.sections
        .map((section) => renderSection(section, docs.facts, options))
        .join("");
}

/**
 * The front page's chapters: a card for each, with its pages. A chapter with a
 * landing, and a page that stands alone, also says what it answers.
 */
export function renderCover(docs: DocSet, options: SectionRenderOptions = {}): string {
    const { sectionHref = anchorHref } = options;
    const link = (page: DocPage, title = page.title) =>
        `<a href="${escapeHtml(sectionHref(page.id))}" data-dd-link="${escapeHtml(page.id)}">${escapeHtml(title)}</a>`;
    const pages = (sections: DocSection[]): string => sections.map((s) =>
        isGroup(s) ? (s.landing ? `<li>${link(s.landing, s.title)}</li>` : "") + pages(s.children) : `<li>${link(s)}</li>`).join("");
    return `<ol class="dd-chapters">${docs.sections.map((section) => {
        const lead = isGroup(section) ? section.landing : section;
        const list = isGroup(section) ? pages(section.children) : "";
        return `<li class="dd-chapter"><h2 class="dd-chapter-title">${lead ? link(lead, section.title) : escapeHtml(section.title)}</h2>` +
            (lead ? `<p class="dd-chapter-text">${inline(lead.answer, docs.facts, `section "${lead.id}"`, sectionHref)}</p>` : "") +
            (list ? `<ul class="dd-chapter-pages">${list}</ul>` : "") + `</li>`;
    }).join("")}</ol>`;
}

/**
 * A brandmark, given either as the URL of an image or as inline SVG.
 *
 * A value that opens with `<` is markup and is emitted unescaped — trusted
 * author input, never user input. Anything else is a URL and becomes an
 * `<img>`, which is the form that needs no stylesheet at all: inline SVG that
 * draws itself with the author's own class names renders wrong on a static
 * page, because that page links dopedocs' stylesheet and not the app's bundle.
 *
 * Decorative in both forms — the card states the name in text beside it — so
 * it is hidden from assistive technology rather than given invented alt text.
 */
export function renderMark(mark: string, className: string): string {
    const markup = mark.trimStart().startsWith("<");
    return (
        `<span class="${className}" aria-hidden="true">` +
        (markup ? mark : `<img src="${escapeHtml(mark)}" alt="">`) +
        `</span>`
    );
}

/** Wraps a picture or a video with its caption, if it has one. */
function figure(
    media: string,
    caption: string | undefined,
    text: (s: string) => string,
    className = "dd-figure",
): string {
    return (
        `<figure class="${className}">${media}` +
        (caption ? `<figcaption class="dd-figcaption">${text(caption)}</figcaption>` : "") +
        `</figure>`
    );
}

/** Renders one responsive image, shared by standalone figures and galleries. */
function imageFigure(
    image: DocImage,
    text: (s: string) => string,
    className?: string,
): string {
    // Dimensions are attributes rather than CSS so the browser reserves space
    // before the file arrives. Source order is preserved for art direction.
    const attrs =
        (image.srcset ? ` srcset="${escapeHtml(image.srcset)}"` : "") +
        (image.sizes ? ` sizes="${escapeHtml(image.sizes)}"` : "") +
        (image.width !== undefined ? ` width="${image.width}"` : "") +
        (image.height !== undefined ? ` height="${image.height}"` : "") +
        ` loading="${image.loading ?? "lazy"}"` +
        (image.fetchPriority ? ` fetchpriority="${image.fetchPriority}"` : "") +
        ` decoding="async"`;
    const img = `<img class="dd-media dd-media--${image.position ?? "center"}${image.drawing ? " dd-media--drawing" : ""}" src="${escapeHtml(
        image.src,
    )}" alt="${escapeHtml(stripLinks(image.alt))}"${attrs}>`;
    const picture = image.sources?.length
        ? `<picture>${image.sources
              .map(
                  (source) =>
                      `<source srcset="${escapeHtml(source.srcset)}"` +
                      (source.media ? ` media="${escapeHtml(source.media)}"` : "") +
                      (source.type ? ` type="${escapeHtml(source.type)}"` : "") +
                      `>`,
              )
              .join("")}${img}</picture>`
        : img;
    const linked = image.href
        ? `<a class="dd-media-link" href="${escapeHtml(image.href)}">${picture}</a>`
        : picture;
    return figure(linked, image.caption, text, className);
}

/**
 * Renders the release card: which product, which version, made by whom.
 *
 * Every text field is escaped. A `mark` is not, when it is inline SVG — see
 * the warning on `DocIdentity.mark`.
 */
export function renderIdentity(identity: DocIdentity): string {
    const meta = [
        identity.version ? `<span>Version ${escapeHtml(identity.version)}</span>` : "",
        identity.channel ? `<span>${escapeHtml(identity.channel)}</span>` : "",
        identity.maker
            ? identity.maker.href
                ? `<a class="dd-identity-maker" href="${escapeHtml(identity.maker.href)}" data-dd-link="${escapeHtml(
                      identity.maker.href.replace(/^#/, ""),
                  )}">by ${escapeHtml(identity.maker.name)}</a>`
                : `<span>by ${escapeHtml(identity.maker.name)}</span>`
            : "",
    ].filter(Boolean);

    return (
        `<section class="dd-identity">` +
        (identity.mark ? renderMark(identity.mark, "dd-identity-mark") : "") +
        `<div class="dd-identity-text">` +
        `<p class="dd-identity-name">${escapeHtml(identity.name)}</p>` +
        // Separators are joined between present fields only, so an absent
        // version never leaves a dangling dot.
        (meta.length
            ? `<p class="dd-identity-meta">${meta.join(
                  '<span class="dd-identity-dot">·</span>',
              )}</p>`
            : "") +
        `</div></section>`
    );
}

/** Renders the document's identity, title and lead, above the sections. */
export function renderLead(docs: DocSet, options: SectionRenderOptions = {}): string {
    return (
        (docs.identity ? renderIdentity(docs.identity) : "") +
        `<header class="dd-header">` +
        `<h1 class="dd-title">${escapeHtml(docs.title)}</h1>` +
        `<p class="dd-lead">${inline(
            docs.lead,
            docs.facts,
            "the document lead",
            options.sectionHref,
        )}</p>` +
        `</header>`
    );
}
