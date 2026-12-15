import { defineDocs, type DocBlock, type DocSet } from "./schema.js";

/** One snapshot of a project. Keep id stable when its display name changes. */
export interface ProjectBrief {
    id: string;
    title: string;
    purpose: string;
    people: string;
    status: string;
    current: string;
    next: string;
    success: string;
    /** Source notes or tracker references. */
    records: string[];
    /** Other project ids in this guide. */
    related?: string[];
}

export interface ProjectGuide extends Pick<DocSet, "entity" | "title" | "lead"> {
    reviewed: string;
    projects: ProjectBrief[];
}

/** Build an ordinary DocSet for the panel, static site or integrations.
 * The directory uses the reserved slug "projects". Cards retain author order.
 */
export function defineProjectGuide({ projects, reviewed, ...site }: ProjectGuide): DocSet {
    if (!projects.length) throw new Error("Add at least one project");
    const byId = new Map<string, ProjectBrief>();
    for (const project of projects) {
        if (project.id === "projects" || byId.has(project.id))
            throw new Error("Reserved or duplicate project id " + project.id);
        byId.set(project.id, project);
    }
    function card(id: string) {
        const project = byId.get(id);
        if (!project) throw new Error("Unknown related project " + id);
        return { title: project.title, text: project.purpose, label: project.status, href: "section:" + id };
    }

    const paragraph = (text: string): DocBlock => ({ kind: "p", text });
    return defineDocs({
        ...site,
        facts: {},
        sections: [
            {
                id: "projects", title: "Project directory", question: "Where should I start?",
                answer: "Choose a project to see its status, next step and source notes.",
                blocks: [
                    paragraph("Reviewed " + reviewed),
                    { kind: "cards", items: projects.map(p => card(p.id)) },
                ],
            },
            ...projects.map(p => {
                const heading = (text: string): DocBlock => ({
                    kind: "heading", text, id: p.id + "-" + text.toLowerCase().replaceAll(" ", "-"),
                });
                const blocks: DocBlock[] = [
                    { kind: "facts", rows: [["Status", p.status], ["People", p.people], ["Reviewed", reviewed]] },
                    heading("Where things stand"), paragraph(p.current),
                    heading("Next step"), paragraph(p.next),
                    heading("How to check"), paragraph(p.success),
                ];
                if (p.records.length) blocks.push(heading("Source notes"), { kind: "list", items: p.records });
                if (p.related?.length) blocks.push(heading("Related projects"), { kind: "cards", items: p.related.map(card) });
                return {
                    id: p.id, title: p.title, question: "What is the goal of " + p.title + "?",
                    answer: p.purpose, keywords: [p.people, p.status, ...p.records], blocks,
                };
            }),
        ],
    });
}
