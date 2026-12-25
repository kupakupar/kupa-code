import { describe, expect, it } from "vite-plus/test";

import { applyTranslation, needsTranslation, openingOf, planTranslation } from "./translation";

const render = (
  source: string,
  answers: Readonly<Record<string, string | null>>,
  view: "translated" | "both" = "translated",
) =>
  applyTranslation(
    planTranslation(source),
    (request) => (request in answers ? answers[request] : undefined),
    view,
  );

describe("planTranslation", () => {
  it("sends whole sentences with code, paths, commands, names and links taken out", () => {
    const source =
      "Check whether `runSession` in src/app/run.ts calls Codex, then read [the guide](https://example.com/a) and run git push origin.";
    expect(planTranslation(source).requests).toEqual([
      "Check whether ⟦a⟧ in ⟦b⟧ invokes ⟦c⟧, then read ⟦d⟧ and run ⟦e⟧.",
    ]);
  });

  it("leaves code blocks, quotes, commands, diagnostics and Chinese alone", () => {
    const source = [
      "```ts\nconst answer = 1;\n```",
      "> The user wrote this.",
      "npm install left-pad",
      "TypeError: the file does not exist",
      "这里 has a few English words",
    ].join("\n\n");
    expect(planTranslation(source).requests).toEqual([]);
  });

  it("asks in plain words, so that a ban still reads as one and a call is not a name", () => {
    expect(planTranslation("You must NOT delete it: `run()` calls `stop()`.").requests).toEqual([
      "You must not delete it: ⟦a⟧ invokes ⟦b⟧.",
    ]);
  });
});

describe("applyTranslation", () => {
  it("keeps headings, lists, tables, emphasis and code where they were", () => {
    const source =
      "## Next steps\n\n1. **Run** `vp test` again.\n2. Stop.\n\n| File | State |\n| --- | --- |\n| `a.ts` | Done |\n";
    expect(
      render(source, {
        "Next steps": "后续步骤",
        "＊Run＊ ⟦a⟧ again.": "再次 ＊运行＊⟦a⟧。",
        "Stop.": "停止。",
        File: "文件",
        State: "状态",
        Done: "完成",
      }).text,
    ).toBe(
      "## 后续步骤\n\n1. 再次**运行**`vp test`。\n2. 停止。\n\n| 文件 | 状态 |\n| --- | --- |\n| `a.ts` | 完成 |\n",
    );
  });

  it("shows the original where code or emphasis was lost, doubled or refused", () => {
    const source = "Open `a.ts` now.\n\nClose `b.ts` now.\n\nDo **it** now.\n\nThanks.";
    const result = render(source, {
      "Open ⟦a⟧ now.": "现在打开。",
      "Close ⟦a⟧ now.": "⟦a⟧关闭⟦a⟧。",
      "Do ＊it＊ now.": "现在就做。",
      "Thanks.": null,
    });
    expect(result).toEqual({ text: source, waiting: 0, translated: 0 });
  });

  it("names technical terms the way developers do, and leaves them alone in the original", () => {
    const source = "The thread `a` has a bug. It MUST be fixed.\nThen stop.";
    expect(
      render(source, {
        "The ⟦a⟧ ⟦b⟧ has a ⟦c⟧. It must be fixed.": "这个⟦a⟧⟦b⟧有一个⟦c⟧。必须修复。",
      }).text,
    ).toBe("这个线程 `a` 有一个 bug。必须修复。\nThen stop.");
    expect(render(source, { "Then stop.": "然后停止。" }).text).toBe(
      "The thread `a` has a bug. It MUST be fixed.\n然后停止。",
    );
  });

  it("never lets a translation become Markdown of its own", () => {
    expect(render("Look here.", { "Look here.": "看 *这里* [x](y) <b>" }).text).toBe(
      "看 \\*这里\\* \\[x\\](y) \\<b\\>",
    );
  });

  it("pairs each block with its original for comparison, and counts what is still awaited", () => {
    expect(render("First.\n\n- One\n- Two", { "First.": "第一。", One: "一" }, "both")).toEqual({
      text: "> First.\n\n第一。\n\n> - One\n> - Two\n\n- 一\n- Two",
      waiting: 1,
      translated: 2,
    });
  });
});

it("tells English apart from Chinese that names things", () => {
  expect(needsTranslation("The user said “修复问题”, so I will look at the tests.")).toBe(true);
  expect(needsTranslation("先看 useThread 和 Codex 的 session 状态。")).toBe(false);
  expect(needsTranslation("```\nonly code here\n```")).toBe(false);
});

it("waits for a whole opening line before naming a thought by it", () => {
  expect(openingOf("**Reading the tests**", true)).toBeNull();
  expect(openingOf("**Reading the tests**\n\nThen", true)).toBe("**Reading the tests**");
  expect(openingOf("I will look at a.ts first. Then", true)).toBe("I will look at a.ts first.");
});
