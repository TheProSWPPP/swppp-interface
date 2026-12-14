import type { Project } from "../src/data";
export function isIntakeOrder(p: Project): boolean;
export function hasPlanSource(p: Project): boolean;
export function hasRecordedAcreage(value: unknown): boolean;
export function queueReview(p: Project): string[];
