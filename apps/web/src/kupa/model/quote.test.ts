import { describe, expect, it } from "vite-plus/test";

import { splitQuote, withQuote } from "./quote";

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

  it("leave ordinary Markdown quotes alone", () => {
    const text = "> 引用 别人的话\n\n正文";
    expect(splitQuote(text)).toEqual({ quote: null, text });
  });
});
