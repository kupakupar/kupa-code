import { ClientSettingsSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { fromLenientJson } from "./schemaJson.ts";

/** The desktop app keeps its client settings in this file in its state directory. */
export const CLIENT_SETTINGS_FILE_NAME = "client-settings.json";

const decodeClientSettingsDocument = Schema.decodeEffect(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeClientSettingsValue = Schema.decodeUnknownEffect(ClientSettingsSchema);

/**
 * Notifications used to default to off, and every save writes defaults out. An "off" from a
 * version before the `finished` category was never known to be the user's choice, so it is dropped
 * once; a later "off" is saved next to that category and stays.
 */
function dropInheritedNotificationsOff(settings: unknown): unknown {
  if (!Predicate.isObject(settings)) return settings;
  const categories = Reflect.get(settings, "notificationCategories");
  if (Predicate.isObject(categories) && Object.hasOwn(categories, "finished")) return settings;
  return Object.fromEntries(
    Object.entries(settings).filter(
      ([key, value]) =>
        !(key === "notificationMode" && value === "off") &&
        !(key === "inAppNotificationsEnabled" && value === false),
    ),
  );
}

/** Decodes the file's `{ settings: {...} }` document or its flat legacy shape. */
export const decodeClientSettingsJson = Effect.fnUntraced(function* (raw: string) {
  const document = yield* decodeClientSettingsDocument(raw);
  // Select the shape before validation so invalid legacy settings cannot become defaults.
  return yield* decodeClientSettingsValue(
    dropInheritedNotificationsOff(
      Object.hasOwn(document, "settings") ? document.settings : document,
    ),
  );
});
