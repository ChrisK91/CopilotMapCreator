/// <reference types="vite/client" />

// exifr's small bundle (JPEG and HEIC) has the same API as the full one.
declare module "exifr/dist/lite.esm.mjs" {
  import exifr from "exifr";
  export default exifr;
}
