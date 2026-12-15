import { expect, test } from "vitest";
import { buildStatic, defineProjectGuide } from "./index.js";

const project = {
    id: "harbor", title: "Harbor", purpose: "Keep the ferry running.", people: "Dispatch",
    status: "Pilot", current: "One ferry runs.", next: "Check the tide.",
    success: "Both ferries run.", records: ["OPS-1"],
};
const guide = {
    title: "Fleet", lead: "Daily operations", reviewed: "2026-11-01",
    entity: { name: "Fleet", url: "https://example.org", notToBeConfusedWith: [] },
    projects: [project, { ...project, id: "dock", title: "Dock", related: ["harbor"] }],
};

test("readers can get from the directory to a project and its dependency under a custom base", () => {
    const site = buildStatic(defineProjectGuide(guide), { basePath: "ops", search: true });
    expect(site["ops/projects/index.html"]).toContain('class="dd-card" href="/ops/dock/"');
    const page = site["ops/dock/index.html"];
    expect(page).toContain('class="dd-card" href="/ops/harbor/"');
    for (const value of ["Dispatch", "Check the tide.", "OPS-1", "Both ferries run."])
        expect(page).toContain(value);
});

test("a stale relationship cannot silently disappear from a brief", () => {
    expect(() => defineProjectGuide({ ...guide, projects: [guide.projects[1]!] })).toThrow(/harbor/);
});
