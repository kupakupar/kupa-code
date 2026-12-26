import * as NodeModule from "node:module";

// A single-executable server resolves packages on disk only through `require`.
const requireForFfi = NodeModule.createRequire(import.meta.url);

const NTDLL = "kupa-agent-ntdll";
const KERNEL32 = "t3-kernel32";
// AssignProcessToJobObject needs both rights; GetProcessTimes needs the third.
const PROCESS_TERMINATE = 0x0001;
const PROCESS_SET_QUOTA = 0x0100;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TH32CS_SNAPPROCESS = 0x2;
// PROCESSENTRY32W on 64-bit Windows: th32ProcessID at 8, th32ParentProcessID at 32.
const PROCESS_ENTRY_SIZE = 568;

let ffi: typeof import("ffi-rs") | undefined;

const loadFfi = () => {
  if (ffi === undefined) {
    const loaded = requireForFfi("ffi-rs") as typeof import("ffi-rs");
    loaded.open({ library: KERNEL32, path: "kernel32.dll" });
    loaded.open({ library: NTDLL, path: "ntdll.dll" });
    ffi = loaded;
  }
  return ffi;
};

const call = (funcName: string, params: ReadonlyArray<bigint | number>, returnsHandle: boolean) => {
  const { DataType, load } = loadFfi();
  return load({
    library: KERNEL32,
    funcName,
    retType: returnsHandle ? DataType.BigInt : DataType.I32,
    paramsType: params.map((value) => (typeof value === "bigint" ? DataType.BigInt : DataType.U32)),
    paramsValue: [...params],
  }) as bigint | number;
};

const openProcess = (pid: number) =>
  call(
    "OpenProcess",
    [PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid],
    true,
  ) as bigint;

const closeHandle = (handle: bigint) => {
  call("CloseHandle", [handle], false);
};

const creationTime = (handle: bigint) => {
  const { DataType, load } = loadFfi();
  const times = Array.from({ length: 4 }, () => Buffer.alloc(8));
  const ok = load({
    library: KERNEL32,
    funcName: "GetProcessTimes",
    retType: DataType.I32,
    paramsType: [DataType.BigInt, ...times.map(() => DataType.U8Array)],
    paramsValue: [handle, ...times],
  });
  return ok === 0 ? undefined : times[0]?.readBigUInt64LE(0);
};

// Keep the process handle open across the ownership check and assignment. A snapshot PID
// alone can belong to a different process by the time OpenProcess returns.
const parentOf = (handle: bigint) => {
  const { DataType, load } = loadFfi();
  const info = Buffer.alloc(48);
  const status = load({
    library: NTDLL,
    funcName: "NtQueryInformationProcess",
    retType: DataType.I32,
    paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32, DataType.BigInt],
    paramsValue: [handle, 0, info, info.length, 0n],
  });
  return status === 0 ? Number(info.readBigUInt64LE(40)) : undefined;
};

const parentByPid = () => {
  const { DataType, load } = loadFfi();
  const parents = new Map<number, number>();
  const snapshot = call("CreateToolhelp32Snapshot", [TH32CS_SNAPPROCESS, 0], true) as bigint;
  if (snapshot === 0n || snapshot === -1n || snapshot === 0xffffffffffffffffn) return undefined;
  try {
    const entry = Buffer.alloc(PROCESS_ENTRY_SIZE);
    let next = "Process32FirstW";
    for (;;) {
      entry.writeUInt32LE(PROCESS_ENTRY_SIZE, 0);
      const read = load({
        library: KERNEL32,
        funcName: next,
        retType: DataType.I32,
        paramsType: [DataType.BigInt, DataType.U8Array],
        paramsValue: [snapshot, entry],
        errno: true,
      });
      if (typeof read === "number") return undefined;
      if (read.value === 0) return read.errnoCode === 18 && parents.size > 0 ? parents : undefined;
      parents.set(entry.readUInt32LE(8), entry.readUInt32LE(32));
      next = "Process32NextW";
    }
  } finally {
    closeHandle(snapshot);
  }
};

// A Windows supervisor can end the server without running any JavaScript finalizers.
// Apply only to owned agents, never to sessions intended to outlive the backend.
const terminateOnClose = (job: bigint) => {
  const { DataType, load } = loadFfi();
  const limits = Buffer.alloc(144); // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, 64-bit Windows
  limits.writeUInt32LE(0x2000, 16); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
  return (
    load({
      library: KERNEL32,
      funcName: "SetInformationJobObject",
      retType: DataType.I32,
      paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32],
      paramsValue: [job, 9, limits, limits.length],
    }) !== 0
  );
};

const assign = (job: bigint, process: bigint) =>
  call("AssignProcessToJobObject", [job, process], false) !== 0;

// JobObjectBasicProcessIdList has two DWORD counts followed by pointer-sized process IDs.
const jobPids = (job: bigint) => {
  const { DataType, load } = loadFfi();
  let capacity = 64;
  while (capacity <= 65536) {
    const buffer = Buffer.alloc(8 + capacity * 8);
    const ok = load({
      library: KERNEL32,
      funcName: "QueryInformationJobObject",
      retType: DataType.I32,
      paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32, DataType.BigInt],
      paramsValue: [job, 3, buffer, buffer.length, 0n],
    });
    const assigned = buffer.readUInt32LE(0);
    const count = buffer.readUInt32LE(4);
    if (assigned > capacity) {
      capacity = assigned;
      continue;
    }
    if (ok === 0 || count > capacity) break;
    return Array.from({ length: count }, (_, i) => Number(buffer.readBigUInt64LE(8 + i * 8)));
  }
  return [];
};

/**
 * A launcher such as cmd.exe for a `.cmd` shim can start the real agent before it joins the job,
 * so its descendants that already run join too. Only processes created after the root count: a
 * process whose parent died keeps that parent's pid, which Windows reuses.
 */
const assignDescendants = (job: bigint, rootPid: number, rootCreated: bigint) => {
  const parents = parentByPid();
  if (parents === undefined || parents.get(rootPid) !== process.pid) return false;
  const held = new Map([[rootPid, rootCreated]]);
  const seen = new Set([rootPid]);
  let complete = true;
  let grew = true;
  while (grew) {
    grew = false;
    for (const [pid, parent] of parents) {
      const parentTime = held.get(parent);
      if (seen.has(pid) || parentTime === undefined) continue;
      seen.add(pid);
      const child = openProcess(pid);
      if (child === 0n) {
        complete = false;
        continue;
      }
      try {
        const created = creationTime(child);
        if (created === undefined || created < parentTime || parentOf(child) !== parent) {
          complete = false;
          continue;
        }
        // A child born after its parent joined is already in this job.
        if (!inJob(job, child) && !assign(job, child)) {
          complete = false;
          continue;
        }
        held.set(pid, created);
        grew = true;
      } finally {
        closeHandle(child);
      }
    }
  }
  return complete;
};

const inJob = (job: bigint, child: bigint) => {
  const { DataType, load } = loadFfi();
  const result = Buffer.alloc(4);
  const ok = load({
    library: KERNEL32,
    funcName: "IsProcessInJob",
    retType: DataType.I32,
    paramsType: [DataType.BigInt, DataType.BigInt, DataType.U8Array],
    paramsValue: [child, job, result],
  });
  return ok !== 0 && result.readUInt32LE(0) !== 0;
};

// JOBOBJECT_BASIC_ACCOUNTING_INFORMATION.ActiveProcesses, independent of the size of the PID list.
const activeProcesses = (job: bigint) => {
  const { DataType, load } = loadFfi();
  const counts = Buffer.alloc(48, 0xff);
  const ok = load({
    library: KERNEL32,
    funcName: "QueryInformationJobObject",
    retType: DataType.I32,
    paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32, DataType.BigInt],
    paramsValue: [job, 1, counts, counts.length, 0n],
  });
  const active = counts.readUInt32LE(40);
  return ok === 0 || active === 0xffffffff ? undefined : active;
};

export interface WindowsKillJob {
  readonly covered: boolean;
  readonly terminate: () => boolean;
  readonly active: () => number | undefined;
  readonly close: () => void;
  readonly pids: () => ReadonlyArray<number>;
}

export function windowsKillJob(pid: number): WindowsKillJob | undefined {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0xffffffff || pid === process.pid)
    return undefined;
  let job = 0n;
  try {
    const target = openProcess(pid);
    if (target === 0n) return undefined;
    let created: bigint | undefined;
    let guarded = false;
    try {
      if (parentOf(target) !== process.pid) return undefined;
      created = creationTime(target);
      if (created === undefined) return undefined;
      job = call("CreateJobObjectW", [0n, 0n], true) as bigint;
      if (job === 0n) return undefined;
      guarded = terminateOnClose(job);
      if (!assign(job, target)) {
        closeHandle(job);
        return undefined;
      }
    } finally {
      closeHandle(target);
    }
    let covered = false;
    try {
      covered = assignDescendants(job, pid, created);
    } catch {
      // The root still belongs to us, but the launcher may have started work outside the job.
    }
    return {
      covered: covered && guarded,
      terminate: () => job !== 0n && call("TerminateJobObject", [job, 1], false) !== 0,
      active: () => (job === 0n ? undefined : activeProcesses(job)),
      close: () => {
        if (job !== 0n) closeHandle(job);
        job = 0n;
      },
      pids: () => (job === 0n ? [] : jobPids(job)),
    };
  } catch {
    if (job !== 0n) closeHandle(job);
    return undefined;
  }
}
