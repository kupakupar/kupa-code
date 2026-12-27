import * as Effect from "effect/Effect";
import * as Outside from "../../../collaboration/Outside.ts";
import * as Access from "../../McpToolAccess.ts";
import { OutsideToolkit } from "./tools.ts";

const handlers = Effect.gen(function* () {
  const api = yield* Outside.make;
  return {
    kupa_projects: Access.readsHistory(() => api.list()),
    kupa_project_read: Access.readsHistory((input) => api.readProject(input)),
    kupa_group_read: Access.readsHistory((input) => api.readGroup(input)),
    kupa_session_read: Access.readsHistory((input) => api.readSession(input)),
    kupa_delivery_read: Access.reads((input) => api.readDelivery(input)),
    kupa_group_create: Access.writes((input) => api.organize(input)),
    kupa_group_invite: Access.writes((input) => api.organize(input)),
    kupa_group_send: Access.writes((input) => api.send(input)),
    kupa_task_pause: Access.writes((input) => api.control(input, "pause")),
    kupa_task_resume: Access.writes((input) => api.control(input, "resume")),
  } satisfies Access.Handlers<typeof OutsideToolkit.tools>;
});
export const layer = Access.toLayer(OutsideToolkit, handlers);
