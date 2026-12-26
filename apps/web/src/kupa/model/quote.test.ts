import { splitQuote, withQuote } from "@t3tools/shared/groupQuote";
import { describe, expect, it } from "vite-plus/test";

import { quotedSource, withoutQuoteId, withUncheckedQuote } from "./quote";

describe("quotes", () => {
  it("come back out of the stored message with the text that answers them", () => {
    const quote = {
      itemId: "local:thread-1:message:a（b）%2F c",
      author: "Claude 前端",
      text: "第一行\n\n> 里面还有引用\n- 列表",
    };
    expect(splitQuote(withQuote(quote, "同意\n> 这行是我自己写的"))).toEqual({
      quote,
      text: "同意\n> 这行是我自己写的",
    });
  });

  it("read the same once marked as one the server cannot check", () => {
    const sent = withQuote({ itemId: "a:b", author: "Codex", text: "计划" }, "照做");
    expect(withoutQuoteId(sent)).toBe("> 引用 Codex\n> 计划\n\n照做");
    const unchecked = withUncheckedQuote(sent);
    expect(unchecked.startsWith("> 引用 ")).toBe(false);
    expect(splitQuote(unchecked)).toEqual(splitQuote(sent));
  });

  it("use the stored words behind a selection, which the server compares with the original", () => {
    const source = "# 结论\n\n1. **先** 改 [接口](https://a.b/c)\n2. 再改 `page.tsx`\n\n结束";
    expect(quotedSource(source, "再改 page.tsx")).toBe("2. 再改 `page.tsx`");
    expect(quotedSource(source, "先 改 接口\n再改 page")).toBe(
      "1. **先** 改 [接口](https://a.b/c)\n2. 再改 `page.tsx`",
    );
    expect(quotedSource(source, "屏幕上才有的字")).toBe(source);
  });

  it("leave ordinary Markdown quotes alone", () => {
    const text = "> 引用 别人的话\n\n正文";
    expect(splitQuote(text)).toEqual({ quote: null, text });
  });
});
