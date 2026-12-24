import {
  HTML_RENDER_BOOTSTRAP_SCRIPT,
  HTML_RENDER_ESCAPE_SCRIPT,
} from "@t3tools/shared/htmlRender";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";

const htmlPreviewPolicy = (bridgeHashes: ReadonlyArray<string> = []) =>
  [
    bridgeHashes.length ? "sandbox allow-scripts" : "sandbox",
    "default-src 'none'",
    bridgeHashes.length
      ? `script-src ${bridgeHashes.join(" ")}; script-src-attr 'none'`
      : "script-src 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "media-src 'self'",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
export const HTML_CONTENT_SECURITY_POLICY = htmlPreviewPolicy();

// Only compute hashes of the two scripts bundled with this build, never of bytes from a page.
export const renderBridgePolicy = Effect.fn("renderBridgePolicy")(function* (fullscreen: boolean) {
  const digest = yield* Digest.Digest;
  const hashes: string[] = [];
  for (const tag of fullscreen
    ? [HTML_RENDER_BOOTSTRAP_SCRIPT, HTML_RENDER_ESCAPE_SCRIPT]
    : [HTML_RENDER_BOOTSTRAP_SCRIPT]) {
    const script = tag.slice("<script>".length, -"</script>".length);
    const hash = yield* digest.digest(Digest.sha256, new TextEncoder().encode(script));
    hashes.push(`'sha256-${Buffer.from(hash).toString("base64")}'`);
  }
  return htmlPreviewPolicy(hashes);
});
