import type { RunPageBlocked, RunPageStatus } from "@t3tools/contracts";
import { fileBasename } from "@t3tools/shared/path";
import { T, useGT, Var } from "gt-react";
import {
  CircleAlertIcon,
  FolderOpenIcon,
  GlobeIcon,
  PlayIcon,
  RotateCwIcon,
  ShieldIcon,
  SquareIcon,
  WifiOffIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { readLocalApi } from "~/localApi";

import {
  canRunPageOnline,
  rememberRunning,
  type RunnablePage,
  useRunningPage,
} from "../gateway/runPage";

/**
 * A page with its scripts on, in a process of its own: no app, no accounts, no other files, and no
 * internet until the user allows it for this run, which takes a network without a proxy or VPN.
 */
export function RunPage({
  page,
  revision,
  onStop,
}: {
  page: RunnablePage;
  /** Changes when the file does, so a running page can say it is out of date. */
  revision: string;
  onStop: () => void;
}) {
  const [run, setRun] = useState({ count: 0, network: false, revision });
  return (
    <Running
      key={run.count}
      page={page}
      network={run.network}
      isOutdated={run.revision !== revision}
      onRestart={(network) => setRun({ count: run.count + 1, network, revision })}
      onStop={() => {
        rememberRunning(page.id, false);
        onStop();
      }}
    />
  );
}

function Running({
  page,
  network,
  isOutdated,
  onRestart,
  onStop,
}: {
  page: RunnablePage;
  network: boolean;
  isOutdated: boolean;
  onRestart: (network: boolean) => void;
  onStop: () => void;
}) {
  const running = useRunningPage(page, network);
  const [internet, setInternet] = useState({ isAsking: false, isChecking: false, isOpen: false });
  const askForInternet = async () => {
    setInternet((state) => ({ ...state, isChecking: true }));
    const isOpen = await canRunPageOnline();
    setInternet({ isAsking: true, isChecking: false, isOpen });
  };
  const report = running.status === "open" ? running.report : null;
  const isStopped = report?.state === "stopped";
  const folder = running.status === "open" ? running.opened.folder : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-run-page={report?.state ?? running.status}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-b px-3 py-1.5 text-xs">
        <span className="mr-auto min-w-0 py-0.5 text-muted-foreground" role="status">
          {running.status === "opening" ? (
            <T>Opening the page…</T>
          ) : running.status === "failed" || isStopped ? (
            <T>Not running</T>
          ) : report?.state === "stuck" ? (
            <span className="text-warning-foreground">
              <T>The page is not responding. It is stopped after a minute.</T>
            </span>
          ) : report?.isCutOff ? (
            <span className="text-warning-foreground">
              <T>
                Internet paused: a proxy or VPN cannot be ruled out. It resumes once that is
                certain.
              </T>
            </span>
          ) : isOutdated ? (
            <T>The file has changed since this page started.</T>
          ) : network ? (
            <T>Running on its own, with internet access</T>
          ) : (
            <T>Running on its own, offline</T>
          )}
        </span>
        {running.status === "open" && !isStopped ? <Readable folder={folder} /> : null}
        {report === null ? null : (
          <>
            <Errors errors={report.errors} />
            <Blocked blocked={report.blocked} isAlone={folder === null} />
          </>
        )}
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={internet.isChecking}
          onClick={() => (network ? onRestart(false) : void askForInternet())}
        >
          {network ? <WifiOffIcon /> : <GlobeIcon />}
          {network ? <T>Go offline</T> : <T>Allow internet</T>}
        </Button>
        <Button
          size="xs"
          variant={isOutdated && !isStopped ? "outline" : "ghost-muted"}
          onClick={() => onRestart(network)}
        >
          <RotateCwIcon />
          <T>Restart</T>
        </Button>
        <Button size="xs" variant="outline" onClick={onStop}>
          <SquareIcon />
          <T>Stop</T>
        </Button>
      </div>
      {running.status === "opening" ? (
        <Notice>
          <Spinner size="lg" />
        </Notice>
      ) : running.status === "failed" ? (
        <Notice>
          {running.reason === "missing" ? (
            <T>The file is no longer there.</T>
          ) : running.reason === "proxied" ? (
            <T>
              Pages may not use the internet while a proxy or VPN is on, or when Kupa Code cannot
              rule one out. Go offline to run this page.
            </T>
          ) : running.reason === "unreadable" ? (
            <T>The file could not be read. Restart to try again.</T>
          ) : (
            <T>This page cannot be run from where it is stored.</T>
          )}
        </Notice>
      ) : isStopped ? (
        <Notice>
          <StopReason reason={report.reason} />
        </Notice>
      ) : (
        <div className="relative min-h-0 flex-1 bg-white">
          <webview
            key={running.opened.id}
            // Lets a new window reach the desktop app, which refuses it and says so. Without this it
            // vanishes. React drops boolean values for attributes it does not know.
            {...({ allowpopups: "true" } as unknown as { readonly allowpopups?: boolean })}
            src={running.opened.url}
            partition={running.opened.partition}
            aria-label={page.name}
            className="absolute inset-0 flex size-full"
          />
        </div>
      )}
      <AlertDialog
        open={internet.isAsking}
        onOpenChange={(isAsking) => setInternet((state) => ({ ...state, isAsking }))}
      >
        <AlertDialogPopup>
          {internet.isOpen ? (
            <InternetConsent folder={folder} onAllow={() => onRestart(true)} />
          ) : (
            <InternetRefusal
              isChecking={internet.isChecking}
              onCheckAgain={() => void askForInternet()}
            />
          )}
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function InternetConsent({ folder, onAllow }: { folder: string | null; onAllow: () => void }) {
  const gt = useGT();
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          <T>Let this page use the internet?</T>
        </AlertDialogTitle>
        <AlertDialogDescription>
          {folder === null ? (
            <T>
              Its scripts could send out anything on the page. The page restarts, and the permission
              ends with this run.
            </T>
          ) : (
            <T>
              Its scripts could send out anything they can read, which includes the web files in{" "}
              <Var>
                <code className="font-medium break-all">{folder}</code>
              </Var>
              . The page restarts, and the permission ends with this run.
            </T>
          )}{" "}
          <T>
            Addresses that belong to this computer or its local network are blocked. The page is
            stopped if a proxy or VPN is turned on.
          </T>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogClose render={<Button variant="outline" />}>
          <T>Cancel</T>
        </AlertDialogClose>
        <Button aria-label={gt`Allow internet access for this run`} onClick={onAllow}>
          <T>Allow for this run</T>
        </Button>
      </AlertDialogFooter>
    </>
  );
}

function InternetRefusal({
  isChecking,
  onCheckAgain,
}: {
  isChecking: boolean;
  onCheckAgain: () => void;
}) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          <T>This page has to stay offline</T>
        </AlertDialogTitle>
        <AlertDialogDescription>
          <T>
            Kupa Code found a proxy or VPN, or could not rule one out. It cannot see where a site
            finally leads then, so no page may use the internet. Turn the proxy or VPN off and check
            again. In the Windows proxy settings, automatic detection and the setup script have to
            be off too. Everything on the page that works offline keeps working.
          </T>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <Button variant="outline" disabled={isChecking} onClick={onCheckAgain}>
          <T>Check again</T>
        </Button>
        <AlertDialogClose render={<Button />}>
          <T>Stay offline</T>
        </AlertDialogClose>
      </AlertDialogFooter>
    </>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

function StopReason({ reason }: { reason: RunPageStatus["reason"] }) {
  switch (reason) {
    case "memory":
      return <T>Stopped: the page used too much memory.</T>;
    case "stuck":
      return <T>Stopped: the page did not respond for a minute.</T>;
    case "crashed":
      return <T>Stopped: the page crashed.</T>;
    case "proxied":
      return <T>Stopped: a proxy or VPN was turned on. Go offline to keep using the page.</T>;
    case "closed":
    case null:
      return <T>Stopped: another page was started.</T>;
  }
}

/** Says up front what the scripts can see, not only when the page asks for the internet. */
function Readable({ folder }: { folder: string | null }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button size="xs" variant="ghost-muted" />}>
        <FolderOpenIcon />
        {folder === null ? (
          <T>Can read: this page only</T>
        ) : (
          <span className="max-w-48 truncate">
            <T>
              Can read: <Var>{fileBasename(folder)}</Var>
            </T>
          </span>
        )}
      </PopoverTrigger>
      <PopoverPopup width="lg" align="end">
        <PopoverTitle>
          <T>What the page can read</T>
        </PopoverTitle>
        {folder === null ? (
          <p className="mt-2 text-xs text-muted-foreground">
            <LoadsAlone />
          </p>
        ) : (
          <>
            <code className="mt-2 block text-xs break-all">{folder}</code>
            <p className="mt-2 text-xs text-muted-foreground">
              <T>
                Web files here and in the folders inside, such as styles, images and data. Hidden
                files, files named like passwords or keys, and other kinds of files stay closed.
              </T>
            </p>
          </>
        )}
      </PopoverPopup>
    </Popover>
  );
}

function LoadsAlone() {
  return (
    <T>
      Only the page itself may load from where it is stored. To load the files beside it, run it
      from a project folder.
    </T>
  );
}

function Errors({ errors }: { errors: RunPageStatus["errors"] }) {
  if (errors.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger render={<Button size="xs" variant="ghost-warning" />}>
        <CircleAlertIcon />
        <T>
          Errors: <Var>{errors.length}</Var>
        </T>
      </PopoverTrigger>
      <PopoverPopup width="lg" align="end">
        <div className="flex items-center justify-between gap-3">
          <PopoverTitle>
            <T>Errors from the page</T>
          </PopoverTitle>
          <Button
            size="xs"
            variant="outline"
            onClick={() => void writeTextToClipboard(errors.join("\n"))}
          >
            <T>Copy all</T>
          </Button>
        </div>
        <ul className="mt-2 max-h-64 space-y-1.5 overflow-y-auto font-mono text-xs">
          {errors.map((error, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the list only grows, and a page may repeat an error
            <li key={index} className="break-words whitespace-pre-wrap">
              {error}
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}

function BlockedKind({ kind }: { kind: RunPageBlocked["kind"] }) {
  switch (kind) {
    case "network":
      return <T>Internet request</T>;
    case "navigation":
      return <T>Leaving the page</T>;
    case "popup":
      return <T>New window</T>;
    case "download":
      return <T>Download</T>;
    case "permission":
      return <T>Permission</T>;
    case "file":
      return <T>File it may not read</T>;
    case "missing":
      return <T>File not found</T>;
  }
}

function Blocked({
  blocked,
  isAlone,
}: {
  blocked: RunPageStatus["blocked"];
  /** Only the page itself may load, and nothing beside it. */
  isAlone: boolean;
}) {
  if (blocked.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger render={<Button size="xs" variant="ghost-muted" />}>
        <ShieldIcon />
        <T>
          Blocked: <Var>{blocked.length}</Var>
        </T>
      </PopoverTrigger>
      <PopoverPopup width="lg" align="end">
        <PopoverTitle>
          <T>What the page could not do</T>
        </PopoverTitle>
        {isAlone && blocked.some(({ kind }) => kind === "file") ? (
          <p className="mt-2 text-xs text-muted-foreground">
            <LoadsAlone />
          </p>
        ) : null}
        <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto text-xs">
          {blocked.map(({ kind, target }) => (
            <li key={`${kind}:${target}`}>
              <span className="text-muted-foreground">
                <BlockedKind kind={kind} />
              </span>
              <span className="block font-mono break-all">{target}</span>
              {(kind === "popup" || kind === "navigation") && /^https?:/i.test(target) ? (
                <Button
                  size="micro"
                  variant="outline"
                  onClick={() => void readLocalApi()?.shell.openExternal(target)}
                >
                  <T>Open in browser</T>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}

export function RunPageButton({ page, onRun }: { page: RunnablePage; onRun: () => void }) {
  return (
    <Button
      size="xs"
      variant="outline"
      onClick={() => {
        rememberRunning(page.id, true);
        onRun();
      }}
    >
      <PlayIcon />
      <T>Run page</T>
    </Button>
  );
}
