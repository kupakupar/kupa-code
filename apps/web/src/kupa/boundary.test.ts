import { describe, expect, it } from "vite-plus/test";

const sources = import.meta.glob<string>("./**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Upstream state, commands and connections. Only `gateway` may read or send through them. */
const UPSTREAM_STATE =
  /from "(@t3tools\/client-runtime[^"]*|~\/(?:state|rpc|connection|session-logic|rightPanelStore|previewStateStore)(?:\/[^"]*)?)"/g;

/** Files written before the gateway existed. This list only gets shorter. */
const NOT_MOVED_YET: ReadonlyArray<string> = [
  "./chat/GroupInviteDialog.tsx",
  "./chat/GroupMemberFields.tsx",
  "./chat/GroupMemberSettings.tsx",
  "./design/Avatar.tsx",
  "./preview/MemberPreviewPanel.tsx",
  "./shell/ChatIdentity.tsx",
  "./shell/ConversationPanel.tsx",
  "./shell/NavRail.tsx",
];

describe("module boundaries", () => {
  it("reach upstream state only through the gateway", () => {
    const direct = Object.entries(sources)
      .filter(([path]) => !path.startsWith("./gateway/") && !path.includes(".test."))
      .filter(([, source]) => source.match(UPSTREAM_STATE) !== null)
      .map(([path]) => path);
    expect(direct.toSorted()).toEqual(NOT_MOVED_YET.toSorted());
  });

  it("keep the model free of React and the screens", () => {
    const impure = Object.entries(sources)
      .filter(([path]) => path.startsWith("./model/") && !path.includes(".test."))
      .filter(([, source]) =>
        /from "(react|gt-react|~\/components[^"]*|\.\.\/chat[^"]*)"/.test(source),
      );
    expect(impure.map(([path]) => path)).toEqual([]);
  });

  it("find rows by comparing ids, because a selector never matches the NUL inside them", () => {
    const selecting = Object.entries(sources)
      .filter(([path]) => !path.includes(".test."))
      .filter(([, source]) => source.includes("CSS.escape("));
    expect(selecting.map(([path]) => path)).toEqual([]);
  });
});
