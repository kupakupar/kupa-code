import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useRightPanelStore } from "~/rightPanelStore";
import {
  useProjects,
  useQuietThreadProjection,
  useQuietThreadShell,
  useServerConfigs,
} from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { isThreadRunning } from "../model/rooms";
import { type RuleGroup, ruleGroups } from "../model/rules";
import { useFailureToast } from "./useFailureToast";

export interface ThreadRules {
  /** `outdated` is a server from before rules could be read; `failed` can be tried again. */
  readonly state: "loading" | "outdated" | "failed" | "available" | "partial" | "unavailable";
  readonly groups: ReadonlyArray<RuleGroup>;
  readonly refresh: () => void;
  readonly open: (path: string) => void;
  /** Ends the idle session, so that the next message opens one that reads the files again. */
  readonly restart: (() => void) | null;
}

/** The rule files the thread's agent looks for, and what its session said it loaded. Only read. */
export function useThreadRules(threadRef: ScopedThreadRef): ThreadRules {
  const gt = useGT();
  const report = useFailureToast();
  const { environmentId, threadId } = threadRef;
  const thread = useQuietThreadShell(threadRef);
  const config = useServerConfigs().get(environmentId);
  const root = useProjects().find(
    (project) => project.environmentId === environmentId && project.id === thread?.projectId,
  )?.workspaceRoot;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const stopSession = useAtomCommand(threadEnvironment.stopSession, { reportFailure: false });
  const [restarting, setRestarting] = useState(false);
  const outdated =
    config !== undefined &&
    config !== null &&
    config.environment.capabilities.kupaThreadRules !== true;
  const query = useEnvironmentQuery(
    outdated
      ? null
      : orchestrationEnvironment.kupaThreadRules({ environmentId, input: { threadId } }),
  );

  const { refresh } = query;
  const readAgain = useEffectEvent(refresh);
  const session = useQuietThreadProjection(threadRef)?.projection;
  const progress = [
    thread?.latestRun?.runId,
    thread?.latestRun?.status,
    ...(session?.providerSessions ?? []).flatMap(({ id, status }) => [id, status]),
    ...(session?.providerThreads ?? []).flatMap(({ id, status }) => [id, status]),
  ].join();
  const seen = useRef(progress);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server does not push rule evidence; what changes it is a session that opens, works or closes
  useEffect(() => {
    if (seen.current === progress) return;
    seen.current = progress;
    readAgain();
  }, [progress]);

  const { data } = query;
  const busy =
    thread === null || isThreadRunning(thread) || thread.pendingBackgroundTasks.length > 0;
  return {
    state: outdated
      ? "outdated"
      : data !== null
        ? data.availability === "unsupported"
          ? "unavailable"
          : data.availability
        : query.error !== null
          ? "failed"
          : "loading",
    groups: ruleGroups(data?.files ?? []),
    refresh,
    open: (path) => {
      const folder = thread?.worktreePath ?? root;
      useRightPanelStore
        .getState()
        .openFile(threadRef, workspaceRelativeFilePath(path, folder) ?? path);
    },
    restart:
      !canOperate || busy || restarting
        ? null
        : () => {
            setRestarting(true);
            void stopSession({ environmentId, input: { threadId } }).then((result) => {
              setRestarting(false);
              if (result._tag === "Failure") report(gt`Could not restart the session`, result);
            });
          },
  };
}
