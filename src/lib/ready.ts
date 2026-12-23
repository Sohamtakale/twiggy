"use client";
import { useSyncExternalStore } from "react";

const never = () => () => {};
/** False until the page's JavaScript is running. A form sent earlier would bypass our code. */
export const useReady = () => useSyncExternalStore(never, () => true, () => false);
