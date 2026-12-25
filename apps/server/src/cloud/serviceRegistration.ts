// A registered service must keep its manager identity through restarts and repairs.
// Fresh installs always use Kupa. Legacy names are for discovery and in-place maintenance only.
export const kupaRegistration = {
  product: "kupacode",
  unit: "kupacode.service",
  label: "local.kupacode.service",
  plist: "local.kupacode.service.plist",
  task: "kupacode-task.xml",
  protection: "90-kupacode-protect.conf",
} as const;

export const legacyRegistration = {
  product: "t3code",
  unit: "t3code.service",
  label: "com.t3tools.t3code.service",
  plist: "com.t3tools.t3code.service.plist",
  task: "t3code-task.xml",
  protection: "90-t3code-protect.conf",
} as const;

export type ServiceRegistration = typeof kupaRegistration | typeof legacyRegistration;
export const serviceRegistrations = [kupaRegistration, legacyRegistration] as const;
