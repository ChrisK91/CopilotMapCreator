// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { emptyProject, createStop, serializeProject } from "../../../src/model/project";
import { store } from "../../../src/model/store";
import { setupFiles } from "../../../src/controller/files";

const status = () => document.querySelector("#status")!.textContent ?? "";

describe("project files", () => {
  it("over 5 MB open again; the app says so when it saves one it couldn't open", async () => {
    document.body.innerHTML = `<input id="project-file"><button id="save-project"></button><button id="open-project"></button><button id="new-project"></button><button id="share-project"></button><button id="share-item"></button><div id="status"></div>`;
    setupFiles();
    const photo = `data:image/jpeg;base64,${"A".repeat(390_000)}`;
    const project = emptyProject();
    for (let i = 0; i < 5; i += 1) {
      project.stops.push({ ...createStop(`S${i}`, i, i), photos: Array(6).fill(photo) });
      project.teams[0].stopIds.push(project.stops[i].id);
    }
    const text = JSON.stringify(serializeProject(project));
    expect(text.length).toBeGreaterThan(5 * 1024 * 1024);
    const input = document.querySelector<HTMLInputElement>("#project-file")!;
    const open = async (file: { name: string; size: number }) => {
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new Event("change"));
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    await open(new File([text], "big.json"));
    expect(status()).toBe("Opened big.json.");
    expect(store.project.stops.map((stop) => stop.photos.length)).toEqual([6, 6, 6, 6, 6]);
    const huge = { name: "huge.json", size: 51 * 1024 * 1024 };
    await open(huge);
    expect(status()).toContain("up to 50 MB");

    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {}); // no download
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    const save = document.querySelector<HTMLButtonElement>("#save-project")!;
    save.click();
    expect(status()).toContain("Open it again any time");
    vi.stubGlobal("File", function () { return huge; });
    save.click();
    expect(status()).toContain("at 51 MB it is too big to open here again");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a trip with more pictures than a link holds goes straight to a file, without trying the link", async () => {
    const project = emptyProject();
    project.stops = [{ ...createStop("A", 1, 1), photos: [`data:image/webp;base64,${"A".repeat(30_000)}`] }];
    project.teams[0].stopIds = [project.stops[0].id];
    store.project = project;
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    const compress = vi.fn(function () { throw new Error("not needed"); });
    vi.stubGlobal("CompressionStream", compress);
    document.querySelector<HTMLButtonElement>("#share-project")!.click();
    await vi.waitFor(() => expect(status()).toContain("too big for a link"));
    expect(click).toHaveBeenCalled();
    expect(compress).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});
