import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

/** A link that writes a prompt. It opens as an unsent draft here instead of leaving the app. */
export function MarkdownPromptLink(props: {
  readonly href: string;
  readonly appPath: string;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const router = useRouter();
  return (
    <a
      href={props.href}
      className={props.className}
      onClick={(event) => {
        event.preventDefault();
        // router.navigate would reserialize the prompt query before history keeps it.
        router.history.push(props.appPath);
      }}
    >
      {props.children}
    </a>
  );
}
