import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { OrchestrationV2RunStatus, ThreadGroup } from "./orchestrationV2.ts";

export const KupaRequirementsScope = Schema.Struct({
  projectId: ProjectId,
  groupId: ThreadGroup.fields.id,
});
export type KupaRequirementsScope = typeof KupaRequirementsScope.Type;

const identity = {
  id: Schema.String.check(
    Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  ),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(160), Schema.isPattern(/^[^\p{Cc}]+$/u)),
};
const Revision = Schema.String.check(Schema.isUUID());

export const KupaRequirementDelivery = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  runId: Schema.NullOr(RunId),
  status: Schema.NullOr(OrchestrationV2RunStatus),
  held: Schema.Boolean,
  files: Schema.Array(Schema.NonEmptyString),
  fileCount: NonNegativeInt,
});
export type KupaRequirementDelivery = typeof KupaRequirementDelivery.Type;

export const KupaRequirement = Schema.Struct({
  ...identity,
  status: Schema.Literals(["open", "accepted"]),
  revision: Revision,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  deliveries: Schema.Array(KupaRequirementDelivery),
});
export type KupaRequirement = typeof KupaRequirement.Type;

export const UpdateKupaRequirementInput = Schema.Struct({
  ...KupaRequirementsScope.fields,
  ...identity,
  status: Schema.Literals(["open", "accepted", "removed"]),
  expectedRevision: Schema.NullOr(Revision),
});
export type UpdateKupaRequirementInput = typeof UpdateKupaRequirementInput.Type;

export class KupaRequirementError extends Schema.TaggedError<KupaRequirementError>()(
  "KupaRequirementError",
  { reason: Schema.Literals(["sourceUnavailable", "conflict", "limit", "storage"]) },
) {
  override get message() {
    switch (this.reason) {
      case "sourceUnavailable":
        return "The original group message is unavailable.";
      case "conflict":
        return "The requirement changed. Refresh the list and try again.";
      case "limit":
        return "Remove an old requirement before tracking another one.";
      case "storage":
        return "Could not access project requirements.";
    }
  }
}
