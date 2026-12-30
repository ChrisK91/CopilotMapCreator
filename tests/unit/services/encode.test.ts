// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { createStop, emptyProject, MAX_IMAGE_LENGTH, readProject, serializeProject } from "../../../src/model/project";
import { encode, PHOTO_SIDE, PICTURE_SIDE } from "../../../src/services/encode";

/** Bytes per pixel at full quality: how much detail the picture has. */
let detail = 0.1;
let webp = true;
let drawn: string[] = [];
const source = (width: number, height: number) => ({ width, height }) as ImageBitmap;
const sizes: number[] = [];

beforeEach(() => {
  detail = 0.1; webp = true; drawn = []; sizes.length = 0;
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: () => drawn.push("picture"), fillRect(this: CanvasRenderingContext2D) { drawn.push(`${this.globalCompositeOperation} ${this.fillStyle}`); } })) as never;
  // As browsers do: one that can't write a type hands back a PNG, which has no quality.
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement, type = "image/png", quality = 1) {
    const real = type === "image/webp" && !webp ? "image/png" : type;
    sizes.push(Math.max(this.width, this.height));
    return `data:${real};base64,${"A".repeat(Math.round(this.width * this.height * detail * (real === "image/png" ? 10 : quality)))}`;
  });
});

it("photos keep 1200 px, small ones their size, and pictures 256 px", () => {
  encode(source(4000, 3000), PHOTO_SIDE); encode(source(300, 800), PHOTO_SIDE); encode(source(4000, 3000), PICTURE_SIDE);
  expect(sizes).toEqual([1200, 800, 256]);
});

it("a browser without WebP writes photos as JPEG on white, and pictures as PNG with their transparency", () => {
  webp = false;
  expect(encode(source(2000, 1500), PHOTO_SIDE)).toMatch(/^data:image\/jpeg/);
  expect(drawn).toEqual(["picture", "destination-over #ffffff"]);
  drawn = [];
  expect(encode(source(2000, 1500), PICTURE_SIDE)).toMatch(/^data:image\/png/);
  expect(drawn).toEqual(["picture"]);
});

it("a picture full of detail loses quality, then size, until a project takes it", () => {
  for (const [noise, writes] of [[0.33, true], [2, true], [2, false], [50, true]] as const) {
    detail = noise; webp = writes;
    const photo = encode(source(3000, 3000), PHOTO_SIDE);
    expect(photo.length).toBeLessThan(MAX_IMAGE_LENGTH);
    const project = emptyProject();
    project.stops = [{ ...createStop("A", 1, 1), photos: [photo] }];
    project.teams[0].stopIds = [project.stops[0].id];
    expect(readProject(JSON.parse(JSON.stringify(serializeProject(project)))).stops[0].photos).toEqual([photo]);
  }
  detail = 0.33; sizes.length = 0; webp = true;
  encode(source(3000, 3000), PHOTO_SIDE);
  expect(new Set(sizes), "less quality is enough here").toEqual(new Set([1200]));
  expect(sizes.length).toBeGreaterThan(1);
  expect(encode(source(3000, 3000), PHOTO_SIDE, 60_000).length).toBeLessThan(60_000);
});
