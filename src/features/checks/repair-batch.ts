import type { RepairPlan, TemplateRef } from "../../lib/contracts";
export type RepairEntry = { fileId: string; plan: RepairPlan };
export type RepairBatchControl = {
  stopped: () => boolean;
  started: (index: number) => void;
  completed: (index: number, result: { backup: string }) => void;
};
/** A batch owns the write session; progress reports only durably committed files. */
export type RepairBatch = (entries: readonly RepairEntry[], reference: TemplateRef, control: RepairBatchControl) => Promise<void>;

export class RepairBatchError extends Error {
  constructor(readonly fileId: string, readonly code: string, message: string) { super(message); }
}
