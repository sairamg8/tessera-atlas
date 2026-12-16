import { useRef, type MutableRefObject } from "react";

/** Returns a ref that always holds the latest value (updated during render). */
export function useLatest<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
