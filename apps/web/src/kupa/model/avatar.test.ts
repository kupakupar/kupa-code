import { describe, expect, it } from "vite-plus/test";

import { cropSquare, INITIAL_CROP } from "./avatar";

describe("cropSquare", () => {
  const portrait = { width: 300, height: 600 };

  it("starts on the largest centered square", () => {
    expect(cropSquare(portrait, INITIAL_CROP)).toEqual({ left: 0, top: 150, side: 300 });
  });

  it("stays inside the picture however far it is dragged or zoomed", () => {
    expect(cropSquare(portrait, { centerX: -4, centerY: 9, zoom: 2 })).toEqual({
      left: 0,
      top: 450,
      side: 150,
    });
    expect(cropSquare(portrait, { centerX: 0.5, centerY: 0.5, zoom: 0.1 }).side).toBe(300);
  });
});
