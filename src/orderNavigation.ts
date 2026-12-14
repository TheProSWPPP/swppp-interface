import type { RefObject } from "react";

export type LeaveOrder = RefObject<null | (() => Promise<boolean>)>;
