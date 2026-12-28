import type { Project } from "../src/data";
export function scanFields(project: Partial<Project>, analysis: unknown): Pick<Project, "acreageScans" | "planAnalysisRaw">;
export function acreageReview(project: Partial<Project>): { scan: string; acres: number | null; drawings: string };
export function confirmsAcreage(given: unknown, project: Partial<Project>): boolean;
export function acreageCheck(project: Partial<Project>): { estimated: boolean; confirmed: boolean; why: string; hold: string; choices: number[]; open: boolean; sizes: ("Large" | "Small")[] };
export function carryAcreageReview(current: Partial<Project>, next: Partial<Project>): void;
export function describedCounty(project: Partial<Project>): string;
export function sameCounty(a: unknown, b: unknown): boolean;
export function canDraftSwppp(project: object): boolean;
